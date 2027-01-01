import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    BasicTracerProvider,
    InMemorySpanExporter,
    SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base';
import { trace } from '@opentelemetry/api';
import { z } from 'zod';
import { parseTurnDriverState, TurnExecutor, type TurnDriverState } from './turn-executor.js';
import { MODEL_STREAM_IDLE_TIMEOUT_MS } from './stream-processor.js';
import { HostRetryableModelRequestError } from './provider-error.js';
import { ContextManager } from '../../context/manager.js';
import { ToolManager } from '../../tools/tool-manager.js';
import { defineTool } from '../../tools/define-tool.js';
import type { Tool } from '../../tools/types.js';
import { SessionEventBus, AgentEventBus } from '../../events/index.js';
import { ResourceManager } from '../../resources/index.js';
import { MessageQueueService } from '../../session/message-queue.js';
import { SystemPromptManager } from '../../systemPrompt/manager.js';
import { VercelMessageFormatter } from '../formatters/vercel.js';
import { MCPManager } from '../../mcp/manager.js';
import { ApprovalManager } from '../../approval/manager.js';
import { ApprovalDeferredError } from '../../approval/errors.js';
import { createLogger } from '../../logger/factory.js';
import { MemoryManager } from '../../memory/index.js';
import { SystemPromptConfigSchema } from '../../systemPrompt/schemas.js';
import type { LanguageModel, ModelMessage } from 'ai';
import type { LLMContext } from '@dexto/llm';
import type { ValidatedLLMConfig } from '../schemas.js';
import type { Logger } from '../../logger/v2/types.js';
import type { CompactionStrategy } from '../../context/compaction/types.js';
import { ReactiveOverflowCompactionStrategy } from '../../context/compaction/strategies/reactive-overflow-compaction.js';
import type { BeforeTurnEndDecision, LLMExecutionControl } from '../services/types.js';
import type { InternalMessage } from '../../context/types.js';
import { InMemoryDextoStores, InMemoryToolOutputStore } from '../../storage/stores/in-memory.js';
import type { DextoStores } from '../../storage/index.js';
import type { ConversationStore } from '../../storage/conversation/types.js';
import {
    createInMemoryMessageQueueStore,
    createInMemorySessionApprovalStore,
    createInMemorySessionToolPreferencesStore,
} from '../../test-utils/session-state-stores.js';
import { ApprovalStatus } from '../../approval/types.js';
import type { ApprovalHandler, ApprovalRequest, ApprovalResponse } from '../../approval/types.js';
import { createAgentRunContext, type AgentRunContext } from '../../runtime/run-context.js';
import { createToolExecutionId } from '../../storage/tool-executions/types.js';
import { createToolOutputReadTool } from '../../tools/tool-output-read.js';

// Only mock the AI SDK's streamText/generateText - everything else is real
vi.mock('ai', async (importOriginal) => {
    const actual = await importOriginal<typeof import('ai')>();
    return {
        ...actual,
        streamText: vi.fn(),
        generateText: vi.fn(),
    };
});

function createDeferred<T>() {
    let resolve: ((value: T | PromiseLike<T>) => void) | undefined;
    let reject: ((reason?: unknown) => void) | undefined;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    if (resolve === undefined || reject === undefined) {
        throw new Error('Deferred promise callbacks were not initialized');
    }
    return {
        promise,
        resolve,
        reject,
    };
}

async function waitForDeferredBoundary(
    boundary: Promise<void>,
    execution: Promise<unknown>,
    failureMessage: string
): Promise<void> {
    await Promise.race([
        boundary,
        execution.then(() => {
            throw new Error(failureMessage);
        }),
    ]);
}

function serializeTurnDriverState(state: TurnDriverState): TurnDriverState {
    return parseTurnDriverState(JSON.parse(JSON.stringify(state)));
}

function createPendingApprovalHandler(): ApprovalHandler & {
    pending: Map<
        string,
        {
            request: ApprovalRequest;
            resolve: (response: ApprovalResponse) => void;
        }
    >;
    resolveApproval: (approvalId: string, response: Omit<ApprovalResponse, 'approvalId'>) => void;
} {
    const pending = new Map<
        string,
        {
            request: ApprovalRequest;
            resolve: (response: ApprovalResponse) => void;
        }
    >();
    const handler = Object.assign(
        (request: ApprovalRequest) =>
            new Promise<ApprovalResponse>((resolve) => {
                pending.set(request.approvalId, { request, resolve });
            }),
        {
            pending,
            resolveApproval: (
                approvalId: string,
                response: Omit<ApprovalResponse, 'approvalId'>
            ) => {
                const entry = pending.get(approvalId);
                if (entry === undefined) {
                    throw new Error(`No pending approval for ${approvalId}`);
                }
                pending.delete(approvalId);
                entry.resolve({ ...response, approvalId });
            },
            getPending: () => Array.from(pending.keys()),
            getPendingRequests: () => Array.from(pending.values()).map((entry) => entry.request),
            autoApprovePending: (
                predicate: (request: ApprovalRequest) => boolean,
                responseData?: Record<string, unknown>
            ) => {
                let count = 0;
                for (const [approvalId, entry] of Array.from(pending.entries())) {
                    if (!predicate(entry.request)) {
                        continue;
                    }
                    pending.delete(approvalId);
                    count += 1;
                    entry.resolve({
                        approvalId,
                        status: ApprovalStatus.APPROVED,
                        sessionId: entry.request.sessionId,
                        ...(responseData !== undefined ? { data: responseData } : {}),
                    });
                }
                return count;
            },
        }
    );
    return handler;
}

vi.mock('@opentelemetry/api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@opentelemetry/api')>();
    return {
        ...actual,
        trace: {
            ...actual.trace,
            getTracer: actual.trace.getTracer.bind(actual.trace),
            setGlobalTracerProvider: actual.trace.setGlobalTracerProvider.bind(actual.trace),
            disable: actual.trace.disable.bind(actual.trace),
            getActiveSpan: vi.fn(() => null),
        },
    };
});

import { APICallError, streamText, generateText } from 'ai';

/**
 * Helper to create mock stream results that simulate Vercel AI SDK responses
 */
function createMockStream(options: {
    text?: string;
    finishReason?: string;
    usage?: {
        inputTokens: number;
        outputTokens: number;
        totalTokens: number;
        cachedInputTokens?: number;
    };
    providerMetadata?: Record<string, unknown>;
    toolCalls?: Array<{ toolCallId: string; toolName: string; args: Record<string, unknown> }>;
    reasoning?: string;
}) {
    const events: Array<{ type: string; [key: string]: unknown }> = [];

    // Add reasoning delta if present
    if (options.reasoning) {
        for (const char of options.reasoning) {
            events.push({ type: 'reasoning-delta', text: char });
        }
    }

    // Add text delta events
    if (options.text) {
        for (const char of options.text) {
            events.push({ type: 'text-delta', text: char });
        }
    }

    // Add tool call events
    if (options.toolCalls) {
        for (const tc of options.toolCalls) {
            events.push({
                type: 'tool-call',
                toolCallId: tc.toolCallId,
                toolName: tc.toolName,
                input: tc.args,
            });
        }
    }

    // Add finish event
    events.push({
        type: 'finish',
        finishReason: options.finishReason ?? 'stop',
        totalUsage: options.usage ?? { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
        ...(options.providerMetadata && { providerMetadata: options.providerMetadata }),
    });

    return {
        fullStream: (async function* () {
            for (const event of events) {
                yield event;
            }
        })(),
    };
}

/**
 * Creates a mock LanguageModel
 */
function createMockModel(): LanguageModel {
    return {
        modelId: 'test-model',
        provider: 'test-provider',
        specificationVersion: 'v1',
        doStream: vi.fn(),
        doGenerate: vi.fn(),
    } as unknown as LanguageModel;
}

function createTestCompactionStrategy(
    shouldCompact: CompactionStrategy['shouldCompact']
): CompactionStrategy {
    const compact = vi.fn(
        async (history: readonly InternalMessage[]): Promise<InternalMessage[]> => [
            {
                role: 'assistant',
                assistantOutput: { status: 'complete' },
                content: [
                    {
                        type: 'text',
                        text: '<session_compaction>Compacted test summary</session_compaction>',
                    },
                ],
                metadata: {
                    isSummary: true,
                    originalMessageCount: history.length,
                },
            },
        ]
    );

    return {
        name: 'test-compaction',
        getSettings: () => ({ enabled: true, thresholdPercent: 0.9 }),
        getModelLimits: (contextWindow) => ({ contextWindow }),
        shouldCompact: vi.fn(shouldCompact),
        compact,
    };
}

describe('TurnExecutor Integration Tests', () => {
    let executor: TurnExecutor;
    let contextManager: ContextManager<ModelMessage>;
    let toolManager: ToolManager;
    let sessionEventBus: SessionEventBus;
    let agentEventBus: AgentEventBus;
    let resourceManager: ResourceManager;
    let steerQueue: MessageQueueService;
    let followUpQueue: MessageQueueService;
    let logger: Logger;
    let conversationStore: ConversationStore;
    let mcpManager: MCPManager;
    let approvalManager: ApprovalManager;
    let stores: DextoStores;
    let toolOutputStore: InMemoryToolOutputStore;

    const sessionId = 'test-session';
    const llmContext: LLMContext = { provider: 'openai', model: 'gpt-4' };

    function createContextManagerFromPersistedStore(
        maxInputTokens = 100000
    ): ContextManager<ModelMessage> {
        const memoryManager = new MemoryManager(stores.getStore('memories'), logger);
        const systemPromptConfig = SystemPromptConfigSchema.parse('You are a helpful assistant.');
        const systemPromptManager = new SystemPromptManager(
            systemPromptConfig,
            memoryManager,
            undefined,
            logger
        );
        const formatter = new VercelMessageFormatter(logger);
        const llmConfig = {
            provider: 'openai',
            model: 'gpt-4',
            apiKey: 'test-api-key',
            maxInputTokens,
            maxOutputTokens: 4096,
            temperature: 0.7,
            maxIterations: 10,
        } as unknown as ValidatedLLMConfig;

        return new ContextManager<ModelMessage>(
            llmConfig,
            formatter,
            systemPromptManager,
            maxInputTokens,
            conversationStore,
            sessionId,
            resourceManager,
            logger,
            toolOutputStore
        );
    }

    function createExecutorWithContext(
        persistedContextManager: ContextManager<ModelMessage>,
        externalSignal?: AbortSignal,
        runContext?: AgentRunContext,
        compactionStrategy: CompactionStrategy | null = null
    ): TurnExecutor {
        return new TurnExecutor(
            createMockModel(),
            toolManager,
            persistedContextManager,
            sessionEventBus,
            resourceManager,
            sessionId,
            { maxSteps: 10, maxOutputTokens: 4096, temperature: 0.7 },
            llmContext,
            logger,
            steerQueue,
            followUpQueue,
            compactionStrategy === null ? undefined : { contextWindow: 100_000 },
            externalSignal,
            compactionStrategy,
            runContext
        );
    }

    async function seedCompactionEligibleHistory() {
        await contextManager.addUserMessage([{ type: 'text', text: 'Message 1 before summary' }]);
        await contextManager.addAssistantMessage('Response 1 before summary', []);
        await contextManager.addUserMessage([{ type: 'text', text: 'Message 2 before summary' }]);
        await contextManager.addAssistantMessage('Response 2 before summary', []);
    }

    function restartExecutor(externalSignal?: AbortSignal) {
        const restartedContextManager = createContextManagerFromPersistedStore();
        return {
            contextManager: restartedContextManager,
            executor: createExecutorWithContext(restartedContextManager, externalSignal),
        };
    }

    beforeEach(async () => {
        vi.clearAllMocks();

        // Create real logger
        logger = createLogger({
            config: {
                level: 'warn', // Use warn to reduce noise in tests
                transports: [{ type: 'console', colorize: false }],
            },
            agentId: 'test-agent',
        });

        // Create real event buses
        agentEventBus = new AgentEventBus();
        sessionEventBus = new SessionEventBus();

        stores = new InMemoryDextoStores();
        await stores.connect();
        toolOutputStore = new InMemoryToolOutputStore();

        // Create real MCP manager
        mcpManager = new MCPManager(logger, agentEventBus);

        // Create real resource manager with proper wiring
        resourceManager = new ResourceManager(
            mcpManager,
            {
                resourcesConfig: [],
                artifactStore: stores.getStore('artifacts'),
            },
            agentEventBus,
            logger
        );
        await resourceManager.initialize();

        // Create real conversation store
        conversationStore = stores.getStore('conversation');

        contextManager = createContextManagerFromPersistedStore();

        // Create real approval manager
        approvalManager = new ApprovalManager(
            {
                permissions: { mode: 'full-access', timeout: 120000 },
                elicitation: { enabled: false, timeout: 120000 },
            },
            logger,
            createInMemorySessionApprovalStore(logger)
        );

        // Create real tool manager (minimal setup - no internal tools)
        const mockAllowedToolsProvider = {
            isToolAllowed: vi.fn().mockResolvedValue(false),
            allowTool: vi.fn(),
            disallowTool: vi.fn(),
        };

        toolManager = new ToolManager(
            mcpManager,
            approvalManager,
            mockAllowedToolsProvider,
            'full-access',
            agentEventBus,
            { alwaysAllow: [] },
            [],
            logger,
            createInMemorySessionToolPreferencesStore(logger),
            stores.getStore('toolExecutions')
        );
        await toolManager.initialize();
        toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

        // Create real steer queue
        steerQueue = new MessageQueueService(
            sessionEventBus,
            logger,
            sessionId,
            createInMemoryMessageQueueStore()
        );
        followUpQueue = new MessageQueueService(
            sessionEventBus,
            logger,
            sessionId,
            createInMemoryMessageQueueStore(),
            'follow-up'
        );

        // Default streamText mock - simple text response
        vi.mocked(streamText).mockImplementation(
            () =>
                createMockStream({ text: 'Hello!', finishReason: 'stop' }) as unknown as ReturnType<
                    typeof streamText
                >
        );

        // Create executor with real components
        executor = createExecutorWithContext(contextManager);
    });

    afterEach(async () => {
        Reflect.deleteProperty(globalThis, '__TELEMETRY__');
        vi.restoreAllMocks();
        await stores.disconnect();
        logger.destroy();
    });

    describe('Basic Execution Flow', () => {
        it('should execute and return result with real context manager', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            const result = await executor.execute({ mcpManager }, true);

            expect(result.finishReason).toBe('stop');
            expect(result.text).toBe('Hello!');
            expect(result.usage).toEqual({
                inputTokens: 100,
                outputTokens: 50,
                totalTokens: 150,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
            });
        });

        it('can drive a turn through the explicit turn driver boundary', async () => {
            const runCompleteHandler = vi.fn();
            sessionEventBus.on('run:complete', runCompleteHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const driver = await executor.createDriver({ mcpManager }, { streaming: true });

            try {
                const modelStep = await driver.runNextModelStep();
                const next = await driver.decideNextStep();
                const result = await driver.finish();

                expect(modelStep.stepCount).toBe(0);
                expect(modelStep.result.text).toBe('Hello!');
                expect(next).toEqual(
                    expect.objectContaining({
                        kind: 'stop',
                        finishReason: 'stop',
                    })
                );
                expect(result).toEqual(
                    expect.objectContaining({
                        finishReason: 'stop',
                        text: 'Hello!',
                        usage: {
                            inputTokens: 100,
                            outputTokens: 50,
                            totalTokens: 150,
                            cacheReadTokens: 0,
                            cacheWriteTokens: 0,
                        },
                    })
                );
                expect(runCompleteHandler).toHaveBeenCalledWith(
                    expect.objectContaining({
                        finishReason: 'stop',
                        stepCount: 0,
                    })
                );
            } finally {
                driver.dispose();
            }
        });

        it('can checkpoint after preparing the next model step without calling the model', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const driver = await executor.createDriver({ mcpManager }, { streaming: true });

            try {
                const prepared = await driver.prepareNextModelStep();
                const savedState = serializeTurnDriverState(driver.checkpoint());

                expect(prepared).toEqual({ stepCount: 0 });
                expect(streamText).not.toHaveBeenCalled();
                expect(savedState).toEqual(
                    expect.objectContaining({
                        phase: 'model-step-prepared',
                        stepCount: 0,
                        modelStepId: 'in-memory-model-step-0',
                        request: expect.objectContaining({
                            estimatedInputTokens: expect.any(Number),
                            streaming: true,
                        }),
                    })
                );
            } finally {
                driver.dispose();
            }
        });

        it('does not checkpoint while model preparation is in flight', async () => {
            const releaseCompaction = createDeferred<InternalMessage[]>();
            const compactionStrategy = createTestCompactionStrategy((tokens) => tokens > 10);
            vi.mocked(compactionStrategy.compact).mockReturnValueOnce(releaseCompaction.promise);
            const compactingExecutor = createExecutorWithContext(
                contextManager,
                undefined,
                undefined,
                compactionStrategy
            );

            await seedCompactionEligibleHistory();
            const driver = await compactingExecutor.createDriver(
                { mcpManager },
                { streaming: true }
            );

            try {
                const preparing = driver.prepareNextModelStep();

                expect(() => driver.getState()).toThrow(
                    'Turn driver cannot checkpoint during model preparation'
                );
                releaseCompaction.resolve([
                    {
                        role: 'assistant',
                        assistantOutput: { status: 'complete' },
                        content: [
                            {
                                type: 'text',
                                text: '<session_compaction>Prepared summary</session_compaction>',
                            },
                        ],
                        metadata: {
                            isSummary: true,
                            originalMessageCount: 4,
                        },
                    },
                ]);
                await preparing;
            } finally {
                driver.dispose();
            }
        });

        it('can retry preparation after a transient preparation failure', async () => {
            const compactionStrategy = createTestCompactionStrategy((tokens) => tokens > 10);
            vi.mocked(compactionStrategy.compact)
                .mockRejectedValueOnce(new Error('Temporary compaction failure'))
                .mockResolvedValueOnce([
                    {
                        role: 'assistant',
                        assistantOutput: { status: 'complete' },
                        content: [
                            {
                                type: 'text',
                                text: '<session_compaction>Prepared after retry</session_compaction>',
                            },
                        ],
                        metadata: {
                            isSummary: true,
                            originalMessageCount: 4,
                        },
                    },
                ]);
            const compactingExecutor = createExecutorWithContext(
                contextManager,
                undefined,
                undefined,
                compactionStrategy
            );

            await seedCompactionEligibleHistory();
            const driver = await compactingExecutor.createDriver(
                { mcpManager },
                { streaming: true }
            );

            try {
                await expect(driver.prepareNextModelStep()).rejects.toThrow(
                    'Temporary compaction failure'
                );

                await expect(driver.prepareNextModelStep()).resolves.toEqual({ stepCount: 0 });
                expect(driver.getState()).toEqual(
                    expect.objectContaining({
                        phase: 'model-step-prepared',
                        stepCount: 0,
                    })
                );
            } finally {
                driver.dispose();
            }
        });

        it('rehydrates a prepared model step and runs the cached request', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const firstDriver = await executor.createDriver({ mcpManager }, { streaming: true });
            await firstDriver.prepareNextModelStep();
            const savedState = serializeTurnDriverState(firstDriver.checkpoint());
            const restarted = restartExecutor();

            const rehydratedDriver = await restarted.executor.createDriver(
                { mcpManager },
                { streaming: true, state: savedState }
            );

            try {
                const modelStep = await rehydratedDriver.runNextModelStep();

                expect(savedState.phase).toBe('model-step-prepared');
                expect(modelStep.stepCount).toBe(0);
                expect(modelStep.result.text).toBe('Hello!');
                expect(streamText).toHaveBeenCalledTimes(1);
                expect(rehydratedDriver.getState()).toEqual(
                    expect.objectContaining({
                        phase: 'model-step-complete',
                        stepCount: 0,
                        toolCallsExecuted: true,
                    })
                );
            } finally {
                rehydratedDriver.dispose();
            }
        });

        it('rehydrates the prepared tool definitions instead of rediscovering tools', async () => {
            toolManager.addTools([
                defineTool({
                    id: 'snapshot_tool',
                    description: 'Original tool description',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: vi.fn().mockResolvedValue('unused'),
                }),
            ]);
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const firstDriver = await executor.createDriver({ mcpManager }, { streaming: true });
            await firstDriver.prepareNextModelStep();
            const savedState = serializeTurnDriverState(firstDriver.checkpoint());
            firstDriver.dispose();
            toolManager.setTools([
                defineTool({
                    id: 'snapshot_tool',
                    description: 'Changed tool description',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: vi.fn().mockResolvedValue('unused'),
                }),
            ]);
            const restarted = restartExecutor();

            const rehydratedDriver = await restarted.executor.createDriver(
                { mcpManager },
                { streaming: true, state: savedState }
            );

            try {
                await rehydratedDriver.runNextModelStep();

                expect(streamText).toHaveBeenCalledWith(
                    expect.objectContaining({
                        tools: expect.objectContaining({
                            snapshot_tool: expect.objectContaining({
                                description: 'Original tool description',
                            }),
                        }),
                    })
                );
            } finally {
                rehydratedDriver.dispose();
            }
        });

        it('downloads media URLs with the downloader that refuses private addresses', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const driver = await executor.createDriver({ mcpManager }, { streaming: true });

            try {
                await driver.runNextModelStep();

                const download = vi.mocked(streamText).mock.calls[0]?.[0].experimental_download;
                expect(download).toBeTypeOf('function');
                await expect(
                    download?.([
                        {
                            url: new URL('http://127.0.0.1:9/image.png'),
                            isUrlSupportedByModel: false,
                        },
                    ])
                ).rejects.toMatchObject({ message: 'Download from 127.0.0.1 is blocked' });
            } finally {
                driver.dispose();
            }
        });

        it('keeps MCP annotation extensions in a prepared step checkpoint', async () => {
            toolManager.addTools([
                defineTool({
                    id: 'annotated_tool',
                    description: 'Tool with annotations',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: vi.fn().mockResolvedValue('unused'),
                }),
            ]);
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const driver = await executor.createDriver({ mcpManager }, { streaming: true });
            await driver.prepareNextModelStep();
            const checkpoint: unknown = JSON.parse(JSON.stringify(driver.checkpoint()));
            driver.dispose();

            let annotated = false;
            const annotate = (value: unknown): void => {
                if (typeof value !== 'object' || value === null) return;
                const toolDefinitions: unknown = Reflect.get(value, 'toolDefinitions');
                const entry: unknown =
                    typeof toolDefinitions === 'object' && toolDefinitions !== null
                        ? Reflect.get(toolDefinitions, 'annotated_tool')
                        : undefined;
                if (typeof entry === 'object' && entry !== null) {
                    Reflect.set(entry, 'annotations', { readOnlyHint: true, vendorHint: 'cached' });
                    annotated = true;
                }
                for (const child of Object.values(value)) annotate(child);
            };
            annotate(checkpoint);

            expect(annotated).toBe(true);
            expect(() => parseTurnDriverState(checkpoint)).not.toThrow();
        });

        it('rehydrates a completed terminal model step before deciding and finishing', async () => {
            const thinkingHandler = vi.fn();
            const runCompleteHandler = vi.fn();
            sessionEventBus.on('llm:thinking', thinkingHandler);
            sessionEventBus.on('run:complete', runCompleteHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const firstDriver = await executor.createDriver({ mcpManager }, { streaming: true });
            const modelStep = await firstDriver.runNextModelStep();
            const savedState = serializeTurnDriverState(firstDriver.checkpoint());
            const restarted = restartExecutor();

            const rehydratedDriver = await restarted.executor.createDriver(
                { mcpManager },
                { streaming: true, state: savedState }
            );

            try {
                const next = await rehydratedDriver.decideNextStep();
                const result = await rehydratedDriver.finish();

                expect(savedState).toEqual(
                    expect.objectContaining({
                        phase: 'model-step-complete',
                        stepCount: 0,
                        startedAtMs: expect.any(Number),
                        toolCallsExecuted: true,
                    })
                );
                expect(modelStep.result.text).toBe('Hello!');
                expect(thinkingHandler).toHaveBeenCalledTimes(1);
                expect(next).toEqual(
                    expect.objectContaining({
                        kind: 'stop',
                        finishReason: 'stop',
                    })
                );
                expect(result).toEqual(
                    expect.objectContaining({
                        finishReason: 'stop',
                        stepCount: 0,
                        text: 'Hello!',
                        usage: {
                            inputTokens: 100,
                            outputTokens: 50,
                            totalTokens: 150,
                            cacheReadTokens: 0,
                            cacheWriteTokens: 0,
                        },
                    })
                );
                expect(runCompleteHandler).toHaveBeenCalledTimes(1);
            } finally {
                rehydratedDriver.dispose();
            }
        });

        it('does not checkpoint while a model step is in flight', async () => {
            const releaseStream = createDeferred<void>();
            vi.mocked(streamText).mockImplementationOnce(
                () =>
                    ({
                        fullStream: (async function* () {
                            await releaseStream.promise;
                            yield {
                                type: 'finish',
                                finishReason: 'stop',
                                totalUsage: {
                                    inputTokens: 100,
                                    outputTokens: 50,
                                    totalTokens: 150,
                                },
                            };
                        })(),
                    }) as unknown as ReturnType<typeof streamText>
            );
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const driver = await executor.createDriver({ mcpManager }, { streaming: true });

            try {
                const modelStep = driver.runNextModelStep();

                expect(() => driver.getState()).toThrow(
                    'Turn driver cannot checkpoint during a model step'
                );
                releaseStream.resolve();
                await modelStep;
            } finally {
                driver.dispose();
            }
        });

        it('does not clear queued steer messages when checkpointing', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const driver = await executor.createDriver({ mcpManager }, { streaming: true });

            await driver.runNextModelStep();
            await steerQueue.enqueue({ content: [{ type: 'text', text: 'continue this turn' }] });
            const savedState = serializeTurnDriverState(driver.checkpoint());

            expect(savedState.phase).toBe('model-step-complete');
            expect(steerQueue.getAll()).toEqual([
                expect.objectContaining({
                    content: [{ type: 'text', text: 'continue this turn' }],
                }),
            ]);
        });

        it('should persist assistant response to history', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            const history = await contextManager.getHistory();
            expect(history.length).toBeGreaterThanOrEqual(2);

            const assistantMessages = history.filter((m) => m.role === 'assistant');
            expect(assistantMessages.length).toBeGreaterThan(0);
        });

        it('should emit events through real event bus', async () => {
            const thinkingHandler = vi.fn();
            const responseHandler = vi.fn();
            const runCompleteHandler = vi.fn();

            sessionEventBus.on('llm:thinking', thinkingHandler);
            sessionEventBus.on('llm:response', responseHandler);
            sessionEventBus.on('run:complete', runCompleteHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            expect(thinkingHandler).toHaveBeenCalledWith({});
            expect(responseHandler).toHaveBeenCalled();
            expect(runCompleteHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    finishReason: 'stop',
                    stepCount: 0,
                })
            );
        });

        it('should emit chunk events when streaming', async () => {
            const chunkHandler = vi.fn();
            sessionEventBus.on('llm:chunk', chunkHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            expect(chunkHandler).toHaveBeenCalled();
            expect(chunkHandler.mock.calls.some((call) => call[0].chunkType === 'text')).toBe(true);
        });

        it('stores the same messages, emits the same events, and reads no history per delta for a streamed reply with a tool call', async () => {
            toolManager.addTools([
                defineTool({
                    id: 'stream_tool',
                    description: 'Returns a string',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: async () => 'tool done',
                }),
            ]);
            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Checking.',
                            reasoning: 'Hm.',
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-stream',
                                    toolName: 'stream_tool',
                                    args: { value: 'one' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Done.',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );
            await contextManager.addUserMessage([{ type: 'text', text: 'Use the tool' }]);
            const emit = vi.spyOn(sessionEventBus, 'emit');
            const listMessages = vi.spyOn(conversationStore, 'listMessages');

            await executor.execute({ mcpManager }, true);

            // Ids, timestamps and timings differ between runs; the rest must not.
            const oneLinePerItem = (items: unknown[]) =>
                items.map((item) =>
                    JSON.stringify(item)
                        .replace(
                            /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
                            '<id>'
                        )
                        .replace(/"(timestamp|compactedAt|durationMs|latencyMs)":\d+/g, '"$1":0')
                );
            expect(oneLinePerItem(await conversationStore.listMessages({ sessionId })))
                .toMatchInlineSnapshot(`
              [
                "{"role":"user","id":"<id>","timestamp":0,"content":[{"type":"text","text":"Use the tool"}]}",
                "{"role":"assistant","assistantOutput":{"status":"complete"},"provider":"openai","model":"gpt-4","id":"<id>","timestamp":0,"toolCalls":[{"id":"call-stream","type":"function","function":{"name":"stream_tool","arguments":"{\\"value\\":\\"one\\"}"}}],"tokenUsage":{"inputTokens":100,"outputTokens":50,"totalTokens":150,"cacheReadTokens":0,"cacheWriteTokens":0},"estimatedCost":0.006,"pricingStatus":"estimated","reasoning":"Hm.","content":[{"type":"text","text":"Checking."}]}",
                "{"role":"tool","toolCallId":"call-stream","name":"stream_tool","presentationSnapshot":{"version":1,"source":{"type":"local"},"header":{"title":"Stream Tool"}},"success":true,"id":"<id>","timestamp":0,"content":[{"type":"text","text":"tool done"}]}",
                "{"role":"assistant","assistantOutput":{"status":"complete"},"provider":"openai","model":"gpt-4","id":"<id>","timestamp":0,"tokenUsage":{"inputTokens":100,"outputTokens":50,"totalTokens":150,"cacheReadTokens":0,"cacheWriteTokens":0},"estimatedCost":0.006,"pricingStatus":"estimated","content":[{"type":"text","text":"Done."}]}",
              ]
            `);
            expect(oneLinePerItem(emit.mock.calls)).toMatchInlineSnapshot(`
              [
                "["llm:thinking",{}]",
                "["llm:chunk",{"chunkType":"reasoning","content":"H"}]",
                "["llm:chunk",{"chunkType":"reasoning","content":"m"}]",
                "["llm:chunk",{"chunkType":"reasoning","content":"."}]",
                "["llm:chunk",{"chunkType":"text","content":"C"}]",
                "["llm:chunk",{"chunkType":"text","content":"h"}]",
                "["llm:chunk",{"chunkType":"text","content":"e"}]",
                "["llm:chunk",{"chunkType":"text","content":"c"}]",
                "["llm:chunk",{"chunkType":"text","content":"k"}]",
                "["llm:chunk",{"chunkType":"text","content":"i"}]",
                "["llm:chunk",{"chunkType":"text","content":"n"}]",
                "["llm:chunk",{"chunkType":"text","content":"g"}]",
                "["llm:chunk",{"chunkType":"text","content":"."}]",
                "["llm:response",{"content":"Checking.","reasoning":"Hm.","provider":"openai","model":"gpt-4","tokenUsage":{"inputTokens":100,"outputTokens":50,"totalTokens":150,"cacheReadTokens":0,"cacheWriteTokens":0},"messageId":"<id>","estimatedCost":0.006,"costBreakdown":{"inputUsd":0.003,"outputUsd":0.003,"reasoningUsd":0,"cacheReadUsd":0,"cacheWriteUsd":0,"totalUsd":0.006},"pricingStatus":"estimated","estimatedInputTokens":138,"finishReason":"tool-calls"}]",
                "["llm:tool-call",{"toolName":"stream_tool","presentationSnapshot":{"version":1,"source":{"type":"local"},"header":{"title":"Stream Tool"}},"args":{"value":"one"},"callId":"call-stream"}]",
                "["llm:tool-result",{"toolName":"stream_tool","presentationSnapshot":{"version":1,"source":{"type":"local"},"header":{"title":"Stream Tool"}},"callId":"call-stream","success":true,"sanitized":{"content":[{"type":"text","text":"tool done"}],"meta":{"toolName":"stream_tool","toolCallId":"call-stream","success":true}},"rawResult":"tool done"}]",
                "["llm:chunk",{"chunkType":"text","content":"D"}]",
                "["llm:chunk",{"chunkType":"text","content":"o"}]",
                "["llm:chunk",{"chunkType":"text","content":"n"}]",
                "["llm:chunk",{"chunkType":"text","content":"e"}]",
                "["llm:chunk",{"chunkType":"text","content":"."}]",
                "["llm:response",{"content":"Done.","provider":"openai","model":"gpt-4","tokenUsage":{"inputTokens":100,"outputTokens":50,"totalTokens":150,"cacheReadTokens":0,"cacheWriteTokens":0},"messageId":"<id>","estimatedCost":0.006,"costBreakdown":{"inputUsd":0.003,"outputUsd":0.003,"reasoningUsd":0,"cacheReadUsd":0,"cacheWriteUsd":0,"totalUsd":0.006},"pricingStatus":"estimated","estimatedInputTokens":152,"finishReason":"stop"}]",
                "["run:complete",{"finishReason":"stop","stepCount":1,"durationMs":0}]",
              ]
            `);
            // 20 full reads before: one per streamed delta, tool call and usage update. Now a
            // few per turn, none per delta.
            expect(listMessages.mock.calls.length).toBeLessThanOrEqual(3);
        });

        it('should not emit chunk events when not streaming', async () => {
            const chunkHandler = vi.fn();
            sessionEventBus.on('llm:chunk', chunkHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, false);

            expect(chunkHandler).not.toHaveBeenCalled();
        });
    });

    describe('Multi-Step Tool Execution', () => {
        it.each([
            { label: 'null error', result: { error: null, value: 'ok' }, success: true },
            { label: 'undefined error', result: { error: undefined, value: 'ok' }, success: true },
            { label: 'missing error', result: { value: 'ok' }, success: true },
            {
                label: 'empty error',
                result: { error: '', value: 'ok' },
                success: false,
                errorText: '',
            },
            { label: 'false error', result: { error: false }, success: false, errorText: 'false' },
            { label: 'numeric error', result: { error: 42 }, success: false, errorText: '42' },
            { label: 'true error', result: { error: true }, success: false, errorText: 'true' },
            {
                label: 'string error',
                result: { error: 'failed' },
                success: false,
                errorText: 'failed',
            },
            {
                label: 'object error',
                result: { error: { message: 'failed' } },
                success: false,
                errorText: 'failed',
            },
            {
                label: 'object without message',
                result: { error: { code: 'bad' } },
                success: false,
                errorText: '{"code":"bad"}',
            },
        ])('reports $label with success=$success', async ({ result, success, errorText }) => {
            toolManager.addTools([
                defineTool({
                    id: 'nullable_error',
                    description: 'Returns a result',
                    inputSchema: z.object({}).strict(),
                    execute: async () => result,
                }),
            ]);
            const onResult = vi.fn();
            sessionEventBus.on('llm:tool-result', onResult);
            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                { toolCallId: 'call-result', toolName: 'nullable_error', args: {} },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );
            await contextManager.addUserMessage([{ type: 'text', text: 'Use the tool' }]);
            await executor.execute({ mcpManager }, true);
            expect(onResult).toHaveBeenCalledWith(
                expect.objectContaining({
                    callId: 'call-result',
                    success,
                    ...(success ? {} : { error: errorText }),
                    sanitized: expect.objectContaining({
                        meta: expect.objectContaining({ success }),
                    }),
                })
            );
        });

        it('executes every sibling tool result before the next model step', async () => {
            toolManager.addTools([
                defineTool({
                    id: 'first_tool',
                    description: 'First tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: vi.fn().mockResolvedValue('first result'),
                }),
                defineTool({
                    id: 'second_tool',
                    description: 'Second tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: vi.fn().mockResolvedValue('second result'),
                }),
            ]);

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-first',
                                    toolName: 'first_tool',
                                    args: { value: 'one' },
                                },
                                {
                                    toolCallId: 'call-second',
                                    toolName: 'second_tool',
                                    args: { value: 'two' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Use tools' }]);
            const result = await executor.execute({ mcpManager }, true);

            expect(result.finishReason).toBe('stop');
            expect(streamText).toHaveBeenCalledTimes(2);
            const history = await contextManager.getHistory();
            const toolMessages = history.filter((message) => message.role === 'tool');
            expect(toolMessages).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        toolCallId: 'call-first',
                        name: 'first_tool',
                        success: true,
                    }),
                    expect.objectContaining({
                        toolCallId: 'call-second',
                        name: 'second_tool',
                        success: true,
                    }),
                ])
            );
            expect(toolMessages).toHaveLength(2);
        });

        it('offers no unlisted tool to the model and refuses a model call to one', async () => {
            const execute = vi.fn().mockResolvedValue('saved');
            toolManager.addTools([
                defineTool({
                    id: 'save_note',
                    description: 'Saves a note',
                    inputSchema: z.object({ text: z.string() }).strict(),
                    modelListing: 'unlisted',
                    execute,
                }),
            ]);

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-unlisted',
                                    toolName: 'save_note',
                                    args: { text: 'hello' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Save a note' }]);
            await executor.execute({ mcpManager }, true);

            const firstCallOptions = vi.mocked(streamText).mock.calls[0]?.[0];
            expect(Object.keys(firstCallOptions?.tools ?? {})).not.toContain('save_note');
            expect(execute).not.toHaveBeenCalled();
            const history = await contextManager.getHistory();
            expect(history.filter((message) => message.role === 'tool')).toEqual([
                expect.objectContaining({
                    toolCallId: 'call-unlisted',
                    name: 'save_note',
                    success: false,
                }),
            ]);
        });

        it('drives tool-call steps through the explicit turn driver boundary', async () => {
            const toolExecution = createDeferred<string>();
            const executeTool = vi.fn(() => toolExecution.promise);
            toolManager.addTools([
                defineTool({
                    id: 'driver_tool',
                    description: 'Driver tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: executeTool,
                }),
            ]);

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-driver',
                                    toolName: 'driver_tool',
                                    args: { value: 'one' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Use tools' }]);
            const driver = await executor.createDriver({ mcpManager }, { streaming: true });

            try {
                const toolStep = await driver.runNextModelStep();

                await expect(driver.decideNextStep()).rejects.toThrow(
                    'Tool calls must finish before deciding the next model step'
                );
                const firstToolExecution = driver.executeToolCalls();
                await expect(driver.executeToolCalls()).rejects.toThrow(
                    'Tool calls for the current model step have already run'
                );
                toolExecution.resolve('driver result');
                await firstToolExecution;
                expect(await driver.decideNextStep()).toEqual({
                    kind: 'continue',
                    stepCount: 1,
                });

                const finalStep = await driver.runNextModelStep();
                const stop = await driver.decideNextStep();
                const result = await driver.finish();

                expect(toolStep.result.finishReason).toBe('tool-calls');
                expect(finalStep.result.text).toBe('done');
                expect(stop).toEqual(
                    expect.objectContaining({
                        kind: 'stop',
                        finishReason: 'stop',
                    })
                );
                expect(result.text).toBe('done');
                expect(executeTool).toHaveBeenCalledTimes(1);
                expect(streamText).toHaveBeenCalledTimes(2);
                const history = await contextManager.getHistory();
                const driverToolMessages = history.filter(
                    (message) => message.role === 'tool' && message.toolCallId === 'call-driver'
                );
                expect(driverToolMessages).toEqual([
                    expect.objectContaining({
                        name: 'driver_tool',
                        success: true,
                    }),
                ]);
            } finally {
                driver.dispose();
            }
        });

        it('records turn loop spans for model steps and tool execution', async () => {
            const exporter = new InMemorySpanExporter();
            const provider = new BasicTracerProvider({
                spanProcessors: [new SimpleSpanProcessor(exporter)],
            });
            trace.setGlobalTracerProvider(provider);
            Reflect.set(globalThis, '__TELEMETRY__', { isInitialized: () => true });

            const executeTool = vi.fn(async () => 'telemetry result');
            toolManager.addTools([
                defineTool({
                    id: 'telemetry_tool',
                    description: 'Telemetry tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: executeTool,
                }),
            ]);

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-telemetry',
                                    toolName: 'telemetry_tool',
                                    args: { value: 'one' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            try {
                await contextManager.addUserMessage([{ type: 'text', text: 'Use tools' }]);
                await expect(executor.execute({ mcpManager }, true)).resolves.toMatchObject({
                    finishReason: 'stop',
                    text: 'done',
                });

                const spans = exporter.getFinishedSpans();
                const names = spans.map((span) => span.name);

                expect(names).toEqual(
                    expect.arrayContaining([
                        'turn.run_model_step',
                        'llm.stream',
                        'turn.execute_tool_calls',
                        'tool.prepare',
                        'tool.execute',
                        'tool.persist_result',
                        'turn.decide_next_step',
                    ])
                );

                const firstModelStep = spans.find(
                    (span) =>
                        span.name === 'turn.run_model_step' &&
                        span.attributes['turn.step_count'] === 0
                );
                const stream = spans.find((span) => span.name === 'llm.stream');
                const executeTools = spans.find((span) => span.name === 'turn.execute_tool_calls');
                const toolExecute = spans.find((span) => span.name === 'tool.execute');

                expect(firstModelStep?.attributes).toEqual(
                    expect.objectContaining({
                        'llm.finish_reason': 'tool-calls',
                        'llm.model': 'gpt-4',
                        'llm.provider': 'openai',
                        'tool.count': 1,
                        'turn.step_count': 0,
                    })
                );
                expect(stream?.attributes).toEqual(
                    expect.objectContaining({
                        'llm.finish_reason': 'tool-calls',
                        'tool.count': 1,
                    })
                );
                expect(executeTools?.attributes).toEqual(
                    expect.objectContaining({
                        'tool.count': 1,
                        'turn.step_count': 0,
                    })
                );
                expect(toolExecute?.attributes).toEqual(
                    expect.objectContaining({
                        'tool.call_id': 'call-telemetry',
                        'tool.name': 'telemetry_tool',
                        'tool.success': true,
                    })
                );
                expect(stream).toBeDefined();
                expect(firstModelStep).toBeDefined();
                expect(executeTools).toBeDefined();
                expect(toolExecute).toBeDefined();
                if (
                    stream === undefined ||
                    firstModelStep === undefined ||
                    executeTools === undefined ||
                    toolExecute === undefined
                ) {
                    throw new Error('Expected telemetry spans to be recorded.');
                }
            } finally {
                Reflect.deleteProperty(globalThis, '__TELEMETRY__');
                await provider.shutdown();
                trace.disable();
            }
        });

        it('rehydrates a tool-call model step before executing tools', async () => {
            const toolExecutionResult = createDeferred<string>();
            const executeTool = vi.fn(() => toolExecutionResult.promise);
            toolManager.addTools([
                defineTool({
                    id: 'driver_tool',
                    description: 'Driver tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: executeTool,
                }),
            ]);

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-rehydrate-driver',
                                    toolName: 'driver_tool',
                                    args: { value: 'one' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Use tools' }]);
            const firstDriver = await executor.createDriver({ mcpManager }, { streaming: true });
            const toolStep = await firstDriver.runNextModelStep();
            const savedState = serializeTurnDriverState(firstDriver.checkpoint());
            const restarted = restartExecutor();

            const rehydratedDriver = await restarted.executor.createDriver(
                { mcpManager },
                { streaming: true, state: savedState }
            );

            try {
                await expect(rehydratedDriver.decideNextStep()).rejects.toThrow(
                    'Tool calls must finish before deciding the next model step'
                );
                const toolExecution = rehydratedDriver.executeToolCalls();
                expect(() => rehydratedDriver.getState()).toThrow(
                    'Turn driver cannot checkpoint during tool execution'
                );
                toolExecutionResult.resolve('driver result');
                await toolExecution;
                expect(await rehydratedDriver.decideNextStep()).toEqual({
                    kind: 'continue',
                    stepCount: 1,
                });
                const readyState = serializeTurnDriverState(rehydratedDriver.checkpoint());
                const secondRestart = restartExecutor();

                const readyDriver = await secondRestart.executor.createDriver(
                    { mcpManager },
                    { streaming: true, state: readyState }
                );
                const finalStep = await readyDriver.runNextModelStep();
                const stop = await readyDriver.decideNextStep();
                const result = await readyDriver.finish();
                readyDriver.dispose();

                expect(savedState).toEqual(
                    expect.objectContaining({
                        phase: 'model-step-complete',
                        stepCount: 0,
                        startedAtMs: expect.any(Number),
                        toolCallsExecuted: false,
                    })
                );
                expect(readyState).toEqual(
                    expect.objectContaining({
                        phase: 'ready-for-model',
                        stepCount: 1,
                        startedAtMs: savedState.startedAtMs,
                    })
                );
                expect(toolStep.result.finishReason).toBe('tool-calls');
                expect(finalStep.result.text).toBe('done');
                expect(stop).toEqual(
                    expect.objectContaining({
                        kind: 'stop',
                        finishReason: 'stop',
                    })
                );
                expect(result.text).toBe('done');
                expect(executeTool).toHaveBeenCalledTimes(1);
                expect(streamText).toHaveBeenCalledTimes(2);
                const secondMessages = vi.mocked(streamText).mock.calls[1]?.[0].messages;
                expect(JSON.stringify(secondMessages)).toContain('call-rehydrate-driver');
                expect(JSON.stringify(secondMessages)).toContain('driver result');
                const history = await contextManager.getHistory();
                const driverToolMessages = history.filter(
                    (message) =>
                        message.role === 'tool' && message.toolCallId === 'call-rehydrate-driver'
                );
                expect(driverToolMessages).toEqual([
                    expect.objectContaining({
                        name: 'driver_tool',
                        success: true,
                    }),
                ]);
            } finally {
                rehydratedDriver.dispose();
            }
        });

        it('records model tool execution with the current model step when host context omits modelStepId', async () => {
            const executeTool = vi.fn(() => 'driver result');
            toolManager.addTools([
                defineTool({
                    id: 'driver_tool',
                    description: 'Driver tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: executeTool,
                }),
            ]);

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-host-context',
                                    toolName: 'driver_tool',
                                    args: { value: 'one' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            const runContext = createAgentRunContext({
                sessionId,
                hostRuntime: {
                    ids: {
                        runId: 'run-cloud',
                        turnId: 'turn-cloud',
                    },
                },
            });
            const hostedExecutor = createExecutorWithContext(contextManager, undefined, runContext);

            await contextManager.addUserMessage([{ type: 'text', text: 'Use tools' }]);
            const result = await hostedExecutor.execute({ mcpManager }, true);

            const executionId = createToolExecutionId({
                runId: 'run-cloud',
                turnId: 'turn-cloud',
                modelStepId: 'in-memory-model-step-0',
                toolCallId: 'call-host-context',
            });
            await expect(stores.getStore('toolExecutions').get({ executionId })).resolves.toEqual(
                expect.objectContaining({
                    identity: {
                        runId: 'run-cloud',
                        turnId: 'turn-cloud',
                        modelStepId: 'in-memory-model-step-0',
                        toolCallId: 'call-host-context',
                    },
                    status: 'completed',
                    toolName: 'driver_tool',
                })
            );
            expect(result.text).toBe('done');
            expect(executeTool).toHaveBeenCalledTimes(1);
        });

        it('preserves external cancellation when rehydrating before tool execution', async () => {
            const executeTool = vi.fn().mockResolvedValue('should not run');
            toolManager.addTools([
                defineTool({
                    id: 'cancelled_driver_tool',
                    description: 'Cancelled driver tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: executeTool,
                }),
            ]);

            vi.mocked(streamText).mockImplementationOnce(
                () =>
                    createMockStream({
                        finishReason: 'tool-calls',
                        toolCalls: [
                            {
                                toolCallId: 'call-cancelled-rehydrate',
                                toolName: 'cancelled_driver_tool',
                                args: { value: 'one' },
                            },
                        ],
                    }) as unknown as ReturnType<typeof streamText>
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Use tools' }]);
            const firstDriver = await executor.createDriver({ mcpManager }, { streaming: true });
            await firstDriver.runNextModelStep();
            const savedState = serializeTurnDriverState(firstDriver.checkpoint());

            const abortController = new AbortController();
            abortController.abort();
            const restarted = restartExecutor(abortController.signal);
            const rehydratedDriver = await restarted.executor.createDriver(
                { mcpManager },
                { streaming: true, state: savedState }
            );

            try {
                await rehydratedDriver.executeToolCalls();
                const stop = await rehydratedDriver.decideNextStep();

                expect(stop).toEqual({
                    kind: 'stop',
                    stepCount: 0,
                    finishReason: 'cancelled',
                });
                expect(executeTool).not.toHaveBeenCalled();
                const history = await restarted.contextManager.getHistory();
                expect(history).toContainEqual(
                    expect.objectContaining({
                        role: 'tool',
                        toolCallId: 'call-cancelled-rehydrate',
                        name: 'cancelled_driver_tool',
                        success: false,
                        content: [
                            {
                                type: 'text',
                                text: '{"error":"Cancelled by user","cancelled":true}',
                            },
                        ],
                    })
                );
            } finally {
                rehydratedDriver.dispose();
            }
        });

        it('rehydrates a stopped turn before finishing', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const firstDriver = await executor.createDriver({ mcpManager }, { streaming: true });
            await firstDriver.runNextModelStep();
            const stop = await firstDriver.decideNextStep();
            const savedState = serializeTurnDriverState(firstDriver.checkpoint());
            const restarted = restartExecutor();

            const rehydratedDriver = await restarted.executor.createDriver(
                { mcpManager },
                { streaming: true, state: savedState }
            );

            try {
                const result = await rehydratedDriver.finish();

                expect(stop).toEqual(
                    expect.objectContaining({
                        kind: 'stop',
                        finishReason: 'stop',
                    })
                );
                expect(savedState).toEqual(
                    expect.objectContaining({
                        phase: 'stopped',
                        stepCount: 0,
                        startedAtMs: expect.any(Number),
                        lastFinishReason: 'stop',
                    })
                );
                expect(result).toEqual(
                    expect.objectContaining({
                        finishReason: 'stop',
                        stepCount: 0,
                        text: 'Hello!',
                        usage: {
                            inputTokens: 100,
                            outputTokens: 50,
                            totalTokens: 150,
                            cacheReadTokens: 0,
                            cacheWriteTokens: 0,
                        },
                    })
                );
                await expect(rehydratedDriver.runNextModelStep()).rejects.toThrow(
                    'Turn driver has already finished'
                );
            } finally {
                rehydratedDriver.dispose();
            }
        });

        it('passes model-only tool definitions to streamText', async () => {
            toolManager.addTools([
                defineTool({
                    id: 'sdk_only',
                    description: 'SDK only tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: vi.fn().mockResolvedValue('tool result'),
                }),
            ]);

            await contextManager.addUserMessage([{ type: 'text', text: 'Use tools' }]);
            await executor.execute({ mcpManager }, true);

            const firstCallOptions = vi.mocked(streamText).mock.calls[0]?.[0];
            expect(firstCallOptions).toEqual(
                expect.objectContaining({
                    tools: expect.objectContaining({
                        sdk_only: expect.objectContaining({
                            description: 'SDK only tool',
                        }),
                    }),
                })
            );
            expect(firstCallOptions).toEqual(
                expect.objectContaining({
                    tools: expect.objectContaining({
                        sdk_only: expect.not.objectContaining({
                            execute: expect.any(Function),
                        }),
                    }),
                })
            );
            expect(firstCallOptions).toEqual(
                expect.objectContaining({
                    tools: expect.objectContaining({
                        sdk_only: expect.not.objectContaining({
                            onInputAvailable: expect.any(Function),
                        }),
                    }),
                })
            );
        });

        it('preserves single-step model request options at the streamText boundary', async () => {
            toolManager.addTools([
                defineTool({
                    id: 'sdk_only',
                    description: 'SDK only tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: vi.fn().mockResolvedValue('tool result'),
                }),
            ]);

            await contextManager.addUserMessage([{ type: 'text', text: 'Use tools' }]);
            await executor.execute({ mcpManager }, true);

            const firstCallOptions = vi.mocked(streamText).mock.calls[0]?.[0];
            expect(firstCallOptions).toEqual(
                expect.objectContaining({
                    model: expect.objectContaining({ modelId: 'test-model' }),
                    messages: expect.arrayContaining([
                        expect.objectContaining({
                            role: 'user',
                            content: [{ type: 'text', text: 'Use tools' }],
                        }),
                    ]),
                    tools: expect.objectContaining({
                        sdk_only: expect.objectContaining({
                            description: 'SDK only tool',
                        }),
                    }),
                    maxOutputTokens: 4096,
                    maxRetries: 0,
                    temperature: 0.7,
                })
            );
            expect(firstCallOptions?.stopWhen).toBeDefined();
            expect(firstCallOptions?.abortSignal).toBeInstanceOf(AbortSignal);
        });

        it('uses the requested reasoning for a prepared model step', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const driver = await executor.createDriver({ mcpManager }, { streaming: true });
            try {
                await driver.prepareNextModelStep({ reasoning: { variant: 'low' } });
                expect(driver.checkpoint()).toEqual(
                    expect.objectContaining({
                        request: expect.objectContaining({
                            reasoning: { reasoningVariant: 'low' },
                        }),
                    })
                );
            } finally {
                driver.dispose();
            }
        });

        it('passes provider reasoning options through the model step request', async () => {
            const reasoningExecutor = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, reasoning: { variant: 'high' } },
                { provider: 'openai', model: 'gpt-5.2' },
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Think harder' }]);
            await reasoningExecutor.execute({ mcpManager }, true);

            const firstCallOptions = vi.mocked(streamText).mock.calls[0]?.[0];
            expect(firstCallOptions).toEqual(
                expect.objectContaining({
                    providerOptions: {
                        openai: {
                            reasoningEffort: 'high',
                            reasoningSummary: 'auto',
                        },
                    },
                })
            );
        });

        it('preserves auto-approved write diff metadata through executor events and history', async () => {
            toolManager.addTools([
                defineTool({
                    id: 'write_file',
                    description: 'Write file',
                    inputSchema: z.object({ path: z.string(), content: z.string() }).strict(),
                    execute: vi.fn().mockResolvedValue({
                        ok: true,
                        _display: {
                            type: 'diff',
                            filename: 'src/app.ts',
                            unified: '--- a/src/app.ts\n+++ b/src/app.ts\n@@\n-old\n+new',
                            additions: 1,
                            deletions: 1,
                        },
                    }),
                    presentation: {
                        describeHeader: (input) => ({
                            title: 'Write',
                            argsText: input.path,
                        }),
                        describeResult: (_result, input) => ({
                            summaryText: `Updated ${input.path}`,
                        }),
                    },
                }),
            ]);
            const toolResultHandler = vi.fn();
            sessionEventBus.on('llm:tool-result', toolResultHandler);

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-write',
                                    toolName: 'write_file',
                                    args: { path: 'src/app.ts', content: 'new' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Write the file' }]);
            await executor.execute({ mcpManager }, true);

            expect(toolResultHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    toolName: 'write_file',
                    callId: 'call-write',
                    success: true,
                    presentationSnapshot: expect.objectContaining({
                        header: expect.objectContaining({
                            title: 'Write',
                            argsText: 'src/app.ts',
                        }),
                        result: {
                            summaryText: 'Updated src/app.ts',
                        },
                    }),
                    sanitized: expect.objectContaining({
                        meta: expect.objectContaining({
                            display: expect.objectContaining({
                                type: 'diff',
                                filename: 'src/app.ts',
                                additions: 1,
                                deletions: 1,
                            }),
                        }),
                    }),
                })
            );

            const history = await contextManager.getHistory();
            expect(history).toContainEqual(
                expect.objectContaining({
                    role: 'tool',
                    toolCallId: 'call-write',
                    name: 'write_file',
                    success: true,
                    presentationSnapshot: expect.objectContaining({
                        result: {
                            summaryText: 'Updated src/app.ts',
                        },
                    }),
                    displayData: expect.objectContaining({
                        type: 'diff',
                        filename: 'src/app.ts',
                    }),
                })
            );
        });

        it('records manual approval before executing a model tool call', async () => {
            const manualApprovalStore = createInMemorySessionApprovalStore(logger);
            const manualApprovalManager = new ApprovalManager(
                {
                    permissions: { mode: 'asks-you', timeout: 120000 },
                    elicitation: { enabled: false, timeout: 120000 },
                },
                logger,
                manualApprovalStore
            );
            const approvalStarted = createDeferred<void>();
            const approvalDecision = createDeferred<ApprovalResponse>();
            const approvalHandler = vi.fn(async (request) => {
                approvalStarted.resolve();
                return approvalDecision.promise.then((response) => ({
                    ...response,
                    approvalId: request.approvalId,
                }));
            });
            manualApprovalManager.setHandler(approvalHandler);

            const allowedToolsProvider = {
                isToolAllowed: vi.fn().mockResolvedValue(false),
                allowTool: vi.fn(),
                disallowTool: vi.fn(),
            };
            const manualToolManager = new ToolManager(
                mcpManager,
                manualApprovalManager,
                allowedToolsProvider,
                'asks-you',
                agentEventBus,
                { alwaysAllow: [] },
                [],
                logger,
                createInMemorySessionToolPreferencesStore(logger),
                new InMemoryDextoStores().getStore('toolExecutions')
            );
            await manualToolManager.initialize();
            manualToolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            const executeTool = vi.fn().mockResolvedValue('approved result');
            manualToolManager.addTools([
                defineTool({
                    id: 'needs_approval',
                    description: 'Needs approval',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: executeTool,
                }),
            ]);
            const manualExecutor = new TurnExecutor(
                createMockModel(),
                manualToolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, maxOutputTokens: 4096, temperature: 0.7 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-approval',
                                    toolName: 'needs_approval',
                                    args: { value: 'one' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Use the manual tool' }]);
            const execution = manualExecutor.execute({ mcpManager }, true);
            await approvalStarted.promise;
            expect(executeTool).not.toHaveBeenCalled();
            approvalDecision.resolve({
                approvalId: 'filled-by-handler',
                status: ApprovalStatus.APPROVED,
            });
            await execution;

            expect(approvalHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'tool_approval',
                    metadata: expect.objectContaining({
                        toolName: 'needs_approval',
                    }),
                }),
                { deferrable: true }
            );
            expect(executeTool).toHaveBeenCalledWith(
                { value: 'one' },
                expect.objectContaining({
                    sessionId,
                })
            );
            const approvalId = approvalHandler.mock.calls[0]?.[0].approvalId;
            expect(approvalId).toEqual(expect.any(String));
            await expect(manualApprovalStore.getResponse({ approvalId })).resolves.toEqual(
                expect.objectContaining({
                    status: ApprovalStatus.APPROVED,
                })
            );
            const history = await contextManager.getHistory();
            expect(history).toContainEqual(
                expect.objectContaining({
                    role: 'tool',
                    toolCallId: 'call-approval',
                    name: 'needs_approval',
                    success: true,
                })
            );
        });

        it('appends an error tool result when approval handling throws', async () => {
            const manualApprovalManager = new ApprovalManager(
                {
                    permissions: { mode: 'asks-you', timeout: 120000 },
                    elicitation: { enabled: false, timeout: 120000 },
                },
                logger,
                createInMemorySessionApprovalStore(logger)
            );
            const executeTool = vi.fn().mockResolvedValue('should not run');
            const manualToolManager = new ToolManager(
                mcpManager,
                manualApprovalManager,
                {
                    isToolAllowed: vi.fn().mockResolvedValue(false),
                    allowTool: vi.fn(),
                    disallowTool: vi.fn(),
                },
                'asks-you',
                agentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'approval_error',
                        description: 'Approval error',
                        inputSchema: z.object({ value: z.string() }).strict(),
                        execute: executeTool,
                    }),
                ],
                logger,
                createInMemorySessionToolPreferencesStore(logger),
                new InMemoryDextoStores().getStore('toolExecutions')
            );
            await manualToolManager.initialize();
            manualToolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            const manualExecutor = new TurnExecutor(
                createMockModel(),
                manualToolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, maxOutputTokens: 4096, temperature: 0.7 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-approval-error',
                                    toolName: 'approval_error',
                                    args: { value: 'one' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'handled error',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Use the manual tool' }]);
            await manualExecutor.execute({ mcpManager }, true);

            expect(executeTool).not.toHaveBeenCalled();
            expect(streamText).toHaveBeenCalledTimes(2);
            const history = await contextManager.getHistory();
            expect(history).toContainEqual(
                expect.objectContaining({
                    role: 'tool',
                    toolCallId: 'call-approval-error',
                    name: 'approval_error',
                    success: false,
                })
            );
        });

        it('executes ready siblings while an earlier sibling waits for approval and persists model order', async () => {
            const approvalDecision = createDeferred<{
                approvalId: string;
                status: typeof ApprovalStatus.APPROVED;
            }>();
            const approvalStarted = createDeferred<void>();
            const readyExecuted = createDeferred<void>();
            const order: string[] = [];
            sessionEventBus.on('llm:tool-call', (event) => {
                order.push(`tool-call:${event.callId}`);
            });
            const manualApprovalManager = new ApprovalManager(
                {
                    permissions: { mode: 'asks-you', timeout: 120000 },
                    elicitation: { enabled: false, timeout: 120000 },
                },
                logger,
                createInMemorySessionApprovalStore(logger)
            );
            const approvalHandler = vi.fn(async (request) => {
                approvalStarted.resolve();
                const decision = await approvalDecision.promise;
                return {
                    ...decision,
                    approvalId: request.approvalId,
                };
            });
            manualApprovalManager.setHandler(approvalHandler);

            const allowedToolsProvider = {
                isToolAllowed: vi.fn(async (toolName) => toolName === 'ready_sibling'),
                allowTool: vi.fn(),
                disallowTool: vi.fn(),
            };
            const siblingToolManager = new ToolManager(
                mcpManager,
                manualApprovalManager,
                allowedToolsProvider,
                'asks-you',
                agentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'approval_sibling',
                        description: 'Approval sibling',
                        inputSchema: z.object({ value: z.string() }).strict(),
                        execute: vi.fn(async () => {
                            order.push('execute:call-approval-first');
                            return 'approved sibling result';
                        }),
                    }),
                    defineTool({
                        id: 'ready_sibling',
                        description: 'Ready sibling',
                        inputSchema: z.object({ value: z.string() }).strict(),
                        execute: vi.fn(async () => {
                            order.push('execute:call-ready-second');
                            readyExecuted.resolve();
                            return 'ready sibling result';
                        }),
                    }),
                ],
                logger,
                createInMemorySessionToolPreferencesStore(logger),
                new InMemoryDextoStores().getStore('toolExecutions')
            );
            await siblingToolManager.initialize();
            siblingToolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            const siblingExecutor = new TurnExecutor(
                createMockModel(),
                siblingToolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, maxOutputTokens: 4096, temperature: 0.7 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-approval-first',
                                    toolName: 'approval_sibling',
                                    args: { value: 'wait' },
                                },
                                {
                                    toolCallId: 'call-ready-second',
                                    toolName: 'ready_sibling',
                                    args: { value: 'run' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Use sibling tools' }]);
            const execution = siblingExecutor.execute({ mcpManager }, true);

            await approvalStarted.promise;
            await readyExecuted.promise;
            expect(order).toEqual([
                'tool-call:call-approval-first',
                'tool-call:call-ready-second',
                'execute:call-ready-second',
            ]);
            expect(streamText).toHaveBeenCalledTimes(1);

            approvalDecision.resolve({
                approvalId: 'filled-by-handler',
                status: ApprovalStatus.APPROVED,
            });
            await execution;

            expect(streamText).toHaveBeenCalledTimes(2);
            const history = await contextManager.getHistory();
            const toolMessages = history.filter((message) => message.role === 'tool');
            expect(toolMessages.map((message) => message.toolCallId)).toEqual([
                'call-approval-first',
                'call-ready-second',
            ]);
            expect(toolMessages.map((message) => message.content)).toEqual([
                [{ type: 'text', text: 'approved sibling result' }],
                [{ type: 'text', text: 'ready sibling result' }],
            ]);
        });

        describe('deferred approvals', () => {
            const approvalStore = () => createInMemorySessionApprovalStore(logger);
            const siblingTools = (approvalSibling: Pick<Tool, 'needsApproval'> = {}) => {
                const executeApproved = vi.fn(async () => 'approved sibling result');
                const executeReady = vi.fn(async () => 'ready sibling result');
                const tools = [
                    defineTool({
                        id: 'approval_sibling',
                        description: 'Approval sibling',
                        inputSchema: z.object({ value: z.string() }).strict(),
                        execute: executeApproved,
                        ...approvalSibling,
                    }),
                    defineTool({
                        id: 'ready_sibling',
                        description: 'Ready sibling',
                        inputSchema: z.object({ value: z.string() }).strict(),
                        execute: executeReady,
                    }),
                ];
                return { executeApproved, executeReady, tools };
            };
            const startSiblingProcess = async (
                handler: ApprovalHandler,
                tools: ReturnType<typeof siblingTools>['tools'],
                approvals: ReturnType<typeof approvalStore>,
                mode: 'asks-you' | 'full-access' = 'asks-you'
            ) => {
                const processApprovals = new ApprovalManager(
                    {
                        permissions: { mode, timeout: 120000 },
                        elicitation: { enabled: false, timeout: 120000 },
                    },
                    logger,
                    approvals
                );
                processApprovals.setHandler(handler);
                const processTools = new ToolManager(
                    mcpManager,
                    processApprovals,
                    {
                        isToolAllowed: vi.fn(async (toolName) => toolName === 'ready_sibling'),
                        allowTool: vi.fn(),
                        disallowTool: vi.fn(),
                    },
                    mode,
                    agentEventBus,
                    { alwaysAllow: [] },
                    tools,
                    logger,
                    createInMemorySessionToolPreferencesStore(logger),
                    stores.getStore('toolExecutions')
                );
                await processTools.initialize();
                processTools.setToolExecutionContextFactory((baseContext) => baseContext);
                return new TurnExecutor(
                    createMockModel(),
                    processTools,
                    createContextManagerFromPersistedStore(),
                    sessionEventBus,
                    resourceManager,
                    sessionId,
                    { maxSteps: 10, maxOutputTokens: 4096, temperature: 0.7 },
                    llmContext,
                    logger,
                    steerQueue,
                    followUpQueue
                );
            };
            const mockSiblingStep = (readyArgs: Record<string, unknown>) => {
                vi.mocked(streamText).mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-approval-first',
                                    toolName: 'approval_sibling',
                                    args: { value: 'wait' },
                                },
                                {
                                    toolCallId: 'call-ready-second',
                                    toolName: 'ready_sibling',
                                    args: readyArgs,
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                );
            };
            const toolMessageContents = async () =>
                (await contextManager.getHistory())
                    .filter((message) => message.role === 'tool')
                    .map((message) => message.content);

            it('defers a tool call approval and resumes the batch without running a settled sibling again', async () => {
                const approvals = approvalStore();
                const { executeApproved, executeReady, tools } = siblingTools();
                mockSiblingStep({ value: 'run' });
                await contextManager.addUserMessage([{ type: 'text', text: 'Use sibling tools' }]);

                const deferringHandler = vi.fn(async (request: ApprovalRequest, context) => {
                    if (context?.deferrable !== true)
                        throw new Error('Expected a deferrable request');
                    throw new ApprovalDeferredError(request.approvalId);
                });
                const firstDriver = await (
                    await startSiblingProcess(deferringHandler, tools, approvals)
                ).createDriver({ mcpManager }, { streaming: true });
                await firstDriver.runNextModelStep();
                const deferred = await firstDriver.executeToolCalls();
                const deferredApprovalId = deferringHandler.mock.calls[0]?.[0].approvalId;
                const savedState = serializeTurnDriverState(firstDriver.checkpoint());
                firstDriver.dispose();

                expect(deferred).toEqual({ kind: 'deferred', approvalIds: [deferredApprovalId] });
                expect(savedState).toEqual(
                    expect.objectContaining({
                        phase: 'model-step-complete',
                        toolCallsExecuted: false,
                    })
                );
                expect(executeReady).toHaveBeenCalledTimes(1);
                expect(executeApproved).not.toHaveBeenCalled();
                expect(await toolMessageContents()).toEqual([]);

                const answeringHandler = vi.fn(async (request: ApprovalRequest) => ({
                    approvalId: request.approvalId,
                    status: ApprovalStatus.APPROVED,
                }));
                const resumedDriver = await (
                    await startSiblingProcess(answeringHandler, tools, approvals)
                ).createDriver({ mcpManager }, { streaming: true, state: savedState });
                try {
                    expect(await resumedDriver.executeToolCalls()).toEqual({ kind: 'executed' });
                    expect(await resumedDriver.decideNextStep()).toEqual({
                        kind: 'continue',
                        stepCount: 1,
                    });
                } finally {
                    resumedDriver.dispose();
                }

                expect(answeringHandler).toHaveBeenCalledTimes(1);
                expect(answeringHandler.mock.calls[0]?.[0].approvalId).toBe(deferredApprovalId);
                expect(executeApproved).toHaveBeenCalledTimes(1);
                expect(executeReady).toHaveBeenCalledTimes(1);
                expect(await toolMessageContents()).toEqual([
                    [{ type: 'text', text: 'approved sibling result' }],
                    [{ type: 'text', text: 'ready sibling result' }],
                ]);
            });

            it('defers and resumes an always-ask approval that auto-approve mode cannot settle', async () => {
                const approvals = approvalStore();
                const { executeApproved, executeReady, tools } = siblingTools({
                    needsApproval: { kind: 'always-ask' },
                });
                mockSiblingStep({ value: 'run' });
                await contextManager.addUserMessage([{ type: 'text', text: 'Use sibling tools' }]);

                const deferringHandler = vi.fn(async (request: ApprovalRequest, context) => {
                    if (context?.deferrable !== true)
                        throw new Error('Expected a deferrable request');
                    throw new ApprovalDeferredError(request.approvalId);
                });
                const firstDriver = await (
                    await startSiblingProcess(deferringHandler, tools, approvals, 'full-access')
                ).createDriver({ mcpManager }, { streaming: true });
                await firstDriver.runNextModelStep();
                const deferred = await firstDriver.executeToolCalls();
                const deferredRequest = deferringHandler.mock.calls[0]?.[0];
                const savedState = serializeTurnDriverState(firstDriver.checkpoint());
                firstDriver.dispose();

                expect(deferringHandler).toHaveBeenCalledTimes(1);
                expect(deferredRequest).toEqual(
                    expect.objectContaining({
                        autoApproval: 'disallowed',
                        metadata: expect.objectContaining({ toolName: 'approval_sibling' }),
                    })
                );
                expect(deferred).toEqual({
                    kind: 'deferred',
                    approvalIds: [deferredRequest?.approvalId],
                });
                expect(executeApproved).not.toHaveBeenCalled();
                expect(executeReady).toHaveBeenCalledTimes(1);

                const answeringHandler = vi.fn(async (request: ApprovalRequest) => ({
                    approvalId: request.approvalId,
                    status: ApprovalStatus.APPROVED,
                }));
                const resumedDriver = await (
                    await startSiblingProcess(answeringHandler, tools, approvals, 'full-access')
                ).createDriver({ mcpManager }, { streaming: true, state: savedState });
                try {
                    expect(await resumedDriver.executeToolCalls()).toEqual({ kind: 'executed' });
                } finally {
                    resumedDriver.dispose();
                }

                expect(answeringHandler).toHaveBeenCalledTimes(1);
                expect(answeringHandler.mock.calls[0]?.[0]).toEqual(
                    expect.objectContaining({
                        approvalId: deferredRequest?.approvalId,
                        autoApproval: 'disallowed',
                    })
                );
                expect(executeApproved).toHaveBeenCalledTimes(1);
                expect(executeReady).toHaveBeenCalledTimes(1);
            });

            it('does not offer deferral when a sibling starts in the background', async () => {
                const { executeApproved, tools } = siblingTools();
                mockSiblingStep({ value: 'run', __meta: { runInBackground: true } });
                await contextManager.addUserMessage([{ type: 'text', text: 'Use sibling tools' }]);

                const handler = vi.fn(async (request: ApprovalRequest) => ({
                    approvalId: request.approvalId,
                    status: ApprovalStatus.APPROVED,
                }));
                const driver = await (
                    await startSiblingProcess(handler, tools, approvalStore())
                ).createDriver({ mcpManager }, { streaming: true });
                try {
                    await driver.runNextModelStep();
                    expect(await driver.executeToolCalls()).toEqual({ kind: 'executed' });
                } finally {
                    driver.dispose();
                }

                expect(handler).toHaveBeenCalledWith(
                    expect.objectContaining({ type: 'tool_approval' }),
                    { deferrable: false }
                );
                expect(executeApproved).toHaveBeenCalledTimes(1);
            });

            it('fails a call closed when its handler defers a different approval', async () => {
                const { executeApproved, executeReady, tools } = siblingTools();
                mockSiblingStep({ value: 'run' });
                await contextManager.addUserMessage([{ type: 'text', text: 'Use sibling tools' }]);

                const driver = await (
                    await startSiblingProcess(
                        async () => {
                            throw new ApprovalDeferredError('some-other-approval');
                        },
                        tools,
                        approvalStore()
                    )
                ).createDriver({ mcpManager }, { streaming: true });
                try {
                    await driver.runNextModelStep();
                    expect(await driver.executeToolCalls()).toEqual({ kind: 'executed' });
                } finally {
                    driver.dispose();
                }

                expect(executeApproved).not.toHaveBeenCalled();
                expect(executeReady).toHaveBeenCalledTimes(1);
                const [approvalResult] = await toolMessageContents();
                expect(JSON.stringify(approvalResult)).toContain('some-other-approval');
            });
        });

        it('fails a turn that cannot pause when its approval is deferred', async () => {
            const deferringApprovals = new ApprovalManager(
                {
                    permissions: { mode: 'asks-you', timeout: 120000 },
                    elicitation: { enabled: false, timeout: 120000 },
                },
                logger,
                createInMemorySessionApprovalStore(logger)
            );
            deferringApprovals.setHandler(async (request) => {
                throw new ApprovalDeferredError(request.approvalId);
            });
            const executeTool = vi.fn(async () => 'ran');
            const deferringTools = new ToolManager(
                mcpManager,
                deferringApprovals,
                {
                    isToolAllowed: vi.fn(async () => false),
                    allowTool: vi.fn(),
                    disallowTool: vi.fn(),
                },
                'asks-you',
                agentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'approval_tool',
                        description: 'Approval tool',
                        inputSchema: z.object({}).strict(),
                        execute: executeTool,
                    }),
                ],
                logger,
                createInMemorySessionToolPreferencesStore(logger),
                new InMemoryDextoStores().getStore('toolExecutions')
            );
            await deferringTools.initialize();
            deferringTools.setToolExecutionContextFactory((baseContext) => baseContext);
            vi.mocked(streamText).mockImplementationOnce(
                () =>
                    createMockStream({
                        finishReason: 'tool-calls',
                        toolCalls: [
                            { toolCallId: 'call-deferred', toolName: 'approval_tool', args: {} },
                        ],
                    }) as unknown as ReturnType<typeof streamText>
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Use the tool' }]);
            await expect(
                new TurnExecutor(
                    createMockModel(),
                    deferringTools,
                    contextManager,
                    sessionEventBus,
                    resourceManager,
                    sessionId,
                    { maxSteps: 10, maxOutputTokens: 4096, temperature: 0.7 },
                    llmContext,
                    logger,
                    steerQueue,
                    followUpQueue
                ).execute({ mcpManager }, true)
            ).rejects.toThrow('A tool approval was deferred in a turn that cannot pause');
            expect(executeTool).not.toHaveBeenCalled();
        });

        it('auto-approves pending same-tool siblings when the first approval remembers the tool', async () => {
            const approvalHandler = createPendingApprovalHandler();
            const manualApprovalManager = new ApprovalManager(
                {
                    permissions: { mode: 'asks-you', timeout: 120000 },
                    elicitation: { enabled: false, timeout: 120000 },
                },
                logger,
                createInMemorySessionApprovalStore(logger)
            );
            manualApprovalManager.setHandler(approvalHandler);

            const allowedTools = new Set<string>();
            const allowedToolsProvider = {
                isToolAllowed: vi.fn(async (toolName) => allowedTools.has(toolName)),
                allowTool: vi.fn(async (toolName) => {
                    allowedTools.add(toolName);
                }),
                disallowTool: vi.fn(),
            };
            const executeTool = vi
                .fn()
                .mockResolvedValueOnce('first approved result')
                .mockResolvedValueOnce('second auto-approved result');
            const siblingToolManager = new ToolManager(
                mcpManager,
                manualApprovalManager,
                allowedToolsProvider,
                'asks-you',
                agentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute: executeTool,
                    }),
                ],
                logger,
                createInMemorySessionToolPreferencesStore(logger),
                new InMemoryDextoStores().getStore('toolExecutions')
            );
            await siblingToolManager.initialize();
            siblingToolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            const siblingExecutor = new TurnExecutor(
                createMockModel(),
                siblingToolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, maxOutputTokens: 4096, temperature: 0.7 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-write-first',
                                    toolName: 'write_file',
                                    args: { path: 'src/one.ts' },
                                },
                                {
                                    toolCallId: 'call-write-second',
                                    toolName: 'write_file',
                                    args: { path: 'src/two.ts' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Write two files' }]);
            const execution = siblingExecutor.execute({ mcpManager }, true);

            await vi.waitFor(() => expect(approvalHandler.pending.size).toBe(2));
            const firstApprovalId = Array.from(approvalHandler.pending.keys())[0]!;
            approvalHandler.resolveApproval(firstApprovalId, {
                status: ApprovalStatus.APPROVED,
                sessionId,
                data: { rememberChoice: true },
            });
            await execution;

            expect(allowedToolsProvider.allowTool).toHaveBeenCalledWith('write_file', sessionId);
            expect(executeTool).toHaveBeenCalledTimes(2);
            expect(approvalHandler.pending.size).toBe(0);
            const history = await contextManager.getHistory();
            const toolMessages = history.filter((message) => message.role === 'tool');
            expect(toolMessages.map((message) => message.toolCallId)).toEqual([
                'call-write-first',
                'call-write-second',
            ]);
        });

        it('uses a remembered tool approval on a later model step without prompting again', async () => {
            const approvalHandler = createPendingApprovalHandler();
            const manualApprovalManager = new ApprovalManager(
                {
                    permissions: { mode: 'asks-you', timeout: 120000 },
                    elicitation: { enabled: false, timeout: 120000 },
                },
                logger,
                createInMemorySessionApprovalStore(logger)
            );
            manualApprovalManager.setHandler(approvalHandler);

            const allowedTools = new Set<string>();
            const allowedToolsProvider = {
                isToolAllowed: vi.fn(async (toolName) => allowedTools.has(toolName)),
                allowTool: vi.fn(async (toolName) => {
                    allowedTools.add(toolName);
                }),
                disallowTool: vi.fn(),
            };
            const executeTool = vi
                .fn()
                .mockResolvedValueOnce('first result')
                .mockResolvedValueOnce('later result');
            const rememberingToolManager = new ToolManager(
                mcpManager,
                manualApprovalManager,
                allowedToolsProvider,
                'asks-you',
                agentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute: executeTool,
                    }),
                ],
                logger,
                createInMemorySessionToolPreferencesStore(logger),
                new InMemoryDextoStores().getStore('toolExecutions')
            );
            await rememberingToolManager.initialize();
            rememberingToolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            const rememberingExecutor = new TurnExecutor(
                createMockModel(),
                rememberingToolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, maxOutputTokens: 4096, temperature: 0.7 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-write-first',
                                    toolName: 'write_file',
                                    args: { path: 'src/one.ts' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-write-later',
                                    toolName: 'write_file',
                                    args: { path: 'src/two.ts' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Write files' }]);
            const execution = rememberingExecutor.execute({ mcpManager }, true);

            await vi.waitFor(() => expect(approvalHandler.pending.size).toBe(1));
            const firstApprovalId = Array.from(approvalHandler.pending.keys())[0]!;
            approvalHandler.resolveApproval(firstApprovalId, {
                status: ApprovalStatus.APPROVED,
                sessionId,
                data: { rememberChoice: true },
            });
            await execution;

            expect(allowedToolsProvider.allowTool).toHaveBeenCalledWith('write_file', sessionId);
            expect(approvalHandler.pending.size).toBe(0);
            expect(executeTool).toHaveBeenCalledTimes(2);
            expect(streamText).toHaveBeenCalledTimes(3);
        });

        it('uses remembered bash-style approval patterns on later model steps', async () => {
            const approvalHandler = createPendingApprovalHandler();
            const manualApprovalManager = new ApprovalManager(
                {
                    permissions: { mode: 'asks-you', timeout: 120000 },
                    elicitation: { enabled: false, timeout: 120000 },
                },
                logger,
                createInMemorySessionApprovalStore(logger)
            );
            manualApprovalManager.setHandler(approvalHandler);
            const executeTool = vi
                .fn()
                .mockResolvedValueOnce('git status result')
                .mockResolvedValueOnce('git diff result');
            const bashToolManager = new ToolManager(
                mcpManager,
                manualApprovalManager,
                {
                    isToolAllowed: vi.fn().mockResolvedValue(false),
                    allowTool: vi.fn(),
                    disallowTool: vi.fn(),
                },
                'asks-you',
                agentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'bash_exec',
                        description: 'Bash',
                        inputSchema: z.object({ command: z.string() }).strict(),
                        needsApproval: () => 'bash:git *',
                        execute: executeTool,
                    }),
                ],
                logger,
                createInMemorySessionToolPreferencesStore(logger),
                new InMemoryDextoStores().getStore('toolExecutions')
            );
            await bashToolManager.initialize();
            bashToolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            const bashExecutor = new TurnExecutor(
                createMockModel(),
                bashToolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, maxOutputTokens: 4096, temperature: 0.7 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-git-status',
                                    toolName: 'bash_exec',
                                    args: { command: 'git status' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-git-diff',
                                    toolName: 'bash_exec',
                                    args: { command: 'git diff' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Run git commands' }]);
            const execution = bashExecutor.execute({ mcpManager }, true);

            await vi.waitFor(() => expect(approvalHandler.pending.size).toBe(1));
            const firstApprovalId = Array.from(approvalHandler.pending.keys())[0]!;
            approvalHandler.resolveApproval(firstApprovalId, {
                status: ApprovalStatus.APPROVED,
                sessionId,
                data: { rememberChoice: true },
            });
            await execution;

            expect(approvalHandler.pending.size).toBe(0);
            expect(executeTool).toHaveBeenCalledTimes(2);
            expect(streamText).toHaveBeenCalledTimes(3);
        });

        it('should continue looping on tool-calls finish reason', async () => {
            let callCount = 0;
            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                if (callCount < 3) {
                    return createMockStream({
                        text: `Step ${callCount}`,
                        finishReason: 'tool-calls',
                        toolCalls: [
                            { toolCallId: `call-${callCount}`, toolName: 'test_tool', args: {} },
                        ],
                    }) as unknown as ReturnType<typeof streamText>;
                }
                return createMockStream({
                    text: 'Final response',
                    finishReason: 'stop',
                }) as unknown as ReturnType<typeof streamText>;
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Do something' }]);
            const result = await executor.execute({ mcpManager }, true);

            expect(result.finishReason).toBe('stop');
            expect(result.stepCount).toBe(2);
            expect(callCount).toBe(3);
        });

        it('should stop at maxSteps limit', async () => {
            vi.mocked(streamText).mockImplementation(
                () =>
                    createMockStream({
                        text: 'Tool step',
                        finishReason: 'tool-calls',
                        toolCalls: [{ toolCallId: 'call-1', toolName: 'test', args: {} }],
                    }) as unknown as ReturnType<typeof streamText>
            );

            const limitedExecutor = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 3, maxOutputTokens: 4096, temperature: 0.7 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Keep going' }]);
            const result = await limitedExecutor.execute({ mcpManager }, true);

            expect(result.finishReason).toBe('max-steps');
            expect(result.stepCount).toBe(3);
        });
    });

    describe('Tool-ended turns and beforeTurnEnd', () => {
        const replyTool = (execute = vi.fn().mockResolvedValue({ status: 'sent' })) =>
            defineTool({
                id: 'reply',
                description: 'Send the answer',
                inputSchema: z
                    .object({ status: z.enum(['done', 'working']), text: z.string() })
                    .strict(),
                endsTurn: (input) => input.status !== 'working',
                execute,
            });
        const replyStep = (toolCallId: string, status: 'done' | 'working') =>
            createMockStream({
                finishReason: 'tool-calls',
                toolCalls: [
                    { toolCallId, toolName: 'reply', args: { status, text: `${status} text` } },
                ],
            }) as unknown as ReturnType<typeof streamText>;
        const textStep = (text: string) =>
            createMockStream({ text, finishReason: 'stop' }) as unknown as ReturnType<
                typeof streamText
            >;
        const executorWith = (executionControl?: LLMExecutionControl) =>
            new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, ...(executionControl !== undefined && { executionControl }) },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

        it('ends the turn after a successful turn-ending tool call without another model step', async () => {
            toolManager.addTools([replyTool()]);
            vi.mocked(streamText).mockImplementationOnce(() => replyStep('call-reply', 'done'));
            const getHistory = vi.spyOn(contextManager, 'getHistory');
            const getToolResultsByCallId = vi.spyOn(conversationStore, 'getToolResultsByCallId');

            await contextManager.addUserMessage([{ type: 'text', text: 'Answer me' }]);
            const result = await executorWith().execute({ mcpManager }, true);

            expect(result.finishReason).toBe('tool-ended');
            expect(streamText).toHaveBeenCalledTimes(1);
            // The ending call is checked by its own result, not by reading the whole chat.
            expect(getToolResultsByCallId).toHaveBeenCalledWith({
                sessionId,
                toolCallIds: ['call-reply'],
            });
            expect(getHistory).not.toHaveBeenCalled();
            expect(await contextManager.getHistory()).toContainEqual(
                expect.objectContaining({ role: 'tool', toolCallId: 'call-reply', success: true })
            );
        });

        it('keeps working after a call whose input does not end the turn', async () => {
            toolManager.addTools([replyTool()]);
            vi.mocked(streamText)
                .mockImplementationOnce(() => replyStep('call-progress', 'working'))
                .mockImplementationOnce(() => replyStep('call-final', 'done'));

            await contextManager.addUserMessage([{ type: 'text', text: 'Long task' }]);
            const result = await executorWith().execute({ mcpManager }, true);

            expect(result.finishReason).toBe('tool-ended');
            expect(streamText).toHaveBeenCalledTimes(2);
        });

        it('keeps working when the turn-ending call failed', async () => {
            toolManager.addTools([
                replyTool(vi.fn().mockRejectedValue(new Error('not delivered'))),
            ]);
            vi.mocked(streamText)
                .mockImplementationOnce(() => replyStep('call-reply', 'done'))
                .mockImplementationOnce(() => textStep('Could not send the reply.'));

            await contextManager.addUserMessage([{ type: 'text', text: 'Answer me' }]);
            const result = await executorWith().execute({ mcpManager }, true);

            expect(result.finishReason).toBe('stop');
            expect(streamText).toHaveBeenCalledTimes(2);
        });

        it('keeps working when a user message is steered in during the ending step', async () => {
            toolManager.addTools([
                replyTool(
                    vi
                        .fn()
                        .mockImplementationOnce(async () => {
                            await steerQueue.enqueue({
                                content: [{ type: 'text', text: 'One more thing' }],
                            });
                            return { status: 'sent' };
                        })
                        .mockResolvedValue({ status: 'sent' })
                ),
            ]);
            vi.mocked(streamText)
                .mockImplementationOnce(() => replyStep('call-reply', 'done'))
                .mockImplementationOnce(() => replyStep('call-reply-2', 'done'));

            await contextManager.addUserMessage([{ type: 'text', text: 'Answer me' }]);
            const result = await executorWith().execute({ mcpManager }, true);

            expect(result.finishReason).toBe('tool-ended');
            expect(streamText).toHaveBeenCalledTimes(2);
            expect(await contextManager.getHistory()).toContainEqual(
                expect.objectContaining({
                    role: 'user',
                    content: [{ type: 'text', text: 'One more thing' }],
                })
            );
        });

        it('continues once with the host message when beforeTurnEnd asks to', async () => {
            toolManager.addTools([replyTool()]);
            vi.mocked(streamText)
                .mockImplementationOnce(() => textStep('The answer, as plain text'))
                .mockImplementationOnce(() => replyStep('call-reply', 'done'));
            const beforeTurnEnd = vi.fn(
                async (): Promise<BeforeTurnEndDecision> => ({
                    kind: 'continue',
                    content: [{ type: 'text', text: 'Send your answer with reply.' }],
                    metadata: { hostReminder: 'reply' },
                })
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Answer me' }]);
            const result = await executorWith({ beforeTurnEnd }).execute({ mcpManager }, true);

            expect(result.finishReason).toBe('tool-ended');
            expect(beforeTurnEnd).toHaveBeenCalledTimes(1);
            expect(beforeTurnEnd).toHaveBeenCalledWith(
                expect.objectContaining({ finishReason: 'stop', sessionId })
            );
            expect(await contextManager.getHistory()).toContainEqual(
                expect.objectContaining({
                    role: 'user',
                    content: [{ type: 'text', text: 'Send your answer with reply.' }],
                    metadata: { hostReminder: 'reply' },
                })
            );
        });

        it('requires the named tool when the host asks for it on a step', async () => {
            toolManager.addTools([replyTool()]);
            vi.mocked(streamText).mockImplementationOnce(() => replyStep('call-final', 'done'));
            await contextManager.addUserMessage([{ type: 'text', text: 'Answer me' }]);
            await executorWith({ requiresToolCall: async () => ({ toolName: 'reply' }) }).execute(
                { mcpManager },
                true
            );
            expect(vi.mocked(streamText).mock.calls[0]?.[0].toolChoice).toEqual({
                type: 'tool',
                toolName: 'reply',
            });
        });

        it('requires a named tool only after the host continues a text-only turn', async () => {
            let reminded = false;
            toolManager.addTools([replyTool()]);
            vi.mocked(streamText)
                .mockImplementationOnce(() => textStep('Private working answer.'))
                .mockImplementationOnce(() => replyStep('call-final', 'done'));
            await contextManager.addUserMessage([{ type: 'text', text: 'Answer me' }]);
            await executorWith({
                requiresToolCall: async () => (reminded ? { toolName: 'reply' } : false),
                beforeTurnEnd: async () => {
                    reminded = true;
                    return {
                        kind: 'continue',
                        content: [{ type: 'text', text: 'Send the answer.' }],
                    };
                },
            }).execute({ mcpManager }, true);
            expect(streamText).toHaveBeenCalledTimes(2);
            expect(vi.mocked(streamText).mock.calls[0]?.[0]).not.toHaveProperty('toolChoice');
            expect(vi.mocked(streamText).mock.calls[1]?.[0].toolChoice).toEqual({
                type: 'tool',
                toolName: 'reply',
            });
        });

        it('rejects a required tool that is not advertised before calling the model', async () => {
            toolManager.addTools([replyTool()]);
            await contextManager.addUserMessage([{ type: 'text', text: 'Answer me' }]);
            await expect(
                executorWith({ requiresToolCall: async () => ({ toolName: 'missing' }) }).execute(
                    { mcpManager },
                    true
                )
            ).rejects.toThrow('The host required a tool that is not advertised on this step.');
            expect(streamText).not.toHaveBeenCalled();
        });

        it('requires a tool call on every step when the host asks for one', async () => {
            toolManager.addTools([replyTool()]);
            vi.mocked(streamText)
                .mockImplementationOnce(() => replyStep('call-progress', 'working'))
                .mockImplementationOnce(() => replyStep('call-final', 'done'));
            const requiresToolCall = vi.fn(async () => true);

            await contextManager.addUserMessage([{ type: 'text', text: 'Long task' }]);
            await executorWith({ requiresToolCall }).execute({ mcpManager }, true);

            expect(streamText).toHaveBeenCalledTimes(2);
            for (const [options] of vi.mocked(streamText).mock.calls) {
                expect(options.toolChoice).toBe('required');
            }
            expect(requiresToolCall).toHaveBeenCalledTimes(2);
            expect(requiresToolCall).toHaveBeenCalledWith({ sessionId });
        });

        it('asks the host before each step, so input steered in after the answer can end in text', async () => {
            let answered = false;
            toolManager.addTools([
                replyTool(
                    vi.fn().mockImplementationOnce(async () => {
                        answered = true;
                        await steerQueue.enqueue({
                            content: [{ type: 'text', text: 'Subagent finished; nothing new' }],
                        });
                        return { status: 'sent' };
                    })
                ),
            ]);
            vi.mocked(streamText)
                .mockImplementationOnce(() => replyStep('call-reply', 'done'))
                .mockImplementationOnce(() => textStep('Nothing to add.'));

            await contextManager.addUserMessage([{ type: 'text', text: 'Answer me' }]);
            const result = await executorWith({
                requiresToolCall: async () => !answered,
            }).execute({ mcpManager }, true);

            expect(result.finishReason).toBe('stop');
            expect(streamText).toHaveBeenCalledTimes(2);
            expect(vi.mocked(streamText).mock.calls[0]?.[0].toolChoice).toBe('required');
            expect(vi.mocked(streamText).mock.calls[1]?.[0]).not.toHaveProperty('toolChoice');
        });

        it('leaves the tool choice to the model by default', async () => {
            toolManager.addTools([replyTool()]);
            vi.mocked(streamText).mockImplementationOnce(() => replyStep('call-reply', 'done'));

            await contextManager.addUserMessage([{ type: 'text', text: 'Answer me' }]);
            await executorWith().execute({ mcpManager }, true);

            expect(vi.mocked(streamText).mock.calls[0]?.[0]).not.toHaveProperty('toolChoice');
        });

        it('does not require a tool call when the step has no tools', async () => {
            vi.mocked(streamText).mockImplementationOnce(() => textStep('Done.'));

            await contextManager.addUserMessage([{ type: 'text', text: 'Hi' }]);
            await executorWith({ requiresToolCall: async () => true }).execute(
                { mcpManager },
                true
            );

            expect(vi.mocked(streamText).mock.calls[0]?.[0]).not.toHaveProperty('toolChoice');
        });

        it('does not require a tool call from Claude while it thinks', async () => {
            toolManager.addTools([replyTool()]);
            vi.mocked(streamText).mockImplementationOnce(() => replyStep('call-reply', 'done'));
            const executor = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                {
                    maxSteps: 10,
                    executionControl: { requiresToolCall: async () => ({ toolName: 'reply' }) },
                },
                { provider: 'anthropic', model: 'claude-sonnet-4-6' },
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Answer me' }]);
            await executor.execute({ mcpManager }, true);

            expect(vi.mocked(streamText).mock.calls[0]?.[0]).not.toHaveProperty('toolChoice');
        });

        it('ends normally when beforeTurnEnd lets the turn end', async () => {
            vi.mocked(streamText).mockImplementationOnce(() => textStep('Done.'));
            const beforeTurnEnd = vi.fn(
                async (): Promise<BeforeTurnEndDecision> => ({ kind: 'end' })
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hi' }]);
            const result = await executorWith({ beforeTurnEnd }).execute({ mcpManager }, true);

            expect(result.finishReason).toBe('stop');
            expect(streamText).toHaveBeenCalledTimes(1);
        });
    });

    describe('Message Queue Injection', () => {
        it('holds steer queued before the first model request until after the initial model step', async () => {
            const queued = await steerQueue.enqueue({
                content: [{ type: 'text', text: 'Then tell me about Messi' }],
            });
            await contextManager.addUserMessage([
                { type: 'text', text: 'Tell me a story about Neymar' },
            ]);
            vi.mocked(streamText)
                .mockImplementationOnce((options) => {
                    const requestJson = JSON.stringify(options.messages);
                    expect(requestJson).toContain('Tell me a story about Neymar');
                    expect(requestJson).not.toContain('Then tell me about Messi');
                    return createMockStream({
                        text: 'Neymar response',
                        finishReason: 'stop',
                    }) as unknown as ReturnType<typeof streamText>;
                })
                .mockImplementationOnce((options) => {
                    const requestJson = JSON.stringify(options.messages);
                    expect(requestJson).toContain('Tell me a story about Neymar');
                    expect(requestJson).toContain('Neymar response');
                    expect(requestJson).toContain('Then tell me about Messi');
                    return createMockStream({
                        text: 'Messi response',
                        finishReason: 'stop',
                    }) as unknown as ReturnType<typeof streamText>;
                });

            const driver = await executor.createDriver({ mcpManager }, { streaming: true });

            try {
                const firstStep = await driver.runNextModelStep();
                expect(firstStep.result.text).toBe('Neymar response');

                await expect(driver.decideNextStep()).resolves.toEqual({
                    kind: 'continue',
                    stepCount: 1,
                });

                const secondStep = await driver.runNextModelStep();
                expect(secondStep.result.text).toBe('Messi response');

                await expect(driver.decideNextStep()).resolves.toEqual({
                    finishReason: 'stop',
                    kind: 'stop',
                    stepCount: 1,
                });
                expect(streamText).toHaveBeenCalledTimes(2);

                const history = await contextManager.getHistory();
                const userMessages = history.filter((message) => message.role === 'user');
                expect(userMessages).toHaveLength(2);
                expect(userMessages[1]).toEqual(
                    expect.objectContaining({
                        metadata: expect.objectContaining({
                            coalesced: false,
                            messageCount: 1,
                            originalMessageIds: [queued.id],
                        }),
                    })
                );
            } finally {
                driver.dispose();
            }
        });

        it('should inject queued messages into context', async () => {
            await steerQueue.enqueue({
                content: [{ type: 'text', text: 'User guidance: focus on performance' }],
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial request' }]);
            await executor.execute({ mcpManager }, true);

            const history = await contextManager.getHistory();
            const userMessages = history.filter((m) => m.role === 'user');
            expect(userMessages.length).toBe(2);

            const injectedMsg = userMessages.find((m) => {
                const content = Array.isArray(m.content) ? m.content : [];
                return content.some((p) => p.type === 'text' && p.text.includes('User guidance'));
            });
            expect(injectedMsg).toBeDefined();
        });

        it('keeps the own metadata of a queued message dequeued alone', async () => {
            const queued = await steerQueue.enqueue({
                content: [{ type: 'text', text: 'Heron finished: three venues fit.' }],
                metadata: { eventSource: { kind: 'subagent', workItemId: 'item-1' } },
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial request' }]);
            await executor.execute({ mcpManager }, true);

            const userMessages = (await contextManager.getHistory()).filter(
                (message) => message.role === 'user'
            );
            expect(userMessages).toHaveLength(2);
            expect(userMessages[1]?.metadata).toEqual({
                coalesced: false,
                eventSource: { kind: 'subagent', workItemId: 'item-1' },
                messageCount: 1,
                originalMessageIds: [queued.id],
            });
        });

        it('injects a batch as one message without any single message metadata', async () => {
            await steerQueue.enqueue({
                content: [{ type: 'text', text: 'User guidance: be brief' }],
            });
            await steerQueue.enqueue({
                content: [{ type: 'text', text: 'Heron finished: three venues fit.' }],
                metadata: { eventSource: { kind: 'subagent', workItemId: 'item-1' } },
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial request' }]);
            await executor.execute({ mcpManager }, true);

            const userMessages = (await contextManager.getHistory()).filter(
                (message) => message.role === 'user'
            );
            expect(userMessages).toHaveLength(2);
            expect(userMessages[1]?.metadata).toEqual(
                expect.objectContaining({ coalesced: true, messageCount: 2 })
            );
            expect(userMessages[1]?.metadata).not.toHaveProperty('eventSource');
        });

        it('should continue processing when queue has messages on termination', async () => {
            let callCount = 0;
            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                if (callCount === 1) {
                    const queuedFollowUp = followUpQueue.enqueue({
                        content: [{ type: 'text', text: 'Follow-up question' }],
                    });
                    const firstStream = createMockStream({
                        text: 'First response',
                        finishReason: 'stop',
                    });
                    return {
                        fullStream: (async function* () {
                            await queuedFollowUp;
                            for await (const event of firstStream.fullStream) {
                                yield event;
                            }
                        })(),
                    } as unknown as ReturnType<typeof streamText>;
                }
                return createMockStream({
                    text: 'Second response',
                    finishReason: 'stop',
                }) as unknown as ReturnType<typeof streamText>;
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial' }]);
            const result = await executor.execute({ mcpManager }, true);

            expect(callCount).toBe(2);
            expect(result.text).toBe('Second response');
        });

        it('should process steer messages submitted before a stop finish as end-of-turn input', async () => {
            let callCount = 0;
            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                if (callCount === 1) {
                    const queuedSteer = steerQueue.enqueue({
                        content: [{ type: 'text', text: 'Actually, summarize it instead' }],
                    });
                    const firstStream = createMockStream({
                        text: 'Initial response',
                        finishReason: 'stop',
                    });
                    return {
                        fullStream: (async function* () {
                            await queuedSteer;
                            for await (const event of firstStream.fullStream) {
                                yield event;
                            }
                        })(),
                    } as unknown as ReturnType<typeof streamText>;
                }
                return createMockStream({
                    text: 'Second response',
                    finishReason: 'stop',
                }) as unknown as ReturnType<typeof streamText>;
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial' }]);
            const result = await executor.execute({ mcpManager }, true);

            expect(callCount).toBe(2);
            expect(result.text).toBe('Second response');
            await expect(steerQueue.dequeueAll()).resolves.toBeNull();
        });

        it('should process steer messages appended to the backing store while the model is in flight', async () => {
            const steerQueueStore = createInMemoryMessageQueueStore();
            steerQueue = new MessageQueueService(
                sessionEventBus,
                logger,
                sessionId,
                steerQueueStore
            );
            executor = createExecutorWithContext(contextManager);
            let callCount = 0;

            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                if (callCount === 1) {
                    const firstStream = createMockStream({
                        text: 'Initial response',
                        finishReason: 'stop',
                    });
                    return {
                        fullStream: (async function* () {
                            await steerQueueStore.append({
                                sessionId,
                                message: {
                                    content: [
                                        {
                                            type: 'text',
                                            text: 'Persisted route steer',
                                        },
                                    ],
                                    id: 'route-steer-1',
                                    queuedAt: Date.now(),
                                },
                            });
                            for await (const event of firstStream.fullStream) {
                                yield event;
                            }
                        })(),
                    } as unknown as ReturnType<typeof streamText>;
                }
                return createMockStream({
                    text: 'Second response',
                    finishReason: 'stop',
                }) as unknown as ReturnType<typeof streamText>;
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial' }]);
            const result = await executor.execute({ mcpManager }, true);

            expect(callCount).toBe(2);
            expect(result.text).toBe('Second response');
            const history = await contextManager.getHistory();
            expect(history).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        content: expect.arrayContaining([
                            expect.objectContaining({ text: 'Persisted route steer' }),
                        ]),
                        role: 'user',
                    }),
                ])
            );
            await expect(steerQueueStore.list({ sessionId })).resolves.toEqual([]);
        });

        it('should process structured steer content before structured follow-up content', async () => {
            let callCount = 0;
            const steerImageBytes = new Uint8Array([1, 2, 3]);
            const steerImageUrl = new URL('https://example.com/screenshot.png');
            const followUpFileBytes = Buffer.from([4, 5, 6]);
            const followUpFileUrl = new URL('https://example.com/result.log');
            const steerContent = [
                { type: 'text' as const, text: 'Use the attached screenshot' },
                { type: 'image' as const, image: steerImageBytes, mimeType: 'image/png' },
                { type: 'image' as const, image: steerImageUrl, mimeType: 'image/png' },
            ];
            const followUpContent = [
                { type: 'text' as const, text: 'Then inspect this result panel' },
                {
                    type: 'file' as const,
                    data: followUpFileBytes,
                    mimeType: 'text/plain',
                    filename: 'result.log',
                },
                {
                    type: 'file' as const,
                    data: followUpFileUrl,
                    mimeType: 'text/plain',
                    filename: 'remote-result.log',
                },
                {
                    type: 'ui-resource' as const,
                    uri: 'ui://result-panel',
                    mimeType: 'text/html',
                    content: '<section>Result</section>',
                    metadata: { title: 'Result panel' },
                },
            ];

            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                if (callCount === 1) {
                    const queuedSteer = steerQueue.enqueue({ content: steerContent });
                    const queuedFollowUp = followUpQueue.enqueue({ content: followUpContent });
                    const firstStream = createMockStream({
                        text: 'Initial response',
                        finishReason: 'stop',
                    });
                    return {
                        fullStream: (async function* () {
                            await queuedSteer;
                            await queuedFollowUp;
                            steerImageBytes[0] = 9;
                            steerImageUrl.pathname = '/mutated.png';
                            followUpFileBytes[0] = 9;
                            followUpFileUrl.pathname = '/mutated.log';
                            const uiResourcePart = followUpContent[3];
                            if (uiResourcePart?.type !== 'ui-resource' || !uiResourcePart.metadata)
                                throw new Error('Expected UI resource metadata');
                            uiResourcePart.metadata.title = 'Mutated panel';
                            for await (const event of firstStream.fullStream) {
                                yield event;
                            }
                        })(),
                    } as unknown as ReturnType<typeof streamText>;
                }
                return createMockStream({
                    text: `Response ${callCount}`,
                    finishReason: 'stop',
                }) as unknown as ReturnType<typeof streamText>;
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial' }]);
            const result = await executor.execute({ mcpManager }, true);

            expect(callCount).toBe(3);
            expect(result.text).toBe('Response 3');
            const secondCall = vi.mocked(streamText).mock.calls[1]?.[0];
            const thirdCall = vi.mocked(streamText).mock.calls[2]?.[0];
            expect(secondCall?.messages).toBeDefined();
            expect(thirdCall?.messages).toBeDefined();
            const secondCallUserMessages = (secondCall?.messages as ModelMessage[]).filter(
                (message) => message.role === 'user'
            );
            const thirdCallUserMessages = (thirdCall?.messages as ModelMessage[]).filter(
                (message) => message.role === 'user'
            );
            const secondCallLatestUserContent = secondCallUserMessages.at(-1)?.content;
            const thirdCallLatestUserContent = thirdCallUserMessages.at(-1)?.content;
            if (!Array.isArray(secondCallLatestUserContent))
                throw new Error('Expected second call user content parts');
            if (!Array.isArray(thirdCallLatestUserContent))
                throw new Error('Expected third call user content parts');
            expect(secondCallLatestUserContent).toEqual([
                { type: 'text', text: 'Use the attached screenshot' },
                {
                    type: 'text',
                    text: 'ERROR: Cannot read image (this model does not support image input). Inform the user.',
                },
                {
                    type: 'text',
                    text: 'ERROR: Cannot read image (this model does not support image input). Inform the user.',
                },
            ]);
            expect(thirdCallLatestUserContent).toEqual([
                { type: 'text', text: 'Then inspect this result panel' },
                {
                    type: 'text',
                    text: expect.stringContaining('result.log'),
                },
                {
                    type: 'text',
                    text: expect.stringContaining('remote-result.log'),
                },
            ]);

            const history = await contextManager.getHistory();
            const userMessages = history.filter((message) => message.role === 'user');
            expect(userMessages.map((message) => message.content)).toEqual([
                [{ type: 'text', text: 'Initial' }],
                [
                    { type: 'text', text: 'Use the attached screenshot' },
                    { type: 'image', image: new Uint8Array([1, 2, 3]), mimeType: 'image/png' },
                    {
                        type: 'image',
                        image: new URL('https://example.com/screenshot.png'),
                        mimeType: 'image/png',
                    },
                ],
                [
                    { type: 'text', text: 'Then inspect this result panel' },
                    {
                        type: 'file',
                        data: Buffer.from([4, 5, 6]),
                        mimeType: 'text/plain',
                        filename: 'result.log',
                    },
                    {
                        type: 'file',
                        data: new URL('https://example.com/result.log'),
                        mimeType: 'text/plain',
                        filename: 'remote-result.log',
                    },
                    {
                        type: 'ui-resource',
                        uri: 'ui://result-panel',
                        mimeType: 'text/html',
                        content: '<section>Result</section>',
                        metadata: { title: 'Result panel' },
                    },
                ],
            ]);
            const queuedSteerUrlPart = userMessages[1]?.content[2];
            if (queuedSteerUrlPart?.type !== 'image')
                throw new Error('Expected queued steer URL image');
            expect(queuedSteerUrlPart.image).toBeInstanceOf(URL);
            const queuedFollowUpUrlPart = userMessages[2]?.content[2];
            if (queuedFollowUpUrlPart?.type !== 'file')
                throw new Error('Expected queued follow-up URL file');
            expect(queuedFollowUpUrlPart.data).toBeInstanceOf(URL);
            await expect(steerQueue.dequeueAll()).resolves.toBeNull();
            await expect(followUpQueue.dequeueAll()).resolves.toBeNull();
        });

        it('applies steer queued during sibling tools only after all sibling tool results', async () => {
            toolManager.addTools([
                defineTool({
                    id: 'first_tool',
                    description: 'First tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: vi.fn().mockImplementation(async () => {
                        await steerQueue.enqueue({
                            content: [{ type: 'text', text: 'Steer after tools finish' }],
                        });
                        return 'first result';
                    }),
                }),
                defineTool({
                    id: 'second_tool',
                    description: 'Second tool',
                    inputSchema: z.object({ value: z.string() }).strict(),
                    execute: vi.fn().mockResolvedValue('second result'),
                }),
            ]);

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-first',
                                    toolName: 'first_tool',
                                    args: { value: 'one' },
                                },
                                {
                                    toolCallId: 'call-second',
                                    toolName: 'second_tool',
                                    args: { value: 'two' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Use both tools' }]);
            await executor.execute({ mcpManager }, true);

            expect(streamText).toHaveBeenCalledTimes(2);
            const history = await contextManager.getHistory();
            const ordered = history.map((message) => {
                if (message.role === 'user') {
                    const text = Array.isArray(message.content)
                        ? message.content
                              .filter((part) => part.type === 'text')
                              .map((part) => part.text)
                              .join(' ')
                        : '';
                    return `user:${text}`;
                }
                if (message.role === 'tool') return `tool:${message.toolCallId}`;
                return message.role;
            });

            expect(ordered).toEqual(
                expect.arrayContaining([
                    'user:Use both tools',
                    'tool:call-first',
                    'tool:call-second',
                    'user:Steer after tools finish',
                ])
            );
            expect(ordered.indexOf('tool:call-first')).toBeLessThan(
                ordered.indexOf('user:Steer after tools finish')
            );
            expect(ordered.indexOf('tool:call-second')).toBeLessThan(
                ordered.indexOf('user:Steer after tools finish')
            );
            const secondCall = vi.mocked(streamText).mock.calls[1]?.[0];
            const secondCallText = JSON.stringify(secondCall?.messages);
            expect(secondCallText).toContain('first result');
            expect(secondCallText).toContain('second result');
            expect(secondCallText).toContain('Steer after tools finish');
        });

        it('keeps steering queued until the code_execute outer tool completes', async () => {
            const executionStarted = createDeferred<void>();
            const finishExecution = createDeferred<void>();
            toolManager.addTools([
                defineTool({
                    id: 'code_execute',
                    description: 'Executes a composed Code Mode program',
                    inputSchema: z.object({ code: z.string() }).strict(),
                    execute: vi.fn().mockImplementation(async () => {
                        executionStarted.resolve();
                        await finishExecution.promise;
                        return { status: 'completed' };
                    }),
                }),
            ]);

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'code-call-1',
                                    toolName: 'code_execute',
                                    args: { code: 'async () => tools.read_data({})' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Code Mode finished',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Run composed work' }]);
            const execution = executor.execute({ mcpManager }, true);

            await waitForDeferredBoundary(
                executionStarted.promise,
                execution,
                'Code execution completed before entering the outer tool boundary'
            );
            try {
                await steerQueue.enqueue({
                    content: [{ type: 'text', text: 'Steer during code execution' }],
                });
                expect(streamText).toHaveBeenCalledTimes(1);
                expect(JSON.stringify(await contextManager.getHistory())).not.toContain(
                    'Steer during code execution'
                );
            } finally {
                finishExecution.resolve();
                await execution;
            }

            expect(streamText).toHaveBeenCalledTimes(2);
            const history = await contextManager.getHistory();
            const toolResultIndex = history.findIndex(
                (message) => message.role === 'tool' && message.toolCallId === 'code-call-1'
            );
            const steerIndex = history.findIndex(
                (message) =>
                    message.role === 'user' &&
                    JSON.stringify(message.content).includes('Steer during code execution')
            );
            expect(toolResultIndex).toBeGreaterThan(-1);
            expect(steerIndex).toBeGreaterThan(toolResultIndex);
            const secondCallText = JSON.stringify(
                vi.mocked(streamText).mock.calls[1]?.[0].messages
            );
            expect(secondCallText).toContain('completed');
            expect(secondCallText).toContain('Steer during code execution');
        });

        it('cancels code_execute immediately while the outer tool boundary is active', async () => {
            const controller = new AbortController();
            const executionStarted = createDeferred<void>();
            const codeExecutionCancelled = createDeferred<void>();
            toolManager.addTools([
                defineTool({
                    id: 'code_execute',
                    description: 'Executes a composed Code Mode program',
                    inputSchema: z.object({ code: z.string() }).strict(),
                    execute: vi.fn().mockImplementation(async (_input, context) => {
                        executionStarted.resolve();
                        await new Promise<never>((_resolve, reject) => {
                            const cancel = () => {
                                codeExecutionCancelled.resolve();
                                reject(new Error('Code execution was cancelled.'));
                            };
                            context.abortSignal?.addEventListener('abort', cancel, { once: true });
                            if (context.abortSignal?.aborted === true) {
                                cancel();
                            }
                        });
                    }),
                }),
            ]);
            const executorWithSignal = createExecutorWithContext(contextManager, controller.signal);
            vi.mocked(streamText).mockImplementationOnce(
                () =>
                    createMockStream({
                        finishReason: 'tool-calls',
                        toolCalls: [
                            {
                                toolCallId: 'code-call-cancel',
                                toolName: 'code_execute',
                                args: { code: 'async () => tools.slow_read({})' },
                            },
                        ],
                    }) as unknown as ReturnType<typeof streamText>
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Run slow code' }]);
            const execution = executorWithSignal.execute({ mcpManager }, true);
            await waitForDeferredBoundary(
                executionStarted.promise,
                execution,
                'Code execution completed before cancellation could be observed'
            );

            controller.abort('user_cancelled');

            await expect(codeExecutionCancelled.promise).resolves.toBeUndefined();
            await expect(execution).resolves.toMatchObject({ finishReason: 'cancelled' });
            expect(streamText).toHaveBeenCalledTimes(1);
        });

        it('keeps follow-up queued during sibling tools out of the immediate tool-result continuation', async () => {
            toolManager.addTools([
                defineTool({
                    id: 'queue_follow_up',
                    description: 'Queue follow-up',
                    inputSchema: z.object({}).strict(),
                    execute: vi.fn().mockImplementation(async () => {
                        await followUpQueue.enqueue({
                            content: [
                                { type: 'text', text: 'Run as follow-up after tool response' },
                            ],
                        });
                        return 'tool result';
                    }),
                }),
            ]);

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-follow-up',
                                    toolName: 'queue_follow_up',
                                    args: {},
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Tool response complete',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Follow-up complete',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([
                { type: 'text', text: 'Use tool then follow up' },
            ]);
            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('Follow-up complete');
            expect(streamText).toHaveBeenCalledTimes(3);
            const secondCallText = JSON.stringify(
                vi.mocked(streamText).mock.calls[1]?.[0].messages
            );
            const thirdCallText = JSON.stringify(vi.mocked(streamText).mock.calls[2]?.[0].messages);
            expect(secondCallText).toContain('tool result');
            expect(secondCallText).not.toContain('Run as follow-up after tool response');
            expect(thirdCallText).toContain('Run as follow-up after tool response');
            await expect(followUpQueue.dequeueAll()).resolves.toBeNull();
        });

        it('should not process late steer messages after cancellation', async () => {
            const abortController = new AbortController();
            let callCount = 0;
            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                if (callCount === 1) {
                    const queuedSteer = steerQueue.enqueue({
                        content: [{ type: 'text', text: 'Do this next' }],
                    });
                    const firstStream = createMockStream({
                        text: 'Partial response',
                        finishReason: 'cancelled',
                    });
                    return {
                        fullStream: (async function* () {
                            abortController.abort();
                            await queuedSteer;
                            for await (const event of firstStream.fullStream) {
                                yield event;
                            }
                        })(),
                    } as unknown as ReturnType<typeof streamText>;
                }
                return createMockStream({
                    text: 'Should not run',
                    finishReason: 'stop',
                }) as unknown as ReturnType<typeof streamText>;
            });

            const executorWithSignal = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue,
                undefined,
                abortController.signal
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial' }]);
            const result = await executorWithSignal.execute({ mcpManager }, true);

            expect(callCount).toBe(1);
            expect(result.finishReason).toBe('cancelled');
        });

        it('should not process follow-up messages after cancellation', async () => {
            const abortController = new AbortController();
            let callCount = 0;
            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                if (callCount === 1) {
                    const queuedFollowUp = followUpQueue.enqueue({
                        content: [{ type: 'text', text: 'Run after cancel' }],
                    });
                    const firstStream = createMockStream({
                        text: 'Partial response',
                        finishReason: 'cancelled',
                    });
                    return {
                        fullStream: (async function* () {
                            abortController.abort();
                            await queuedFollowUp;
                            for await (const event of firstStream.fullStream) {
                                yield event;
                            }
                        })(),
                    } as unknown as ReturnType<typeof streamText>;
                }
                return createMockStream({
                    text: 'Should not run',
                    finishReason: 'stop',
                }) as unknown as ReturnType<typeof streamText>;
            });

            const executorWithSignal = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue,
                undefined,
                abortController.signal
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial' }]);
            const result = await executorWithSignal.execute({ mcpManager }, true);

            expect(callCount).toBe(1);
            expect(result.finishReason).toBe('cancelled');
        });

        it('should apply maxSteps to end-of-turn steer messages', async () => {
            let callCount = 0;
            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                const queuedSteer = steerQueue.enqueue({
                    content: [{ type: 'text', text: `Steer ${callCount}` }],
                });
                const stream = createMockStream({
                    text: `Response ${callCount}`,
                    finishReason: 'stop',
                });
                return {
                    fullStream: (async function* () {
                        await queuedSteer;
                        for await (const event of stream.fullStream) {
                            yield event;
                        }
                    })(),
                } as unknown as ReturnType<typeof streamText>;
            });

            const limitedExecutor = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 1 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial' }]);
            const result = await limitedExecutor.execute({ mcpManager }, true);

            expect(callCount).toBe(1);
            expect(result.finishReason).toBe('max-steps');
        });

        it('should apply maxSteps to follow-up messages', async () => {
            let callCount = 0;
            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                const queuedFollowUp = followUpQueue.enqueue({
                    content: [{ type: 'text', text: `Follow-up ${callCount}` }],
                });
                const stream = createMockStream({
                    text: `Response ${callCount}`,
                    finishReason: 'stop',
                });
                return {
                    fullStream: (async function* () {
                        await queuedFollowUp;
                        for await (const event of stream.fullStream) {
                            yield event;
                        }
                    })(),
                } as unknown as ReturnType<typeof streamText>;
            });

            const limitedExecutor = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 1 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial' }]);
            const result = await limitedExecutor.execute({ mcpManager }, true);

            expect(callCount).toBe(1);
            expect(result.finishReason).toBe('max-steps');
        });

        it('leaves follow-up messages queued when hosted runtimes own follow-up promotion', async () => {
            let callCount = 0;
            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                const queuedFollowUp = followUpQueue.enqueue({
                    content: [{ type: 'text', text: 'Run as the next hosted turn' }],
                });
                const stream = createMockStream({
                    text: `Response ${callCount}`,
                    finishReason: 'stop',
                });
                return {
                    fullStream: (async function* () {
                        await queuedFollowUp;
                        for await (const event of stream.fullStream) {
                            yield event;
                        }
                    })(),
                } as unknown as ReturnType<typeof streamText>;
            });

            const hostedExecutor = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                {
                    maxSteps: 10,
                    executionControl: { followUpQueueMode: 'host-run' },
                },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Initial' }]);
            const result = await hostedExecutor.execute({ mcpManager }, true);

            expect(callCount).toBe(1);
            expect(result.finishReason).toBe('stop');
            expect(followUpQueue.getAll()).toEqual([
                expect.objectContaining({
                    content: [{ type: 'text', text: 'Run as the next hosted turn' }],
                }),
            ]);
        });
    });

    describe('Tool Support Validation', () => {
        it('should skip validation for providers without baseURL', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            expect(generateText).not.toHaveBeenCalled();
        });

        it('should validate and cache tool support for custom baseURL', async () => {
            vi.mocked(generateText).mockResolvedValue(
                {} as Awaited<ReturnType<typeof generateText>>
            );

            const executor1 = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, baseURL: 'https://custom.api.com' },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor1.execute({ mcpManager }, true);

            expect(generateText).toHaveBeenCalledTimes(1);

            // Second executor with same baseURL should use cache
            const newMessageQueue = new MessageQueueService(
                sessionEventBus,
                logger,
                'session-2',
                createInMemoryMessageQueueStore()
            );
            const executor2 = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                'session-2',
                { maxSteps: 10, baseURL: 'https://custom.api.com' },
                llmContext,
                logger,
                newMessageQueue,
                followUpQueue
            );

            await executor2.execute({ mcpManager }, true);
            expect(generateText).toHaveBeenCalledTimes(1);
        });

        it('should skip validation for dexto-nova managed gateway even with baseURL', async () => {
            const exporter = new InMemorySpanExporter();
            const provider = new BasicTracerProvider({
                spanProcessors: [new SimpleSpanProcessor(exporter)],
            });
            trace.setGlobalTracerProvider(provider);
            Reflect.set(globalThis, '__TELEMETRY__', { isInitialized: () => true });

            try {
                const gatewayExecutor = new TurnExecutor(
                    createMockModel(),
                    toolManager,
                    contextManager,
                    sessionEventBus,
                    resourceManager,
                    sessionId,
                    { maxSteps: 10, baseURL: 'https://api.dexto.ai/v1' },
                    { provider: 'dexto-nova', model: 'openai/gpt-5.4-mini' },
                    logger,
                    steerQueue,
                    followUpQueue
                );

                await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
                await gatewayExecutor.execute({ mcpManager }, true);

                const validationSpan = exporter
                    .getFinishedSpans()
                    .find((span) => span.name === 'llm.tool_support_validation');

                expect(generateText).not.toHaveBeenCalled();
                expect(streamText).toHaveBeenCalledWith(
                    expect.objectContaining({
                        tools: expect.any(Object),
                    })
                );
                expect(validationSpan?.attributes).toEqual(
                    expect.objectContaining({
                        'llm.base_url_present': true,
                        'llm.provider': 'dexto-nova',
                        'llm.tool_support.cache_hit': false,
                        'llm.tool_support.validation_mode': 'managed_gateway_assumed',
                        'llm.tools_supported': true,
                    })
                );
            } finally {
                Reflect.deleteProperty(globalThis, '__TELEMETRY__');
                await provider.shutdown();
                trace.disable();
            }
        });

        it('records whether tool support validation probed or used the cache', async () => {
            const exporter = new InMemorySpanExporter();
            const provider = new BasicTracerProvider({
                spanProcessors: [new SimpleSpanProcessor(exporter)],
            });
            trace.setGlobalTracerProvider(provider);
            Reflect.set(globalThis, '__TELEMETRY__', { isInitialized: () => true });

            try {
                vi.mocked(generateText).mockResolvedValue(
                    {} as Awaited<ReturnType<typeof generateText>>
                );

                const baseURL = 'https://tool-support-diagnostics.example.test';
                const executor1 = new TurnExecutor(
                    createMockModel(),
                    toolManager,
                    contextManager,
                    sessionEventBus,
                    resourceManager,
                    sessionId,
                    { maxSteps: 10, baseURL },
                    llmContext,
                    logger,
                    steerQueue,
                    followUpQueue
                );

                await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
                await executor1.execute({ mcpManager }, true);

                const newMessageQueue = new MessageQueueService(
                    sessionEventBus,
                    logger,
                    'session-tool-cache',
                    createInMemoryMessageQueueStore()
                );
                const executor2 = new TurnExecutor(
                    createMockModel(),
                    toolManager,
                    contextManager,
                    sessionEventBus,
                    resourceManager,
                    'session-tool-cache',
                    { maxSteps: 10, baseURL },
                    llmContext,
                    logger,
                    newMessageQueue,
                    followUpQueue
                );

                await executor2.execute({ mcpManager }, true);

                const validationSpans = exporter
                    .getFinishedSpans()
                    .filter((span) => span.name === 'llm.tool_support_validation');

                expect(generateText).toHaveBeenCalledTimes(1);
                expect(validationSpans).toHaveLength(2);
                expect(validationSpans[0]?.attributes).toEqual(
                    expect.objectContaining({
                        'llm.base_url_present': true,
                        'llm.model': 'gpt-4',
                        'llm.provider': 'openai',
                        'llm.tool_support.cache_hit': false,
                        'llm.tool_support.probe_outcome': 'supported',
                        'llm.tool_support.probe_timeout_ms': 5000,
                        'llm.tool_support.validation_mode': 'probe',
                        'llm.tools_supported': true,
                    })
                );
                expect(validationSpans[1]?.attributes).toEqual(
                    expect.objectContaining({
                        'llm.tool_support.cache_hit': true,
                        'llm.tool_support.validation_mode': 'cache',
                        'llm.tools_supported': true,
                    })
                );
            } finally {
                Reflect.deleteProperty(globalThis, '__TELEMETRY__');
                await provider.shutdown();
            }
        });

        it('should use empty tools when model does not support them', async () => {
            vi.mocked(generateText).mockRejectedValue(new Error('Model does not support tools'));

            const executorWithBaseURL = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, baseURL: 'https://no-tools.api.com' },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executorWithBaseURL.execute({ mcpManager }, true);

            expect(streamText).toHaveBeenCalledWith(
                expect.objectContaining({
                    tools: {},
                })
            );
        });

        it('should validate tool support for local providers even without custom baseURL', async () => {
            vi.mocked(generateText).mockRejectedValue(new Error('Model does not support tools'));

            const ollamaLlmContext = {
                provider: 'ollama' as const,
                model: 'gemma3n:e2b',
            };

            const ollamaExecutor = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10 }, // No baseURL
                ollamaLlmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await ollamaExecutor.execute({ mcpManager }, true);

            // Should call generateText for validation even without baseURL
            expect(generateText).toHaveBeenCalledTimes(1);

            // Should use empty tools in actual execution
            expect(streamText).toHaveBeenCalledWith(
                expect.objectContaining({
                    tools: {},
                })
            );
        });

        it('should emit llm:unsupported-input warning when model does not support tools', async () => {
            vi.mocked(generateText).mockRejectedValue(new Error('Model does not support tools'));

            const warningHandler = vi.fn();
            sessionEventBus.on('llm:unsupported-input', warningHandler);

            const executorWithBaseURL = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, baseURL: 'https://no-tools.api.com' },
                llmContext,
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executorWithBaseURL.execute({ mcpManager }, true);

            expect(warningHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    errors: expect.arrayContaining([
                        expect.stringContaining('does not support tool calling'),
                        expect.stringContaining('You can still chat'),
                    ]),
                    provider: llmContext.provider,
                    model: llmContext.model,
                    details: expect.objectContaining({
                        feature: 'tool-calling',
                        supported: false,
                    }),
                })
            );
        });

        it('should treat Codex app-server as tool-capable without probing', async () => {
            const warningHandler = vi.fn();
            sessionEventBus.on('llm:unsupported-input', warningHandler);

            const codexExecutor = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, baseURL: 'codex://chatgpt' },
                { provider: 'openai-compatible', model: 'gpt-5.4' },
                logger,
                steerQueue,
                followUpQueue
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await codexExecutor.execute({ mcpManager }, true);

            expect(generateText).not.toHaveBeenCalled();
            expect(streamText).toHaveBeenCalled();
            expect(warningHandler).not.toHaveBeenCalled();
        });
    });

    describe('Error Handling', () => {
        const apiCallError = (input: {
            message: string;
            statusCode: number;
            isRetryable: boolean;
        }) =>
            new APICallError({
                message: input.message,
                statusCode: input.statusCode,
                responseHeaders: {},
                responseBody: input.message,
                url: 'https://api.openai.com/v1/responses',
                requestBodyValues: {},
                isRetryable: input.isRetryable,
            });

        it('records a failed model turn without rejecting the failure handler', async () => {
            const providerError = apiCallError({
                message: 'Your model connection could not complete the request.',
                statusCode: 502,
                isRetryable: false,
            });
            vi.mocked(streamText).mockImplementation(() => {
                throw providerError;
            });
            const completeHandler = vi.fn();
            sessionEventBus.on('run:complete', completeHandler);
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const driver = await executor.createDriver({ mcpManager }, { streaming: true });

            try {
                const failure = await driver.runNextModelStep().then(
                    () => undefined,
                    (error: unknown) => error
                );
                expect(failure).toBe(providerError);
                await expect(driver.fail(failure)).resolves.toMatchObject({
                    code: 'llm_generation_failed',
                });
                expect(completeHandler).toHaveBeenCalledTimes(1);
                expect(completeHandler).toHaveBeenCalledWith(
                    expect.objectContaining({ finishReason: 'error' })
                );
            } finally {
                driver.dispose();
            }
        });

        it('retries a retryable model request failure before terminal run failure', async () => {
            const retryableError = apiCallError({
                message: 'Provider unavailable',
                statusCode: 503,
                isRetryable: true,
            });

            vi.mocked(streamText)
                .mockImplementationOnce(() => {
                    throw retryableError;
                })
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Recovered',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            const retryingHandler = vi.fn();
            const errorHandler = vi.fn();
            const completeHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);
            sessionEventBus.on('llm:error', errorHandler);
            sessionEventBus.on('run:complete', completeHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('Recovered');
            expect(streamText).toHaveBeenCalledTimes(2);
            expect(retryingHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    attempt: 1,
                    maxRetries: 2,
                    provider: 'openai',
                    model: 'gpt-4',
                })
            );
            expect(errorHandler).not.toHaveBeenCalled();
            expect(completeHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    finishReason: 'stop',
                })
            );
            await expect(contextManager.getHistory()).resolves.toEqual([
                expect.objectContaining({
                    role: 'user',
                    content: [{ type: 'text', text: 'Hello' }],
                }),
                expect.objectContaining({
                    role: 'assistant',
                    content: [{ type: 'text', text: 'Recovered' }],
                }),
            ]);
        });

        it('fails after retryable model request failures exhaust retry budget', async () => {
            const retryableError = apiCallError({
                message: 'Provider unavailable',
                statusCode: 503,
                isRetryable: true,
            });

            vi.mocked(streamText).mockImplementation(() => {
                throw retryableError;
            });

            const retryingHandler = vi.fn();
            const errorHandler = vi.fn();
            const completeHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);
            sessionEventBus.on('llm:error', errorHandler);
            sessionEventBus.on('run:complete', completeHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            const failure = await executor.execute({ mcpManager }, true).then(
                () => undefined,
                (error: unknown) => error
            );
            expect(failure).toMatchObject({ code: 'llm_generation_failed' });
            expect(completeHandler).toHaveBeenCalledWith(
                expect.objectContaining({ error: failure })
            );
            expect(completeHandler.mock.calls[0]?.[0].error).toBe(failure);

            expect(streamText).toHaveBeenCalledTimes(3);
            expect(retryingHandler).toHaveBeenCalledTimes(2);
            expect(errorHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    context: 'TurnExecutor',
                    recoverable: false,
                })
            );
            expect(completeHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    finishReason: 'error',
                })
            );
        });

        it('keeps a chat working after the provider rejects an image in its history', async () => {
            const createImageModelExecutor = () =>
                new TurnExecutor(
                    createMockModel(),
                    toolManager,
                    contextManager,
                    sessionEventBus,
                    resourceManager,
                    sessionId,
                    { maxSteps: 10 },
                    { provider: 'openai', model: 'gpt-5.2' },
                    logger,
                    steerQueue,
                    followUpQueue
                );
            const carriesMedia = (messages: ModelMessage[] | undefined) =>
                (messages ?? []).some(
                    (message) =>
                        message.role === 'user' &&
                        Array.isArray(message.content) &&
                        message.content.some((part) => part.type !== 'text')
                );
            vi.mocked(streamText).mockImplementation((options) => {
                if (carriesMedia(options.messages)) {
                    throw apiCallError({
                        message: 'Image could not be decoded',
                        statusCode: 400,
                        isRetryable: false,
                    });
                }
                return createMockStream({ text: 'Answer' }) as unknown as ReturnType<
                    typeof streamText
                >;
            });

            await contextManager.addUserMessage([
                { type: 'text', text: 'What is in this picture?' },
                { type: 'image', image: new Uint8Array([1, 2, 3]), mimeType: 'image/png' },
            ]);
            await createImageModelExecutor().execute({ mcpManager }, true);
            await contextManager.addUserMessage([{ type: 'text', text: 'And now?' }]);
            await createImageModelExecutor().execute({ mcpManager }, true);

            const requests = vi.mocked(streamText).mock.calls.map(([options]) => options.messages);
            expect(requests.map(carriesMedia)).toEqual([true, false, false]);
            expect(JSON.stringify(requests[1])).toContain(
                '[Image not read: the model provider could not open it because it is damaged or not a valid file.'
            );
            const history = await contextManager.getHistory();
            expect(history.find((message) => message.role === 'user')).toMatchObject({
                mediaWithheldAt: expect.any(Number),
            });
        });

        it('does not retry non-retryable model request failures', async () => {
            const nonRetryableError = apiCallError({
                message: 'Bad request',
                statusCode: 400,
                isRetryable: false,
            });

            vi.mocked(streamText).mockImplementation(() => {
                throw nonRetryableError;
            });

            const retryingHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            await expect(executor.execute({ mcpManager }, true)).rejects.toThrow();

            expect(streamText).toHaveBeenCalledTimes(1);
            expect(retryingHandler).not.toHaveBeenCalled();
        });

        it('treats a 401 as final even when the provider marks it retryable', async () => {
            const unauthorized = apiCallError({
                message: 'Authentication required.',
                statusCode: 401,
                isRetryable: true,
            });

            vi.mocked(streamText).mockImplementation(() => {
                throw unauthorized;
            });

            const retryingHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            await expect(executor.execute({ mcpManager }, true)).rejects.toThrow();

            expect(streamText).toHaveBeenCalledTimes(1);
            expect(retryingHandler).not.toHaveBeenCalled();
        });

        it('retries a 401 the host classified as retryable, such as an expired credential it renews', async () => {
            const expired = new HostRetryableModelRequestError({
                message: 'Host classified model request failure as retryable',
                statusCode: 401,
                responseHeaders: {},
                responseBody: '{"error":{"code":"credential_expired","message":"expired"}}',
                url: 'https://api.openai.com/v1/responses',
                requestBodyValues: {},
                isRetryable: true,
            });

            vi.mocked(streamText)
                .mockImplementationOnce(() => {
                    throw expired;
                })
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Recovered',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('Recovered');
            expect(streamText).toHaveBeenCalledTimes(2);
        });

        it('does not clear unprocessed persisted steers during cleanup', async () => {
            const steerQueueStore = createInMemoryMessageQueueStore();
            const clearSpy = vi.spyOn(steerQueueStore, 'clear');
            steerQueue = new MessageQueueService(
                sessionEventBus,
                logger,
                sessionId,
                steerQueueStore
            );
            executor = createExecutorWithContext(contextManager);
            const nonRetryableError = apiCallError({
                message: 'Bad request',
                statusCode: 400,
                isRetryable: false,
            });
            const queuedSteer = {
                content: [{ type: 'text' as const, text: 'Do not drop this steer' }],
                id: 'persisted-steer-before-failure',
                queuedAt: Date.now(),
            };

            vi.mocked(streamText).mockImplementation(() => {
                void steerQueueStore.append({
                    message: queuedSteer,
                    sessionId,
                });
                throw nonRetryableError;
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            await expect(executor.execute({ mcpManager }, true)).rejects.toThrow();

            expect(clearSpy).not.toHaveBeenCalled();
            await expect(steerQueueStore.list({ sessionId })).resolves.toEqual([queuedSteer]);
        });

        it('retries an async stream failure before conversation history changes', async () => {
            const retryableError = apiCallError({
                message: 'Provider connection dropped',
                statusCode: 503,
                isRetryable: true,
            });

            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        ({
                            fullStream: (async function* () {
                                yield { type: 'error', error: retryableError };
                            })(),
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Recovered',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            const retryingHandler = vi.fn();
            const errorHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);
            sessionEventBus.on('llm:error', errorHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('Recovered');
            expect(streamText).toHaveBeenCalledTimes(2);
            expect(retryingHandler).toHaveBeenCalledTimes(1);
            expect(errorHandler).not.toHaveBeenCalled();
        });

        it('emits one llm:error for terminal async stream failures', async () => {
            const streamError = apiCallError({
                message: 'Bad request',
                statusCode: 400,
                isRetryable: false,
            });

            vi.mocked(streamText).mockImplementation(
                () =>
                    ({
                        fullStream: (async function* () {
                            yield { type: 'error', error: streamError };
                        })(),
                    }) as unknown as ReturnType<typeof streamText>
            );

            const errorHandler = vi.fn();
            sessionEventBus.on('llm:error', errorHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            await expect(executor.execute({ mcpManager }, true)).rejects.toMatchObject({
                code: 'llm_generation_failed',
            });

            expect(errorHandler).toHaveBeenCalledTimes(1);
            expect(errorHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    context: 'TurnExecutor',
                    recoverable: false,
                })
            );
        });

        it('does not retry once a failed stream has changed conversation history', async () => {
            const retryableError = apiCallError({
                message: 'Provider connection dropped',
                statusCode: 503,
                isRetryable: true,
            });

            vi.mocked(streamText).mockImplementation(
                () =>
                    ({
                        fullStream: (async function* () {
                            yield { type: 'text-delta', text: 'Partial response' };
                            yield { type: 'error', error: retryableError };
                        })(),
                    }) as unknown as ReturnType<typeof streamText>
            );

            const retryingHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            await expect(executor.execute({ mcpManager }, true)).rejects.toThrow();

            expect(streamText).toHaveBeenCalledTimes(1);
            expect(retryingHandler).not.toHaveBeenCalled();
            await expect(contextManager.getHistory()).resolves.toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        role: 'assistant',
                        content: [{ type: 'text', text: 'Partial response' }],
                    }),
                ])
            );
        });

        it('should emit llm:error and run:complete on failure', async () => {
            vi.mocked(streamText).mockImplementation(() => {
                throw new Error('Stream failed');
            });

            const errorHandler = vi.fn();
            const completeHandler = vi.fn();
            sessionEventBus.on('llm:error', errorHandler);
            sessionEventBus.on('run:complete', completeHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await expect(executor.execute({ mcpManager }, true)).rejects.toThrow();

            expect(errorHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    context: 'TurnExecutor',
                    recoverable: false,
                })
            );
            expect(completeHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    finishReason: 'error',
                })
            );
        });

        it('should map rate limit errors correctly', async () => {
            const { APICallError } = await import('ai');

            // Create a real APICallError instance
            const rateLimitError = new APICallError({
                message: 'Rate limit exceeded',
                statusCode: 429,
                responseHeaders: { 'retry-after': '60' },
                responseBody: 'Rate limit exceeded',
                url: 'https://api.openai.com/v1/responses',
                requestBodyValues: {},
                isRetryable: true,
            });

            vi.mocked(streamText).mockImplementation(() => {
                throw rateLimitError;
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            await expect(executor.execute({ mcpManager }, true)).rejects.toMatchObject({
                code: 'llm_rate_limit_exceeded',
                type: 'rate_limit',
            });
        });

        it('should preserve Dexto billing recovery guidance for 402 provider errors', async () => {
            const { APICallError } = await import('ai');
            const billingError = new APICallError({
                message: 'Insufficient credits',
                statusCode: 402,
                responseHeaders: {},
                responseBody: JSON.stringify({
                    error: {
                        message: 'Insufficient credits',
                        metadata: {
                            balance: 0.37,
                        },
                    },
                }),
                url: 'https://app.dexto.ai/v1/chat/completions',
                requestBodyValues: {},
                isRetryable: false,
            });

            vi.mocked(streamText).mockImplementation(() => {
                throw billingError;
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            await expect(executor.execute({ mcpManager }, true)).rejects.toMatchObject({
                code: 'llm_insufficient_credits',
                message: 'Insufficient Dexto credits. Balance: $0.37',
                recovery: 'Run `dexto billing` to check your balance',
                type: 'payment_required',
            });
        });
    });

    describe('Stalled model streams', () => {
        const stalledAfter = (
            events: Array<{ type: string; [key: string]: unknown }>,
            readStarted: () => void
        ) =>
            ({
                fullStream: (async function* () {
                    yield* events;
                    readStarted();
                    // A provider socket that stays open and never sends again, even when aborted.
                    await new Promise(() => {});
                })(),
            }) as unknown as ReturnType<typeof streamText>;

        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it('retries a model stream that goes silent before any output', async () => {
            const readStarted = createDeferred<void>();
            vi.mocked(streamText)
                .mockImplementationOnce(() => stalledAfter([], readStarted.resolve))
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Recovered',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );
            const retryingHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const execution = executor.execute({ mcpManager }, true);
            await waitForDeferredBoundary(
                readStarted.promise,
                execution,
                'Stream ended before stalling'
            );
            await vi.advanceTimersByTimeAsync(MODEL_STREAM_IDLE_TIMEOUT_MS);
            const result = await execution;

            expect(result.text).toBe('Recovered');
            expect(streamText).toHaveBeenCalledTimes(2);
            expect(vi.mocked(streamText).mock.calls[0]?.[0].abortSignal?.aborted).toBe(true);
            expect(retryingHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    reason: 'transient_error',
                    error: expect.objectContaining({ code: 'llm_stream_stalled' }),
                })
            );
        });

        it('fails with a clear error when a model stream goes silent after output', async () => {
            const readStarted = createDeferred<void>();
            vi.mocked(streamText).mockImplementation(() =>
                stalledAfter([{ type: 'text-delta', text: 'Partial answer' }], readStarted.resolve)
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const execution = executor.execute({ mcpManager }, true);
            const result = expect(execution).rejects.toMatchObject({
                code: 'llm_stream_stalled',
                type: 'third_party',
            });
            await waitForDeferredBoundary(
                readStarted.promise,
                execution,
                'Stream ended before stalling'
            );
            await vi.advanceTimersByTimeAsync(MODEL_STREAM_IDLE_TIMEOUT_MS);
            await result;

            expect(streamText).toHaveBeenCalledTimes(1);
        });

        it('keeps a stream that pauses for less than the idle limit', async () => {
            const firstPause = createDeferred<void>();
            const secondPause = createDeferred<void>();
            vi.mocked(streamText).mockImplementation(
                () =>
                    ({
                        fullStream: (async function* () {
                            yield { type: 'reasoning-delta', text: 'Thinking' };
                            const firstDelay = new Promise((resolve) =>
                                setTimeout(resolve, MODEL_STREAM_IDLE_TIMEOUT_MS - 1_000)
                            );
                            firstPause.resolve();
                            await firstDelay;
                            yield { type: 'text-delta', text: 'Done' };
                            const secondDelay = new Promise((resolve) =>
                                setTimeout(resolve, MODEL_STREAM_IDLE_TIMEOUT_MS - 1_000)
                            );
                            secondPause.resolve();
                            await secondDelay;
                            yield {
                                type: 'finish',
                                finishReason: 'stop',
                                totalUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
                            };
                        })(),
                    }) as unknown as ReturnType<typeof streamText>
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const execution = executor.execute({ mcpManager }, true);
            await waitForDeferredBoundary(
                firstPause.promise,
                execution,
                'Stream ended before first pause'
            );
            await vi.advanceTimersByTimeAsync(MODEL_STREAM_IDLE_TIMEOUT_MS - 1_000);
            await waitForDeferredBoundary(
                secondPause.promise,
                execution,
                'Stream ended before second pause'
            );
            await vi.advanceTimersByTimeAsync(MODEL_STREAM_IDLE_TIMEOUT_MS - 1_000);
            const result = await execution;

            expect(result.text).toBe('Done');
            expect(streamText).toHaveBeenCalledTimes(1);
        }, 15_000);
    });

    describe('Empty replies', () => {
        const zeroUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
        const emptyReply = (reasoning?: string) =>
            createMockStream({
                ...(reasoning !== undefined && { reasoning }),
                finishReason: 'other',
                usage: zeroUsage,
            }) as unknown as ReturnType<typeof streamText>;

        it('retries once when the reply ends with no text, tool calls or usage', async () => {
            vi.mocked(streamText)
                .mockImplementationOnce(() => emptyReply('First attempt thinking'))
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            reasoning: 'Second attempt thinking',
                            text: 'Recovered',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            const retryingHandler = vi.fn();
            const responseHandler = vi.fn();
            const errorHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);
            sessionEventBus.on('llm:response', responseHandler);
            sessionEventBus.on('llm:error', errorHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('Recovered');
            expect(streamText).toHaveBeenCalledTimes(2);
            expect(retryingHandler).toHaveBeenCalledTimes(1);
            expect(retryingHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    reason: 'empty_response',
                    attempt: 1,
                    maxRetries: 1,
                    provider: 'openai',
                    model: 'gpt-4',
                    error: expect.objectContaining({ code: 'llm_empty_response' }),
                })
            );
            expect(errorHandler).not.toHaveBeenCalled();

            // The empty attempt is never finalized, so its reasoning cannot show twice.
            expect(responseHandler).toHaveBeenCalledTimes(1);
            expect(responseHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    content: 'Recovered',
                    reasoning: 'Second attempt thinking',
                })
            );
            const history = await contextManager.getHistory();
            expect(history).toEqual([
                expect.objectContaining({ role: 'user' }),
                expect.objectContaining({
                    role: 'assistant',
                    content: [{ type: 'text', text: 'Recovered' }],
                    reasoning: 'Second attempt thinking',
                }),
            ]);
        });

        it('fails with a plain message when the retry is also empty', async () => {
            vi.mocked(streamText).mockImplementation(() => emptyReply('Thinking'));

            const retryingHandler = vi.fn();
            const responseHandler = vi.fn();
            const errorHandler = vi.fn();
            const completeHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);
            sessionEventBus.on('llm:response', responseHandler);
            sessionEventBus.on('llm:error', errorHandler);
            sessionEventBus.on('run:complete', completeHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            await expect(executor.execute({ mcpManager }, true)).rejects.toMatchObject({
                code: 'llm_empty_response',
                message: 'The model ended its reply without answering. Try again.',
            });

            expect(streamText).toHaveBeenCalledTimes(2);
            expect(retryingHandler).toHaveBeenCalledTimes(1);
            expect(responseHandler).not.toHaveBeenCalled();
            expect(errorHandler).toHaveBeenCalledTimes(1);
            expect(errorHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    context: 'TurnExecutor',
                    recoverable: false,
                    error: expect.objectContaining({
                        message: 'The model ended its reply without answering. Try again.',
                    }),
                })
            );
            expect(completeHandler).toHaveBeenCalledWith(
                expect.objectContaining({ finishReason: 'error' })
            );
            await expect(contextManager.getHistory()).resolves.toEqual([
                expect.objectContaining({ role: 'user' }),
            ]);
        });

        it('retries an empty reply that streamed an empty text delta without leaving a draft', async () => {
            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        ({
                            fullStream: (async function* () {
                                yield { type: 'reasoning-delta', text: 'Thinking' };
                                yield { type: 'text-delta', text: '' };
                                yield {
                                    type: 'finish',
                                    finishReason: 'other',
                                    totalUsage: zeroUsage,
                                };
                            })(),
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Recovered',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('Recovered');
            expect(streamText).toHaveBeenCalledTimes(2);
            await expect(contextManager.getHistory()).resolves.toEqual([
                expect.objectContaining({ role: 'user' }),
                expect.objectContaining({
                    role: 'assistant',
                    content: [{ type: 'text', text: 'Recovered' }],
                }),
            ]);
        });

        it('counts transient and empty-reply retries separately', async () => {
            const retryableError = new APICallError({
                message: 'Provider unavailable',
                statusCode: 503,
                responseHeaders: {},
                responseBody: 'Provider unavailable',
                url: 'https://api.openai.com/v1/responses',
                requestBodyValues: {},
                isRetryable: true,
            });
            vi.mocked(streamText)
                .mockImplementationOnce(() => {
                    throw retryableError;
                })
                .mockImplementationOnce(() => emptyReply('Thinking'))
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'Recovered',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );

            const retryingHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('Recovered');
            expect(streamText).toHaveBeenCalledTimes(3);
            expect(
                retryingHandler.mock.calls.map(([event]) => [event.reason, event.attempt])
            ).toEqual([
                ['transient_error', 1],
                ['empty_response', 1],
            ]);
        });

        const createAbortableExecutor = (abortSignal: AbortSignal) =>
            new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue,
                undefined,
                abortSignal
            );

        it.each([
            { name: 'before the empty finish', abortAfterFinish: false },
            { name: 'after the empty finish', abortAfterFinish: true },
        ])(
            'finalizes an empty reply as cancelled when the step is aborted $name',
            async ({ abortAfterFinish }) => {
                const abortController = new AbortController();
                vi.mocked(streamText).mockImplementation(
                    () =>
                        ({
                            fullStream: (async function* () {
                                yield { type: 'reasoning-delta', text: 'Thinking' };
                                if (!abortAfterFinish) abortController.abort();
                                yield {
                                    type: 'finish',
                                    finishReason: 'other',
                                    totalUsage: zeroUsage,
                                };
                                if (abortAfterFinish) abortController.abort();
                            })(),
                        }) as unknown as ReturnType<typeof streamText>
                );

                const retryingHandler = vi.fn();
                const responseHandler = vi.fn();
                sessionEventBus.on('llm:retrying', retryingHandler);
                sessionEventBus.on('llm:response', responseHandler);

                await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
                const result = await createAbortableExecutor(abortController.signal).execute(
                    { mcpManager },
                    true
                );

                expect(result.finishReason).toBe('cancelled');
                expect(streamText).toHaveBeenCalledTimes(1);
                expect(retryingHandler).not.toHaveBeenCalled();
                expect(responseHandler).toHaveBeenCalledTimes(1);
                expect(responseHandler).toHaveBeenCalledWith(
                    expect.objectContaining({ finishReason: 'cancelled', reasoning: 'Thinking' })
                );
            }
        );

        it('finalizes a held empty reply as cancelled when the step is aborted during the history check', async () => {
            const abortController = new AbortController();
            vi.mocked(streamText).mockImplementation(() => emptyReply('Thinking'));
            const countModelMessages = contextManager.countModelMessages.bind(contextManager);
            vi.spyOn(contextManager, 'countModelMessages').mockImplementation(async () => {
                if (vi.mocked(streamText).mock.calls.length > 0) abortController.abort();
                return countModelMessages();
            });

            const retryingHandler = vi.fn();
            const responseHandler = vi.fn();
            const errorHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);
            sessionEventBus.on('llm:response', responseHandler);
            sessionEventBus.on('llm:error', errorHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const result = await createAbortableExecutor(abortController.signal).execute(
                { mcpManager },
                true
            );

            expect(result.finishReason).toBe('cancelled');
            expect(streamText).toHaveBeenCalledTimes(1);
            expect(retryingHandler).not.toHaveBeenCalled();
            expect(errorHandler).not.toHaveBeenCalled();
            expect(responseHandler).toHaveBeenCalledTimes(1);
            expect(responseHandler).toHaveBeenCalledWith(
                expect.objectContaining({ finishReason: 'cancelled' })
            );
        });

        it('keeps the reasoning of a non-empty reply that streamed an empty text delta', async () => {
            vi.mocked(streamText).mockImplementation(
                () =>
                    ({
                        fullStream: (async function* () {
                            yield { type: 'reasoning-delta', text: 'Thinking' };
                            yield { type: 'text-delta', text: '' };
                            yield {
                                type: 'finish',
                                finishReason: 'length',
                                totalUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
                            };
                        })(),
                    }) as unknown as ReturnType<typeof streamText>
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            expect(streamText).toHaveBeenCalledTimes(1);
            await expect(contextManager.getHistory()).resolves.toEqual([
                expect.objectContaining({ role: 'user' }),
                expect.objectContaining({
                    role: 'assistant',
                    reasoning: 'Thinking',
                    tokenUsage: expect.objectContaining({ totalTokens: 15 }),
                }),
            ]);
        });

        it.each([
            {
                name: 'text was produced',
                stream: { text: 'Partial', finishReason: 'other', usage: zeroUsage },
            },
            {
                name: 'usage was reported',
                stream: {
                    finishReason: 'other',
                    usage: { inputTokens: 10, outputTokens: 0, totalTokens: 10 },
                },
            },
            {
                name: 'the finish reason is not "other"',
                stream: { finishReason: 'stop', usage: zeroUsage },
            },
            {
                name: 'only cache usage was reported',
                stream: {
                    finishReason: 'other',
                    usage: { ...zeroUsage, cachedInputTokens: 100 },
                },
            },
        ])('does not retry when $name', async ({ stream }) => {
            vi.mocked(streamText).mockImplementation(
                () => createMockStream(stream) as unknown as ReturnType<typeof streamText>
            );

            const retryingHandler = vi.fn();
            sessionEventBus.on('llm:retrying', retryingHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            await executor.execute({ mcpManager }, true);

            expect(streamText).toHaveBeenCalledTimes(1);
            expect(retryingHandler).not.toHaveBeenCalled();
        });
    });

    describe('Content-filtered replies', () => {
        // A filtered reply still bills the prompt.
        const filteredUsage = { inputTokens: 1200, outputTokens: 0, totalTokens: 1200 };
        const createAbortableExecutor = (abortSignal: AbortSignal) =>
            new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue,
                undefined,
                abortSignal
            );

        it.each([
            { name: 'no output', reasoning: undefined },
            { name: 'only reasoning', reasoning: 'Thinking' },
        ])(
            'fails once with llm_content_filtered when the reply is filtered with $name',
            async ({ reasoning }) => {
                vi.mocked(streamText).mockImplementation(
                    () =>
                        createMockStream({
                            ...(reasoning !== undefined && { reasoning }),
                            finishReason: 'content-filter',
                            usage: filteredUsage,
                        }) as unknown as ReturnType<typeof streamText>
                );

                const retryingHandler = vi.fn();
                const responseHandler = vi.fn();
                const errorHandler = vi.fn();
                const completeHandler = vi.fn();
                sessionEventBus.on('llm:retrying', retryingHandler);
                sessionEventBus.on('llm:response', responseHandler);
                sessionEventBus.on('llm:error', errorHandler);
                sessionEventBus.on('run:complete', completeHandler);

                await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

                await expect(executor.execute({ mcpManager }, true)).rejects.toMatchObject({
                    code: 'llm_content_filtered',
                    type: 'third_party',
                    retryDisposition: 'non_retryable',
                });

                // Never retried: a filtered reply is an outcome, not a glitch.
                expect(streamText).toHaveBeenCalledTimes(1);
                expect(retryingHandler).not.toHaveBeenCalled();
                // The step's usage is recorded exactly once, through its response.
                expect(responseHandler).toHaveBeenCalledTimes(1);
                expect(responseHandler).toHaveBeenCalledWith(
                    expect.objectContaining({
                        content: '',
                        finishReason: 'content-filter',
                        tokenUsage: expect.objectContaining({ inputTokens: 1200 }),
                    })
                );
                expect(errorHandler).toHaveBeenCalledTimes(1);
                expect(errorHandler).toHaveBeenCalledWith(
                    expect.objectContaining({
                        recoverable: false,
                        error: expect.objectContaining({ code: 'llm_content_filtered' }),
                    })
                );
                expect(completeHandler).toHaveBeenCalledTimes(1);
                expect(completeHandler).toHaveBeenCalledWith(
                    expect.objectContaining({ finishReason: 'error' })
                );
            }
        );

        // Providers often open the text block with an empty delta before the filter stops them.
        const filteredStream = () =>
            ({
                fullStream: (async function* () {
                    yield { type: 'reasoning-delta', text: 'Thinking' };
                    yield { type: 'text-delta', text: '' };
                    yield {
                        type: 'finish',
                        finishReason: 'content-filter',
                        totalUsage: filteredUsage,
                    };
                })(),
            }) as unknown as ReturnType<typeof streamText>;

        it('keeps a filtered reply out of history but still reports its usage once', async () => {
            vi.mocked(streamText).mockImplementation(filteredStream);

            const responseHandler = vi.fn();
            sessionEventBus.on('llm:response', responseHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            await expect(executor.execute({ mcpManager }, true)).rejects.toMatchObject({
                code: 'llm_content_filtered',
            });

            expect(responseHandler).toHaveBeenCalledTimes(1);
            expect(responseHandler).toHaveBeenCalledWith(
                expect.objectContaining({
                    tokenUsage: expect.objectContaining({ inputTokens: 1200 }),
                })
            );
            await expect(contextManager.getHistory()).resolves.toEqual([
                expect.objectContaining({ role: 'user' }),
            ]);
        });

        it('lets the next turn succeed with a provider that rejects empty assistant messages', async () => {
            const hasEmptyAssistantMessage = (messages: unknown): boolean =>
                Array.isArray(messages) &&
                messages.some(
                    (message: { role?: string; content?: unknown }) =>
                        message.role === 'assistant' &&
                        (message.content === '' ||
                            (Array.isArray(message.content) && message.content.length === 0))
                );
            vi.mocked(streamText)
                .mockImplementationOnce(filteredStream)
                .mockImplementationOnce((options) => {
                    if (hasEmptyAssistantMessage(options.messages)) {
                        throw new Error('Provider rejected an empty assistant message');
                    }
                    return createMockStream({
                        text: 'Answer',
                        finishReason: 'stop',
                    }) as unknown as ReturnType<typeof streamText>;
                });

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await expect(executor.execute({ mcpManager }, true)).rejects.toMatchObject({
                code: 'llm_content_filtered',
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Rephrased' }]);
            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('Answer');
            expect(streamText).toHaveBeenCalledTimes(2);
        });

        it('keeps a reply that was filtered after visible text', async () => {
            vi.mocked(streamText).mockImplementation(
                () =>
                    createMockStream({
                        text: 'Partial answer',
                        finishReason: 'content-filter',
                        usage: { inputTokens: 1200, outputTokens: 3, totalTokens: 1203 },
                    }) as unknown as ReturnType<typeof streamText>
            );

            const errorHandler = vi.fn();
            sessionEventBus.on('llm:error', errorHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);

            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('Partial answer');
            expect(result.finishReason).toBe('content-filter');
            expect(errorHandler).not.toHaveBeenCalled();
        });

        it('does not raise llm_content_filtered when the step was aborted', async () => {
            const abortController = new AbortController();
            vi.mocked(streamText).mockImplementation(
                () =>
                    ({
                        fullStream: (async function* () {
                            yield {
                                type: 'finish',
                                finishReason: 'content-filter',
                                totalUsage: filteredUsage,
                            };
                            abortController.abort();
                        })(),
                    }) as unknown as ReturnType<typeof streamText>
            );

            const errorHandler = vi.fn();
            sessionEventBus.on('llm:error', errorHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await createAbortableExecutor(abortController.signal).execute({ mcpManager }, true);

            expect(errorHandler).not.toHaveBeenCalled();
        });
    });

    describe('Cleanup and Resource Management', () => {
        it('should clear steer queue on normal completion', async () => {
            await steerQueue.enqueue({ content: [{ type: 'text', text: 'Pending' }] });

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            await expect(steerQueue.dequeueAll()).resolves.toBeNull();
        });

        it('should preserve unprocessed steer queue on error', async () => {
            await steerQueue.enqueue({ content: [{ type: 'text', text: 'Pending' }] });

            vi.mocked(streamText).mockImplementation(() => {
                throw new Error('Failed');
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await expect(executor.execute({ mcpManager }, true)).rejects.toThrow();

            expect(steerQueue.getAll()).toEqual([
                expect.objectContaining({
                    content: [{ type: 'text', text: 'Pending' }],
                }),
            ]);
        });

        it('should preserve follow-up queue on error', async () => {
            await followUpQueue.enqueue({ content: [{ type: 'text', text: 'After error' }] });

            vi.mocked(streamText).mockImplementation(() => {
                throw new Error('Failed');
            });

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await expect(executor.execute({ mcpManager }, true)).rejects.toThrow();

            await expect(followUpQueue.getAll()).toEqual([
                expect.objectContaining({
                    content: [{ type: 'text', text: 'After error' }],
                }),
            ]);
        });
    });

    describe('External Abort Signal', () => {
        it('should handle external abort signal', async () => {
            const abortController = new AbortController();
            let callCount = 0;

            vi.mocked(streamText).mockImplementation(() => {
                callCount++;
                if (callCount === 1) {
                    abortController.abort();
                    return createMockStream({
                        finishReason: 'tool-calls',
                        toolCalls: [{ toolCallId: 'call-1', toolName: 'test', args: {} }],
                    }) as unknown as ReturnType<typeof streamText>;
                }
                return createMockStream({ finishReason: 'stop' }) as unknown as ReturnType<
                    typeof streamText
                >;
            });

            const executorWithSignal = new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue,
                undefined,
                abortController.signal
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const result = await executorWithSignal.execute({ mcpManager }, true);

            expect(result.finishReason).toBe('cancelled');
        });

        it('appends a cancelled tool result when aborted while approval is pending', async () => {
            const abortController = new AbortController();
            const approvalStarted = createDeferred<void>();
            const manualApprovalManager = new ApprovalManager(
                {
                    permissions: { mode: 'asks-you', timeout: 120000 },
                    elicitation: { enabled: false, timeout: 120000 },
                },
                logger,
                createInMemorySessionApprovalStore(logger)
            );
            manualApprovalManager.setHandler(
                vi.fn(async () => {
                    approvalStarted.resolve();
                    return new Promise<ApprovalResponse>(() => undefined);
                })
            );
            const executeTool = vi.fn().mockResolvedValue('should not run');
            const manualToolManager = new ToolManager(
                mcpManager,
                manualApprovalManager,
                {
                    isToolAllowed: vi.fn().mockResolvedValue(false),
                    allowTool: vi.fn(),
                    disallowTool: vi.fn(),
                },
                'asks-you',
                agentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'pending_approval',
                        description: 'Pending approval',
                        inputSchema: z.object({ value: z.string() }).strict(),
                        execute: executeTool,
                    }),
                ],
                logger,
                createInMemorySessionToolPreferencesStore(logger),
                new InMemoryDextoStores().getStore('toolExecutions')
            );
            await manualToolManager.initialize();
            manualToolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            const executorWithSignal = new TurnExecutor(
                createMockModel(),
                manualToolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue,
                undefined,
                abortController.signal
            );

            vi.mocked(streamText).mockImplementationOnce(
                () =>
                    createMockStream({
                        finishReason: 'tool-calls',
                        toolCalls: [
                            {
                                toolCallId: 'call-pending-approval',
                                toolName: 'pending_approval',
                                args: { value: 'one' },
                            },
                        ],
                    }) as unknown as ReturnType<typeof streamText>
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            const execution = executorWithSignal.execute({ mcpManager }, true);
            await approvalStarted.promise;
            abortController.abort();
            const result = await execution;

            expect(result.finishReason).toBe('cancelled');
            expect(executeTool).not.toHaveBeenCalled();
            const history = await contextManager.getHistory();
            expect(history).toContainEqual(
                expect.objectContaining({
                    role: 'tool',
                    toolCallId: 'call-pending-approval',
                    name: 'pending_approval',
                    success: false,
                    content: [
                        { type: 'text', text: '{"error":"Cancelled by user","cancelled":true}' },
                    ],
                })
            );
        });
    });

    describe('Reasoning Token Support', () => {
        it('should handle reasoning tokens in usage', async () => {
            vi.mocked(streamText).mockImplementation(
                () =>
                    createMockStream({
                        text: 'Response',
                        reasoning: 'Let me think...',
                        finishReason: 'stop',
                        usage: {
                            inputTokens: 100,
                            outputTokens: 50,
                            totalTokens: 170,
                        },
                    }) as unknown as ReturnType<typeof streamText>
            );

            const responseHandler = vi.fn();
            sessionEventBus.on('llm:response', responseHandler);

            await contextManager.addUserMessage([{ type: 'text', text: 'Think about this' }]);
            const result = await executor.execute({ mcpManager }, true);

            expect(result.usage).toMatchObject({
                inputTokens: 100,
                outputTokens: 50,
                totalTokens: 170,
            });
            expect(responseHandler).toHaveBeenCalled();
        });
    });

    describe('Context Formatting', () => {
        it('should format messages correctly for LLM', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            expect(streamText).toHaveBeenCalledWith(
                expect.objectContaining({
                    messages: expect.arrayContaining([
                        expect.objectContaining({
                            role: 'user',
                        }),
                    ]),
                })
            );
        });

        it('should include system prompt in formatted messages', async () => {
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            const call = vi.mocked(streamText).mock.calls[0]?.[0];
            expect(call).toBeDefined();
            expect(call?.messages).toBeDefined();

            const messages = call?.messages as ModelMessage[];
            const hasSystemContent = messages.some(
                (m) =>
                    m.role === 'system' ||
                    (m.role === 'user' &&
                        Array.isArray(m.content) &&
                        m.content.some(
                            (c) =>
                                typeof c === 'object' &&
                                'text' in c &&
                                c.text.includes('helpful assistant')
                        ))
            );
            expect(hasSystemContent).toBe(true);
        });
    });

    describe('Context Token Tracking', () => {
        it('should store actual input tokens from LLM response in ContextManager', async () => {
            const expectedInputTokens = 1234;

            vi.mocked(streamText).mockImplementation(
                () =>
                    createMockStream({
                        text: 'Response',
                        finishReason: 'stop',
                        usage: {
                            inputTokens: expectedInputTokens,
                            outputTokens: 50,
                            totalTokens: expectedInputTokens + 50,
                        },
                    }) as unknown as ReturnType<typeof streamText>
            );

            // Before LLM call, should be null
            expect(contextManager.getLastActualInputTokens()).toBeNull();

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            // After LLM call, should have the actual token count
            expect(contextManager.getLastActualInputTokens()).toBe(expectedInputTokens);
        });

        it('should update actual tokens on each LLM call', async () => {
            // First call
            vi.mocked(streamText).mockImplementationOnce(
                () =>
                    createMockStream({
                        text: 'First response',
                        finishReason: 'stop',
                        usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
                    }) as unknown as ReturnType<typeof streamText>
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'First message' }]);
            await executor.execute({ mcpManager }, true);
            expect(contextManager.getLastActualInputTokens()).toBe(100);

            // Second call with different token count
            vi.mocked(streamText).mockImplementationOnce(
                () =>
                    createMockStream({
                        text: 'Second response',
                        finishReason: 'stop',
                        usage: { inputTokens: 250, outputTokens: 30, totalTokens: 280 },
                    }) as unknown as ReturnType<typeof streamText>
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Second message' }]);
            await executor.execute({ mcpManager }, true);
            expect(contextManager.getLastActualInputTokens()).toBe(250);
        });

        it('should make actual tokens available via getContextTokenEstimate', async () => {
            const expectedInputTokens = 5000;

            vi.mocked(streamText).mockImplementation(
                () =>
                    createMockStream({
                        text: 'Response',
                        finishReason: 'stop',
                        usage: {
                            inputTokens: expectedInputTokens,
                            outputTokens: 100,
                            totalTokens: expectedInputTokens + 100,
                        },
                    }) as unknown as ReturnType<typeof streamText>
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            // getContextTokenEstimate should return the actual value
            const estimate = await contextManager.getContextTokenEstimate({ mcpManager }, {});
            expect(estimate.actual).toBe(expectedInputTokens);
        });

        it('should include cached tokens in actual context input tracking', async () => {
            const noCacheTokens = 200;
            const cacheReadTokens = 800;

            vi.mocked(streamText).mockImplementation(
                () =>
                    createMockStream({
                        text: 'Response',
                        finishReason: 'stop',
                        usage: {
                            inputTokens: noCacheTokens,
                            outputTokens: 10,
                            totalTokens: noCacheTokens + 10,
                        },
                        providerMetadata: {
                            anthropic: {
                                cacheReadInputTokens: cacheReadTokens,
                                cacheCreationInputTokens: 0,
                            },
                        },
                    }) as unknown as ReturnType<typeof streamText>
            );

            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await executor.execute({ mcpManager }, true);

            expect(contextManager.getLastActualInputTokens()).toBe(noCacheTokens + cacheReadTokens);
        });
    });

    describe('Context Pruning and Compaction Boundaries', () => {
        function createExecutorWithCompaction(
            compactionStrategy: CompactionStrategy,
            contextWindow = 100_000
        ) {
            return new TurnExecutor(
                createMockModel(),
                toolManager,
                contextManager,
                sessionEventBus,
                resourceManager,
                sessionId,
                { maxSteps: 10, maxOutputTokens: 4096, temperature: 0.7 },
                llmContext,
                logger,
                steerQueue,
                followUpQueue,
                { contextWindow },
                undefined,
                compactionStrategy
            );
        }

        it('prunes old tool outputs before formatting the next model request', async () => {
            const events: string[] = [];
            const oldLargeToolOutput = 'old-tool-output'.repeat(20_000);
            const recentToolOutput = 'recent tool output must remain visible';
            sessionEventBus.on('context:pruned', () => events.push('context:pruned'));
            vi.mocked(streamText).mockImplementation((options) => {
                events.push('streamText');
                const requestJson = JSON.stringify(options.messages);
                expect(requestJson).not.toContain(oldLargeToolOutput);
                expect(requestJson).toContain(recentToolOutput);
                return createMockStream({
                    text: 'Response',
                    finishReason: 'stop',
                    usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
                }) as unknown as ReturnType<typeof streamText>;
            });

            await contextManager.addUserMessage([
                { type: 'text', text: 'Summarize the tool output' },
            ]);
            await contextManager.addAssistantMessage('', []);
            const oldAssistantMessage = (await contextManager.getHistory()).at(-1);
            if (!oldAssistantMessage?.id) throw new Error('Expected old assistant message id');
            await contextManager.addToolCall(oldAssistantMessage.id, {
                id: 'call-old',
                type: 'function',
                function: {
                    name: 'read_file',
                    arguments: JSON.stringify({ path: 'old-large.txt' }),
                },
            });
            await contextManager.addToolResult('call-old', 'read_file', {
                content: [{ type: 'text', text: oldLargeToolOutput }],
                meta: { toolName: 'read_file', toolCallId: 'call-old', success: true },
            });
            await contextManager.addAssistantMessage('', []);
            const recentAssistantMessage = (await contextManager.getHistory()).at(-1);
            if (!recentAssistantMessage?.id)
                throw new Error('Expected recent assistant message id');
            await contextManager.addToolCall(recentAssistantMessage.id, {
                id: 'call-recent',
                type: 'function',
                function: {
                    name: 'read_file',
                    arguments: JSON.stringify({ path: 'recent.txt' }),
                },
            });
            await contextManager.addToolResult('call-recent', 'read_file', {
                content: [{ type: 'text', text: recentToolOutput }],
                meta: { toolName: 'read_file', toolCallId: 'call-recent', success: true },
            });

            await executor.execute({ mcpManager }, true);

            expect(events).toEqual(['context:pruned', 'streamText']);
        });

        it('does not loop re-reading parallel tool results that were pruned before the model saw them', async () => {
            const chatIds = Array.from({ length: 36 }, (_, index) => `chat-${index}`);
            // ~3.98k estimated tokens each on a 400k window: together (~143k) they exceed the 120k
            // protect budget by more than the 20k pruning minimum, while each stays under the
            // 16,000 character inline cap and the step stays under its budget, so the model sees
            // them whole.
            const chatText = (chatId: string) => `${chatId}:`.padEnd(15_900, 'x');
            const windowContextManager = createContextManagerFromPersistedStore(400_000);
            toolManager.addTools([
                defineTool({
                    id: 'read_chat',
                    description: 'Read one chat',
                    inputSchema: z.object({ chatId: z.string() }).strict(),
                    execute: async ({ chatId }) => ({
                        content: [{ type: 'text', text: chatText(chatId) }],
                    }),
                }),
            ]);
            vi.mocked(streamText).mockImplementation((options) => {
                const requestJson = JSON.stringify(options.messages);
                const unread = chatIds.filter((chatId) => !requestJson.includes(chatText(chatId)));
                if (unread.length === 0) {
                    return createMockStream({
                        text: 'Summarized every chat',
                        finishReason: 'stop',
                    }) as unknown as ReturnType<typeof streamText>;
                }
                return createMockStream({
                    finishReason: 'tool-calls',
                    toolCalls: unread.map((chatId) => ({
                        toolCallId: `call-${chatId}-${Math.random().toString(36).slice(2)}`,
                        toolName: 'read_chat',
                        args: { chatId },
                    })),
                }) as unknown as ReturnType<typeof streamText>;
            });

            await windowContextManager.addUserMessage([
                { type: 'text', text: 'Summarize my chats' },
            ]);
            const result = await createExecutorWithContext(windowContextManager).execute(
                { mcpManager },
                true
            );

            expect(result.text).toBe('Summarized every chat');
            expect(streamText).toHaveBeenCalledTimes(2);
        });

        async function seedSeenToolResult(
            targetContextManager: ContextManager<ModelMessage>,
            toolCallId: string,
            path: string,
            text: string
        ) {
            await targetContextManager.addAssistantMessage('', []);
            const assistantMessage = (await targetContextManager.getHistory()).at(-1);
            if (!assistantMessage?.id) throw new Error('Expected assistant message id');
            await targetContextManager.addToolCall(assistantMessage.id, {
                id: toolCallId,
                type: 'function',
                function: { name: 'read_file', arguments: JSON.stringify({ path }) },
            });
            await targetContextManager.addToolResult(toolCallId, 'read_file', {
                content: [{ type: 'text', text }],
                meta: { toolName: 'read_file', toolCallId, success: true },
            });
        }

        it('scales the protected tool-output budget with the model input window', async () => {
            // ~50k estimated tokens of tool output the model has already seen.
            const seenOutput = 'seen-output:'.padEnd(200_000, 'x');
            const prunedHandler = vi.fn();
            sessionEventBus.on('context:pruned', prunedHandler);
            const largeWindowContextManager = createContextManagerFromPersistedStore(400_000);
            await largeWindowContextManager.addUserMessage([
                { type: 'text', text: 'Read the files' },
            ]);
            await seedSeenToolResult(largeWindowContextManager, 'call-a', 'a.txt', seenOutput);
            await seedSeenToolResult(largeWindowContextManager, 'call-b', 'b.txt', 'small');

            await createExecutorWithContext(largeWindowContextManager).execute(
                { mcpManager },
                true
            );

            expect(prunedHandler).not.toHaveBeenCalled();
            expect(JSON.stringify(vi.mocked(streamText).mock.calls[0]?.[0].messages)).toContain(
                seenOutput
            );
        });

        it('does not count tool results from stopped outputs toward the pruning budget', async () => {
            // ~30k estimated tokens the model has seen; under the 40k budget on its own.
            const visibleOutput = 'visible-output:'.padEnd(120_000, 'x');
            const prunedHandler = vi.fn();
            sessionEventBus.on('context:pruned', prunedHandler);
            await contextManager.addUserMessage([{ type: 'text', text: 'Read the files' }]);
            // ~30k tokens behind an output that was stopped, so the model never sees it.
            await seedSeenToolResult(
                contextManager,
                'call-stopped',
                'stopped.txt',
                'stopped-output:'.padEnd(120_000, 'y')
            );
            const stoppedAssistant = (await contextManager.getHistory())
                .filter((message) => message.role === 'assistant')
                .at(-1);
            if (!stoppedAssistant?.id) throw new Error('Expected stopped assistant message id');
            await contextManager.updateAssistantMessage(stoppedAssistant.id, {
                assistantOutput: { status: 'stopped', reason: 'user_stopped' },
            });
            await seedSeenToolResult(contextManager, 'call-visible', 'visible.txt', visibleOutput);
            await seedSeenToolResult(contextManager, 'call-recent', 'recent.txt', 'small');

            await executor.execute({ mcpManager }, true);

            expect(prunedHandler).not.toHaveBeenCalled();
            expect(JSON.stringify(vi.mocked(streamText).mock.calls[0]?.[0].messages)).toContain(
                visibleOutput
            );
        });

        it('stores oversized tool output and lets the model page it back without re-storing', async () => {
            // ~75k chars: over the 40k-char inline cap of a 100k-token window. A 2000-line read
            // back (~50k chars) is also over the cap, so it would be stored again if reads were
            // not exempt.
            const fullOutput = Array.from({ length: 3000 }, (_, index) =>
                `row ${index + 1} `.padEnd(24, '-')
            ).join('\n');
            toolManager.registerCoreTools([
                createToolOutputReadTool({
                    conversation: stores.getStore('conversation'),
                    toolOutputs: toolOutputStore,
                }),
            ]);
            toolManager.addTools([
                defineTool({
                    id: 'export_rows',
                    description: 'Export rows',
                    inputSchema: z.object({}).strict(),
                    execute: async () => ({ content: [{ type: 'text', text: fullOutput }] }),
                }),
            ]);
            const toolResults: Array<{ callId: string; text: string }> = [];
            sessionEventBus.on('llm:tool-result', (event) => {
                toolResults.push({
                    callId: event.callId ?? '',
                    text: JSON.stringify(event.sanitized?.content),
                });
            });
            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                { toolCallId: 'call-export', toolName: 'export_rows', args: {} },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-read',
                                    toolName: 'tool_output_read',
                                    args: { id: 'call-export', offset: 1, limit: 2000 },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );
            await contextManager.addUserMessage([{ type: 'text', text: 'Export the rows' }]);

            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('done');
            expect(await toolOutputStore.load({ sessionId, toolCallId: 'call-export' })).toBe(
                fullOutput
            );
            const history = await contextManager.getHistory();
            const exportText = JSON.stringify(
                history.find(
                    (message) => message.role === 'tool' && message.toolCallId === 'call-export'
                )
            );
            expect(exportText).toContain('tool_output_read({ \\"id\\": \\"call-export\\"');
            expect(exportText.length).toBeLessThan(fullOutput.length);
            expect(toolResults.find((event) => event.callId === 'call-export')?.text).toContain(
                'Output truncated'
            );
            const readText = toolResults.find((event) => event.callId === 'call-read')?.text;
            expect(readText).toContain('1: row 1');
            expect(readText).not.toContain('Output truncated');
            expect(
                await toolOutputStore.load({ sessionId, toolCallId: 'call-read' })
            ).toBeUndefined();
        });

        it('reports a repeated tool call whose earlier result was pruned', async () => {
            toolManager.addTools([
                defineTool({
                    id: 'read_file',
                    description: 'Read a file',
                    inputSchema: z.object({ path: z.string() }).strict(),
                    execute: async () => ({ content: [{ type: 'text', text: 'file again' }] }),
                }),
            ]);
            const repeatedHandler = vi.fn();
            sessionEventBus.on('context:pruned-tool-call-repeated', repeatedHandler);
            // An alert-only listener that fails must not stop the run.
            sessionEventBus.on('context:pruned-tool-call-repeated', () => {
                throw new Error('listener failed');
            });
            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-repeat',
                                    toolName: 'read_file',
                                    args: { path: 'old-large.txt' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            text: 'done',
                            finishReason: 'stop',
                        }) as unknown as ReturnType<typeof streamText>
                );
            await contextManager.addUserMessage([{ type: 'text', text: 'Read the file' }]);
            await seedSeenToolResult(
                contextManager,
                'call-old',
                'old-large.txt',
                'old-tool-output'.repeat(20_000)
            );
            await seedSeenToolResult(contextManager, 'call-recent', 'recent.txt', 'small');

            const result = await executor.execute({ mcpManager }, true);

            expect(result.text).toBe('done');
            expect(repeatedHandler).toHaveBeenCalledTimes(1);
            expect(repeatedHandler).toHaveBeenCalledWith({
                toolName: 'read_file',
                toolCallId: 'call-repeat',
                prunedToolCallId: 'call-old',
                repeatCount: 1,
            });
        });

        it('compacts estimated overflow before sending the next model request', async () => {
            const events: string[] = [];
            const compactionStrategy = createTestCompactionStrategy((tokens) => tokens > 10);
            sessionEventBus.on('context:compacting', () => events.push('context:compacting'));
            sessionEventBus.on('context:compacted', () => events.push('context:compacted'));
            vi.mocked(streamText).mockImplementation((options) => {
                events.push('streamText');
                const requestJson = JSON.stringify(options.messages);
                expect(requestJson).toContain('Compacted test summary');
                expect(requestJson).not.toContain('Message 1 before summary');
                return createMockStream({
                    text: 'Response',
                    finishReason: 'stop',
                    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
                }) as unknown as ReturnType<typeof streamText>;
            });

            const compactingExecutor = createExecutorWithCompaction(compactionStrategy);

            await seedCompactionEligibleHistory();

            await compactingExecutor.execute({ mcpManager }, true);

            expect(events).toEqual(['context:compacting', 'context:compacted', 'streamText']);
            expect(compactionStrategy.compact).toHaveBeenCalledTimes(1);
        });

        it('stops with a clear error after a switch to a smaller model when the summary fails', async () => {
            // Real compaction strategy; only the model calls are mocked.
            const compactionStrategy = new ReactiveOverflowCompactionStrategy({});
            vi.mocked(generateText).mockRejectedValue(new Error('prompt is too long'));
            vi.mocked(streamText).mockImplementation(
                () =>
                    createMockStream({
                        text: 'Noted',
                        finishReason: 'stop',
                        usage: { inputTokens: 1_500, outputTokens: 1, totalTokens: 1_501 },
                    }) as unknown as ReturnType<typeof streamText>
            );
            const padding = ' with plenty of detail'.repeat(40);
            await contextManager.addUserMessage([
                { type: 'text', text: `The code word is PELICAN${padding}` },
            ]);
            await contextManager.addAssistantMessage(`Noted${padding}`, []);
            await contextManager.addUserMessage([{ type: 'text', text: `Question 2${padding}` }]);
            await contextManager.addAssistantMessage(`Answer 2${padding}`, []);
            await contextManager.addUserMessage([{ type: 'text', text: `Question 3${padding}` }]);

            // The big-window model answers without compacting.
            const bigWindowResult = await createExecutorWithCompaction(
                compactionStrategy,
                1_000_000
            ).execute({ mcpManager }, true);
            expect(bigWindowResult.text).toBe('Noted');
            expect(generateText).not.toHaveBeenCalled();
            expect(streamText).toHaveBeenCalledTimes(1);

            // Switch to a model whose window the history no longer fits.
            await contextManager.addUserMessage([{ type: 'text', text: 'What is the code word?' }]);
            const historyBefore = await contextManager.getHistory();
            const compactedHandler = vi.fn();
            const errorHandler = vi.fn();
            sessionEventBus.on('context:compacted', compactedHandler);
            sessionEventBus.on('llm:error', errorHandler);

            const failure = await createExecutorWithCompaction(compactionStrategy, 200)
                .execute({ mcpManager }, true)
                .then(
                    () => undefined,
                    (error: unknown) => error
                );

            expect(failure).toMatchObject({
                code: 'context_compaction_failed',
                retryDisposition: 'non_retryable',
                message: expect.not.stringMatching(/context.?length|token/i),
            });
            // Whole span, then its first half, then that half's first message: a summary that
            // always fails stops once a single message fails (one call per halving level).
            expect(generateText).toHaveBeenCalledTimes(3);
            expect(streamText).toHaveBeenCalledTimes(1);
            expect(compactedHandler).not.toHaveBeenCalled();
            expect(errorHandler).toHaveBeenCalledWith(
                expect.objectContaining({ error: failure, recoverable: false })
            );
            await expect(contextManager.getHistory()).resolves.toEqual(historyBefore);
        });

        it('still sends the request when compaction fails but the history fits the model window', async () => {
            const compactionStrategy = createTestCompactionStrategy((tokens) => tokens > 10);
            vi.mocked(compactionStrategy.compact).mockResolvedValue([]);
            vi.mocked(streamText).mockImplementation(() => {
                return createMockStream({
                    text: 'Response',
                    finishReason: 'stop',
                    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
                }) as unknown as ReturnType<typeof streamText>;
            });

            await seedCompactionEligibleHistory();

            const result = await createExecutorWithCompaction(compactionStrategy).execute(
                { mcpManager },
                true
            );

            expect(result.text).toBe('Response');
            expect(streamText).toHaveBeenCalledTimes(1);
        });

        it('compacts through the model-history boundary instead of raw history', async () => {
            const compactionStrategy = createTestCompactionStrategy((tokens) => tokens > 10);
            vi.mocked(streamText).mockImplementation((options) => {
                const requestJson = JSON.stringify(options.messages);
                expect(requestJson).toContain('Compacted test summary');
                expect(requestJson).not.toContain('Message 1 before summary');
                return createMockStream({
                    text: 'Response',
                    finishReason: 'stop',
                    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
                }) as unknown as ReturnType<typeof streamText>;
            });

            const compactingExecutor = createExecutorWithCompaction(compactionStrategy);

            await seedCompactionEligibleHistory();
            const rawHistorySpy = vi
                .spyOn(contextManager, 'getHistory')
                .mockRejectedValue(new Error('Compaction should use model history'));
            const modelHistorySpy = vi.spyOn(contextManager, 'loadModelHistory');

            await compactingExecutor.execute({ mcpManager }, true);

            expect(rawHistorySpy).not.toHaveBeenCalled();
            expect(modelHistorySpy).toHaveBeenCalled();
            expect(compactionStrategy.compact).toHaveBeenCalledTimes(1);
        });

        it('keeps exactly the turns an overflow re-compaction preserved', async () => {
            // The real strategy, compacting on every step: the second compaction reads the model
            // history, which starts at the first summary, so its count can't index the full one.
            const reactive = new ReactiveOverflowCompactionStrategy({});
            const compactionStrategy: CompactionStrategy = {
                name: reactive.name,
                getSettings: () => reactive.getSettings(),
                getModelLimits: (contextWindow) => reactive.getModelLimits(contextWindow),
                shouldCompact: (tokens) => tokens > 10,
                compact: (history, context) => reactive.compact(history, context),
            };
            vi.mocked(generateText).mockResolvedValue({
                text: '<session_compaction>Overflow summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);
            vi.mocked(streamText).mockImplementation(
                () =>
                    createMockStream({
                        text: 'Response',
                        finishReason: 'stop',
                        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
                    }) as unknown as ReturnType<typeof streamText>
            );
            const compactingExecutor = createExecutorWithCompaction(compactionStrategy);
            async function addTurns(from: number, to: number) {
                for (let i = from; i < to; i++) {
                    await contextManager.addUserMessage([{ type: 'text', text: `Question ${i}` }]);
                    await contextManager.addAssistantMessage(`Answer ${i}`, []);
                }
            }
            async function modelHistoryTexts() {
                const { messages } = await contextManager.loadModelHistory();
                return messages.map((message) =>
                    message.metadata?.isSummary === true
                        ? 'summary'
                        : Array.isArray(message.content)
                          ? message.content
                                .map((part) => ('text' in part ? part.text : ''))
                                .join('')
                          : String(message.content)
                );
            }

            await addTurns(0, 10);
            await compactingExecutor.execute({ mcpManager }, true);
            expect(await modelHistoryTexts()).toEqual([
                'summary',
                'Question 8',
                'Answer 8',
                'Question 9',
                'Answer 9',
                'Response',
            ]);

            await addTurns(10, 20);
            await compactingExecutor.execute({ mcpManager }, true);

            const history = await contextManager.getHistory();
            const summaries = history.filter((message) => message.metadata?.isSummary === true);
            expect(summaries).toHaveLength(2);
            expect(summaries[1]?.metadata?.isRecompaction).toBe(true);
            expect(await modelHistoryTexts()).toEqual([
                'summary',
                'Question 18',
                'Answer 18',
                'Question 19',
                'Answer 19',
                'Response',
            ]);
        });

        describe('history reads per step', () => {
            function countStoreReads() {
                return {
                    loads: vi.spyOn(conversationStore, 'loadModelHistory'),
                    counts: vi.spyOn(conversationStore, 'countModelMessages'),
                    full: vi.spyOn(conversationStore, 'listMessages'),
                };
            }

            function replyWithUsage() {
                vi.mocked(streamText).mockImplementation(
                    () =>
                        createMockStream({
                            text: 'Response',
                            finishReason: 'stop',
                            usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
                        }) as unknown as ReturnType<typeof streamText>
                );
            }

            it('loads the history once for a step and counts messages without loading them', async () => {
                replyWithUsage();
                await seedCompactionEligibleHistory();
                const reads = countStoreReads();
                reads.full.mockClear();

                await executor.execute({ mcpManager }, true);

                // One load for the whole step. The two length checks (before the model call and
                // when recording the call) read a count.
                expect(reads.loads).toHaveBeenCalledTimes(1);
                expect(reads.counts).toHaveBeenCalledTimes(2);
                expect(contextManager.getLastCallMessageCount()).toBe(
                    (await contextManager.loadModelHistory()).messages.length
                );
            });

            it('derives the count from one load when the store has no count', async () => {
                replyWithUsage();
                await seedCompactionEligibleHistory();
                Object.defineProperty(conversationStore, 'countModelMessages', {
                    value: undefined,
                    configurable: true,
                });
                const loads = vi.spyOn(conversationStore, 'loadModelHistory');

                await executor.execute({ mcpManager }, true);

                // The step's load, plus one derived count before the model call and one after.
                expect(loads).toHaveBeenCalledTimes(3);
                expect(contextManager.getLastCallMessageCount()).toBe(
                    (await contextManager.loadModelHistory()).messages.length
                );
            });

            it('loads once for each step of a turn, including the estimate that follows a tool call', async () => {
                toolManager.addTools([
                    defineTool({
                        id: 'read_rows',
                        description: 'Reads rows',
                        inputSchema: z.object({}).strict(),
                        execute: async () => ({ rows: 1 }),
                    }),
                ]);
                const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
                vi.mocked(streamText)
                    .mockImplementationOnce(
                        () =>
                            createMockStream({
                                finishReason: 'tool-calls',
                                toolCalls: [
                                    { toolCallId: 'call-rows', toolName: 'read_rows', args: {} },
                                ],
                                usage,
                            }) as unknown as ReturnType<typeof streamText>
                    )
                    .mockImplementationOnce(
                        () =>
                            createMockStream({
                                text: 'done',
                                finishReason: 'stop',
                                usage,
                            }) as unknown as ReturnType<typeof streamText>
                    );
                await contextManager.addUserMessage([{ type: 'text', text: 'Read the rows' }]);
                const reads = countStoreReads();

                await executor.execute({ mcpManager }, true);

                // The second step has actuals from the first, so its estimate reads the messages
                // added since the last call. It takes the step's own load instead of loading again.
                expect(streamText).toHaveBeenCalledTimes(2);
                expect(reads.loads).toHaveBeenCalledTimes(2);
                expect(reads.counts).toHaveBeenCalledTimes(4);
            });

            it('loads again only after compaction changes the stored history', async () => {
                const compactionStrategy = createTestCompactionStrategy((tokens) => tokens > 10);
                replyWithUsage();
                const compactingExecutor = createExecutorWithCompaction(compactionStrategy);
                await seedCompactionEligibleHistory();
                const reads = countStoreReads();

                await compactingExecutor.execute({ mcpManager }, true);

                expect(compactionStrategy.compact).toHaveBeenCalledTimes(1);
                // Before compaction, and once after it for the estimate and the request.
                expect(reads.loads).toHaveBeenCalledTimes(2);
                expect(reads.counts).toHaveBeenCalledTimes(2);
            });
        });

        it('queues steer submitted during compaction for the next model step', async () => {
            const events: string[] = [];
            const compactionStrategy = createTestCompactionStrategy((tokens) => tokens > 10);
            vi.mocked(compactionStrategy.compact).mockImplementation(async (history) => {
                await steerQueue.enqueue({
                    content: [{ type: 'text', text: 'Steer queued while compacting' }],
                });
                return [
                    {
                        role: 'user',
                        content: [
                            {
                                type: 'text',
                                text: '<session_compaction>Compacted during steer</session_compaction>',
                            },
                        ],
                        isSummary: true,
                        metadata: {
                            compaction: {
                                algorithm: 'test-compaction',
                                sourceMessageCount: history.length,
                                compactedAt: new Date().toISOString(),
                            },
                        },
                    },
                ];
            });
            sessionEventBus.on('context:compacting', () => events.push('context:compacting'));
            sessionEventBus.on('context:compacted', () => events.push('context:compacted'));
            vi.mocked(streamText)
                .mockImplementationOnce((options) => {
                    events.push('streamText:first');
                    const requestJson = JSON.stringify(options.messages);
                    expect(requestJson).toContain('Compacted during steer');
                    expect(requestJson).not.toContain('Steer queued while compacting');
                    return createMockStream({
                        text: 'Compacted response',
                        finishReason: 'stop',
                        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
                    }) as unknown as ReturnType<typeof streamText>;
                })
                .mockImplementationOnce((options) => {
                    events.push('streamText:second');
                    const requestJson = JSON.stringify(options.messages);
                    expect(requestJson).toContain('Steer queued while compacting');
                    return createMockStream({
                        text: 'Steered response',
                        finishReason: 'stop',
                        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
                    }) as unknown as ReturnType<typeof streamText>;
                });

            const compactingExecutor = createExecutorWithCompaction(compactionStrategy);

            await seedCompactionEligibleHistory();

            const result = await compactingExecutor.execute({ mcpManager }, true);

            expect(result.text).toBe('Steered response');
            expect(events).toEqual([
                'context:compacting',
                'context:compacted',
                'streamText:first',
                'streamText:second',
            ]);
            expect(compactionStrategy.compact).toHaveBeenCalledTimes(1);
            await expect(steerQueue.dequeueAll()).resolves.toBeNull();
        });

        it('compacts after a response when actual input usage crosses the threshold', async () => {
            const events: string[] = [];
            const compactionStrategy = createTestCompactionStrategy((tokens) => tokens === 10_000);
            sessionEventBus.on('context:compacting', () => events.push('context:compacting'));
            sessionEventBus.on('context:compacted', () => events.push('context:compacted'));
            vi.mocked(streamText).mockImplementation(() => {
                events.push('streamText');
                return createMockStream({
                    text: 'Response',
                    finishReason: 'stop',
                    usage: { inputTokens: 10_000, outputTokens: 20, totalTokens: 10_020 },
                }) as unknown as ReturnType<typeof streamText>;
            });

            const compactingExecutor = createExecutorWithCompaction(compactionStrategy);

            await seedCompactionEligibleHistory();

            await compactingExecutor.execute({ mcpManager }, true);

            expect(events).toEqual(['streamText', 'context:compacting', 'context:compacted']);
            expect(compactionStrategy.compact).toHaveBeenCalledTimes(1);
            expect(compactionStrategy.shouldCompact).toHaveBeenCalledWith(10_000, {
                contextWindow: 100_000,
            });

            const formattedAfterCompaction = await contextManager.getFormattedMessagesForLLM(
                { mcpManager },
                llmContext
            );
            const formattedJson = JSON.stringify(formattedAfterCompaction.formattedMessages);
            expect(formattedJson).toContain('Compacted test summary');
            expect(formattedJson).not.toContain('Message 1 before summary');
        });
    });

    describe('The message after a stopped reply', () => {
        type StreamEvent = { type: string; [key: string]: unknown };

        /** A reply that streams `events`, then is stopped as the AI SDK ends an aborted stream. */
        function stoppedStream(events: StreamEvent[], controller: AbortController) {
            return {
                fullStream: (async function* () {
                    yield* events;
                    controller.abort();
                    yield { type: 'abort' };
                })(),
            } as unknown as ReturnType<typeof streamText>;
        }

        /** Runs the person's next message and returns the messages that request carried. */
        async function messagesOfNextRequest(text: string): Promise<ModelMessage[]> {
            const before = vi.mocked(streamText).mock.calls.length;
            await contextManager.addUserMessage([{ type: 'text', text }]);
            await createExecutorWithContext(contextManager).execute({ mcpManager }, true);
            expect(vi.mocked(streamText).mock.calls).toHaveLength(before + 1);
            return vi.mocked(streamText).mock.calls[before]?.[0].messages ?? [];
        }

        it('carries the text the person already saw', async () => {
            const controller = new AbortController();
            vi.mocked(streamText).mockImplementationOnce(() =>
                stoppedStream([{ type: 'text-delta', text: 'Once upon a' }], controller)
            );
            await contextManager.addUserMessage([{ type: 'text', text: 'Tell me a story' }]);
            const stopped = await createExecutorWithContext(
                contextManager,
                controller.signal
            ).execute({ mcpManager }, true);
            expect(stopped.finishReason).toBe('cancelled');

            const messages = await messagesOfNextRequest('Go on');

            expect(
                messages.map((message) => message.role).filter((role) => role !== 'system')
            ).toEqual(['user', 'assistant', 'user']);
            expect(
                JSON.stringify(messages.find((message) => message.role === 'assistant'))
            ).toContain('Once upon a');
        });

        it.each(['Go on', 'Do something else: what is 2 + 2?'])(
            'leaves it to the next message whether the old work goes on: %s',
            async (next) => {
                const controller = new AbortController();
                vi.mocked(streamText).mockImplementationOnce(() =>
                    stoppedStream([{ type: 'text-delta', text: 'Once upon a' }], controller)
                );
                await contextManager.addUserMessage([{ type: 'text', text: 'Tell me a story' }]);
                await createExecutorWithContext(contextManager, controller.signal).execute(
                    { mcpManager },
                    true
                );

                const messages = await messagesOfNextRequest(next);

                // The mark closes the old reply, and the person's words come last, unchanged.
                const reply = JSON.stringify(messages.at(-2));
                expect(reply).toContain('Once upon a');
                expect(reply).toContain('Follow the next message.');
                expect(reply).toContain('Only continue this reply if that message asks for it.');
                expect(messages.at(-1)?.role).toBe('user');
                expect(JSON.stringify(messages.at(-1))).toContain(next);
                expect(JSON.stringify(messages.at(-1))).not.toContain('stopped here');
            }
        );

        it('carries the text without the reasoning and the tool call it was writing', async () => {
            const controller = new AbortController();
            vi.mocked(streamText).mockImplementationOnce(() =>
                stoppedStream(
                    [
                        { type: 'reasoning-delta', text: 'Half a thought' },
                        { type: 'text-delta', text: 'Let me look' },
                        {
                            type: 'tool-call',
                            toolCallId: 'call-never-ran',
                            toolName: 'look_up',
                            input: { query: 'weather' },
                        },
                    ],
                    controller
                )
            );
            await contextManager.addUserMessage([{ type: 'text', text: 'Weather?' }]);
            await createExecutorWithContext(contextManager, controller.signal).execute(
                { mcpManager },
                true
            );

            const request = JSON.stringify(await messagesOfNextRequest('Go on'));

            expect(request).toContain('Let me look');
            expect(request).not.toContain('Half a thought');
            expect(request).not.toContain('call-never-ran');
        });

        it('keeps a tool step that finished before the stop', async () => {
            const controller = new AbortController();
            toolManager.addTools([
                defineTool({
                    id: 'look_up',
                    description: 'Looks something up',
                    inputSchema: z.object({ query: z.string() }).strict(),
                    execute: vi.fn().mockResolvedValue({ answer: 'sunny' }),
                }),
            ]);
            vi.mocked(streamText)
                .mockImplementationOnce(
                    () =>
                        createMockStream({
                            finishReason: 'tool-calls',
                            toolCalls: [
                                {
                                    toolCallId: 'call-finished',
                                    toolName: 'look_up',
                                    args: { query: 'weather' },
                                },
                            ],
                        }) as unknown as ReturnType<typeof streamText>
                )
                .mockImplementationOnce(() =>
                    stoppedStream([{ type: 'text-delta', text: 'It is' }], controller)
                );
            await contextManager.addUserMessage([{ type: 'text', text: 'Weather?' }]);
            await createExecutorWithContext(contextManager, controller.signal).execute(
                { mcpManager },
                true
            );

            const request = JSON.stringify(await messagesOfNextRequest('Go on'));

            expect(request).toContain('call-finished');
            expect(request).toContain('sunny');
        });

        it('leaves out a reply cut off by an error', async () => {
            vi.mocked(streamText).mockImplementationOnce(
                () =>
                    ({
                        fullStream: (async function* () {
                            yield { type: 'text-delta', text: 'Cut off by an error' };
                            throw new Error('provider failed');
                        })(),
                    }) as unknown as ReturnType<typeof streamText>
            );
            await contextManager.addUserMessage([{ type: 'text', text: 'Hello' }]);
            await expect(
                createExecutorWithContext(contextManager).execute({ mcpManager }, true)
            ).rejects.toThrow();
            expect(JSON.stringify(await contextManager.getHistory())).toContain(
                'Cut off by an error'
            );

            const request = JSON.stringify(await messagesOfNextRequest('Again'));

            expect(request).not.toContain('Cut off by an error');
        });
    });
});

import { describe, test, expect, vi, beforeEach } from 'vitest';
import { DextoAgent } from './DextoAgent.js';
import type { AgentRuntimeSettings } from './runtime-config.js';
import { LLMConfigSchema } from '../llm/schemas.js';
import { LoggerConfigSchema } from '../logger/index.js';
import { SystemPromptConfigSchema } from '../systemPrompt/schemas.js';
import { SessionConfigSchema } from '../session/schemas.js';
import { PermissionsConfigSchema, ElicitationConfigSchema } from '../tools/schemas.js';
import { ResourcesConfigSchema } from '../resources/schemas.js';
import { PromptsSchema } from '../prompts/schemas.js';
import { ServersConfigSchema } from '../mcp/schemas.js';
import type { AgentServices } from '../utils/service-initializer.js';
import { DextoRuntimeError } from '../errors/DextoRuntimeError.js';
import { ErrorScope, ErrorType } from '../errors/types.js';
import { AgentErrorCode } from './error-codes.js';
import { LLMErrorCode } from '../llm/error-codes.js';
import { createLogger } from '../logger/factory.js';
import { AgentEventBus, type StreamingEvent } from '../events/index.js';
import { InMemoryDextoStores } from '../storage/index.js';
import { InMemoryToolOutputStore } from '../storage/stores/in-memory.js';
import type { Skills } from '../skills/index.js';

// Mock the createAgentServices function
vi.mock('../utils/service-initializer.js', () => ({
    createAgentServices: vi.fn(),
}));

vi.mock('../session/title-generator.js', async (importOriginal) => {
    const actual = (await importOriginal()) as typeof import('../session/title-generator.js');
    return {
        ...actual,
        generateSessionTitle: vi.fn(),
    };
});

// Only the compaction summary call; the rest of the AI SDK is real.
vi.mock('ai', async (importOriginal) => {
    const actual = await importOriginal<typeof import('ai')>();
    return { ...actual, generateText: vi.fn() };
});

import { generateText, type LanguageModel } from 'ai';
import { createAgentServices } from '../utils/service-initializer.js';
import { generateSessionTitle } from '../session/title-generator.js';
import { ReactiveOverflowCompactionStrategy } from '../context/compaction/strategies/reactive-overflow-compaction.js';
import type { InternalMessage } from '../context/types.js';
const mockCreateAgentServices = vi.mocked(createAgentServices);
const mockGenerateSessionTitle = vi.mocked(generateSessionTitle);

function createDeferred<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe('DextoAgent Lifecycle Management', () => {
    let mockValidatedConfig: AgentRuntimeSettings;
    let mockServices: AgentServices;

    const createTestAgent = (settings: AgentRuntimeSettings) => {
        const loggerConfig = LoggerConfigSchema.parse({
            level: 'error',
            transports: [{ type: 'silent' }],
        });
        const agentLogger = createLogger({ config: loggerConfig, agentId: settings.agentId });
        return new DextoAgent({
            ...settings,
            logger: agentLogger,
            stores: new InMemoryDextoStores(),
            tools: [],
            hooks: [],
        });
    };

    beforeEach(() => {
        vi.resetAllMocks();

        mockValidatedConfig = {
            systemPrompt: SystemPromptConfigSchema.parse('You are a helpful assistant'),
            llm: LLMConfigSchema.parse({
                provider: 'openai',
                model: 'gpt-5',
                apiKey: 'test-key',
                maxIterations: 50,
                maxInputTokens: 128000,
            }),
            agentId: 'test-agent',
            mcpServers: ServersConfigSchema.parse({}),
            sessions: SessionConfigSchema.parse({
                maxSessions: 10,
                sessionTTL: 3600,
            }),
            permissions: PermissionsConfigSchema.parse({
                mode: 'full-access',
                timeout: 120000,
            }),
            elicitation: ElicitationConfigSchema.parse({
                enabled: false,
                timeout: 120000,
            }),
            resources: ResourcesConfigSchema.parse([]),
            prompts: PromptsSchema.parse([]),
        };

        const stores = new InMemoryDextoStores();
        vi.spyOn(stores, 'disconnect').mockResolvedValue(undefined);

        mockServices = {
            mcpManager: {
                disconnectAll: vi.fn(),
                initializeFromConfig: vi.fn().mockResolvedValue(undefined),
            } as any,
            toolManager: {
                setTools: vi.fn(),
                registerCoreTools: vi.fn(),
                setToolExecutionContextFactory: vi.fn(),
                buildContributorContext: vi.fn().mockResolvedValue({}),
                initialize: vi.fn().mockResolvedValue(undefined),
            } as any,
            systemPromptManager: {
                build: vi.fn().mockResolvedValue('resolved system prompt'),
            } as any,
            agentEventBus: new AgentEventBus() as any,
            stateManager: {
                getRuntimeConfig: vi.fn().mockReturnValue(mockValidatedConfig),
                getLLMConfig: vi.fn().mockReturnValue(mockValidatedConfig.llm),
                updateLLM: vi.fn(),
            } as any,
            sessionManager: {
                cleanup: vi.fn(),
                init: vi.fn().mockResolvedValue(undefined),
                getSession: vi.fn().mockResolvedValue(undefined),
                getSessionMetadata: vi.fn().mockResolvedValue(undefined),
                setSessionTitle: vi.fn().mockResolvedValue(undefined),
                createSession: vi.fn().mockResolvedValue({ id: 'test-session' }),
                incrementMessageCount: vi.fn().mockResolvedValue(undefined),
                switchLLMForSpecificSession: vi.fn().mockResolvedValue(undefined),
                switchLLMForAllSessions: vi.fn().mockResolvedValue(undefined),
            } as any,
            workspaceManager: {
                setWorkspace: vi.fn(),
                getWorkspace: vi.fn(),
                listWorkspaces: vi.fn(),
            } as any,
            searchService: {} as any,
            stores,
            toolOutputStore: new InMemoryToolOutputStore(),
            resourceManager: {} as any,
            approvalManager: {
                requestToolApproval: vi.fn(),
                requestElicitation: vi.fn(),
                cancelApproval: vi.fn(),
                cancelAllApprovals: vi.fn(),
                hasHandler: vi.fn().mockReturnValue(false),
            } as any,
            memoryManager: {} as any,
            hookManager: {
                cleanup: vi.fn(),
            } as any,
        };

        mockCreateAgentServices.mockResolvedValue(mockServices);
        mockGenerateSessionTitle.mockResolvedValue({ title: 'Generated title' });

        // Set up default behaviors for mock functions that will be overridden in tests
        (mockServices.sessionManager.cleanup as any).mockResolvedValue(undefined);
        (mockServices.mcpManager.disconnectAll as any).mockResolvedValue(undefined);
        (mockServices.stores.disconnect as any).mockResolvedValue(undefined);
    });

    describe('Constructor Patterns', () => {
        test('should create agent with config (new pattern)', () => {
            const agent = createTestAgent(mockValidatedConfig);

            expect(agent.isStarted()).toBe(false);
            expect(agent.isStopped()).toBe(false);
        });
    });

    describe('Context Stats', () => {
        test.each([
            ['summary-1', true],
            [null, false],
        ])(
            'reports hasSummary from the model history load (summary %s) without the full chat',
            async (summaryMessageId, hasSummary) => {
                const agent = createTestAgent(mockValidatedConfig);
                const modelHistory = {
                    messages: [],
                    stats: { returnedMessages: 0, skippedPreSummaryMessages: 4, summaryMessageId },
                };
                const contextManager = {
                    loadModelHistory: vi.fn().mockResolvedValue(modelHistory),
                    getHistory: vi.fn(),
                    getMaxInputTokens: vi.fn().mockReturnValue(128000),
                    getContextTokenEstimate: vi.fn().mockResolvedValue({
                        estimated: 10,
                        actual: null,
                        breakdown: {
                            systemPrompt: 5,
                            tools: { total: 0, perTool: [] },
                            messages: 5,
                        },
                        stats: {
                            originalMessageCount: 4,
                            filteredMessageCount: 0,
                            prunedToolCount: 0,
                        },
                    }),
                };
                mockServices.sessionManager.getSession = vi.fn().mockResolvedValue({
                    getContextManager: () => contextManager,
                    getLLMService: () => ({ getEnabledTools: vi.fn().mockResolvedValue({}) }),
                });

                await agent.start();
                const stats = await agent.getContextStats('test-session');

                expect(stats.hasSummary).toBe(hasSummary);
                expect(contextManager.loadModelHistory).toHaveBeenCalledTimes(1);
                expect(contextManager.getContextTokenEstimate).toHaveBeenCalledWith(
                    {},
                    {},
                    modelHistory
                );
                expect(contextManager.getHistory).not.toHaveBeenCalled();
            }
        );
    });

    describe('Manual Compaction', () => {
        const sessionId = 'test-session';

        function setUpManualCompaction(summary: string) {
            const agent = createTestAgent(mockValidatedConfig);
            const conversation = new InMemoryDextoStores().getStore('conversation');
            vi.mocked(generateText).mockResolvedValue({
                text: `<session_compaction>${summary}</session_compaction>`,
            } as Awaited<ReturnType<typeof generateText>>);
            let nextId = 0;
            const contextManager = {
                getHistory: vi.fn(() => conversation.listMessages({ sessionId })),
                addMessage: (message: InternalMessage) =>
                    conversation.saveMessage({
                        sessionId,
                        message: { ...message, id: message.id ?? `summary-${nextId++}` },
                    }),
                resetActualTokenTracking: vi.fn(),
                getContextTokenEstimate: vi.fn().mockResolvedValue({
                    estimated: 10,
                    stats: { filteredMessageCount: 0 },
                }),
            };
            const logger = createLogger({
                config: LoggerConfigSchema.parse({
                    level: 'error',
                    transports: [{ type: 'silent' }],
                }),
                agentId: 'test-agent',
            });
            mockServices.sessionManager.getSession = vi.fn().mockResolvedValue({
                logger,
                getContextManager: () => contextManager,
                getLLMService: () => ({
                    getCompactionStrategy: () => new ReactiveOverflowCompactionStrategy({}),
                    getEnabledTools: vi.fn().mockResolvedValue({}),
                    getLanguageModel: () => ({ modelId: 'test-model' }) as unknown as LanguageModel,
                }),
            });
            async function addTurns(from: number, to: number) {
                for (let i = from; i < to; i++) {
                    for (const [role, text] of [
                        ['user', `Question ${i}`],
                        ['assistant', `Answer ${i}`],
                    ] as const) {
                        await conversation.saveMessage({
                            sessionId,
                            message: {
                                id: text,
                                role,
                                content: [{ type: 'text', text }],
                                ...(role === 'assistant' && {
                                    assistantOutput: { status: 'complete' },
                                }),
                            } as InternalMessage,
                        });
                    }
                }
            }
            async function modelHistoryIds() {
                const { messages } = await conversation.loadModelHistory({ sessionId });
                return messages.map((message) => message.id);
            }
            return { agent, conversation, contextManager, addTurns, modelHistoryIds };
        }

        test('a manual re-compaction keeps exactly the turns it preserved', async () => {
            // Manual compaction reads the full history, so its count indexes that history,
            // while overflow compaction counts over the model history. Both record the first
            // preserved message, and the model history cuts there.
            const { agent, conversation, contextManager, addTurns, modelHistoryIds } =
                setUpManualCompaction('Manual summary');

            await agent.start();
            await addTurns(0, 10);
            await agent.compactContext(sessionId);
            expect(await modelHistoryIds()).toEqual([
                'summary-0',
                'Question 8',
                'Answer 8',
                'Question 9',
                'Answer 9',
            ]);

            await addTurns(10, 20);
            await agent.compactContext(sessionId);

            const history = await conversation.listMessages({ sessionId });
            const summary = history.find((message) => message.id === 'summary-1');
            expect(summary?.metadata).toMatchObject({
                isRecompaction: true,
                firstPreservedMessageId: 'Question 18',
            });
            expect(contextManager.getHistory).toHaveBeenCalledTimes(2);
            expect(await modelHistoryIds()).toEqual([
                'summary-1',
                'Question 18',
                'Answer 18',
                'Question 19',
                'Answer 19',
            ]);
        });

        test('keeps a short chat when its summary would not shrink the context', async () => {
            // Three short turns: the summary of the first is longer than the turn it replaces.
            const { agent, conversation, addTurns } = setUpManualCompaction(
                'The user asked an opening question and got a short answer. '.repeat(5)
            );

            await agent.start();
            await addTurns(0, 3);
            const before = await conversation.listMessages({ sessionId });

            expect(await agent.compactContext(sessionId)).toBeNull();
            expect(await conversation.listMessages({ sessionId })).toEqual(before);
        });

        test('counts a pruned tool result as its placeholder when checking the summary shrinks the context', async () => {
            // The stored tool result is large, but the model sees only its placeholder, so the
            // summary would grow the model's context.
            const { agent, conversation, addTurns } = setUpManualCompaction(
                'The user asked to read a file and the assistant read it. '.repeat(5)
            );
            const messages: InternalMessage[] = [
                { id: 'Question 0', role: 'user', content: [{ type: 'text', text: 'Read it' }] },
                {
                    id: 'Call 0',
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [],
                    toolCalls: [
                        {
                            id: 'call-0',
                            type: 'function',
                            function: { name: 'read_file', arguments: '{}' },
                        },
                    ],
                },
                {
                    id: 'Result 0',
                    role: 'tool',
                    toolCallId: 'call-0',
                    name: 'read_file',
                    content: [{ type: 'text', text: 'file contents '.repeat(500) }],
                    compactedAt: 1,
                },
                {
                    id: 'Answer 0',
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Done' }],
                },
            ];

            await agent.start();
            for (const message of messages) {
                await conversation.saveMessage({ sessionId, message });
            }
            await addTurns(1, 3);
            const before = await conversation.listMessages({ sessionId });

            expect(await agent.compactContext(sessionId)).toBeNull();
            expect(await conversation.listMessages({ sessionId })).toEqual(before);
        });
    });

    describe('Prompt Inspection', () => {
        test('should include session context when getting a session system prompt', async () => {
            const agent = createTestAgent(mockValidatedConfig);

            await agent.start();
            await expect(agent.getSystemPrompt('session-123')).resolves.toBe(
                'resolved system prompt'
            );

            expect(mockServices.toolManager.buildContributorContext).toHaveBeenCalledWith({
                sessionId: 'session-123',
            });
            expect(mockServices.systemPromptManager.build).toHaveBeenCalledWith({});
        });

        test('should reject empty session ids when getting a session system prompt', async () => {
            const agent = createTestAgent(mockValidatedConfig);

            await agent.start();

            await expect(
                Promise.resolve(Reflect.apply(agent.getSystemPrompt, agent, ['']))
            ).rejects.toMatchObject({
                code: AgentErrorCode.API_VALIDATION_ERROR,
                scope: ErrorScope.AGENT,
                type: ErrorType.USER,
            });
            expect(mockServices.toolManager.buildContributorContext).not.toHaveBeenCalled();
        });
    });

    describe('Session Title Generation', () => {
        test('passes languageModelFactory overrides to title generation', async () => {
            const languageModelFactory = vi.fn();
            const agent = new DextoAgent({
                ...mockValidatedConfig,
                logger: createLogger({
                    config: LoggerConfigSchema.parse({
                        level: 'error',
                        transports: [{ type: 'silent' }],
                    }),
                    agentId: mockValidatedConfig.agentId,
                }),
                stores: new InMemoryDextoStores(),
                tools: [],
                hooks: [],
                overrides: {
                    languageModelFactory,
                },
            });

            (mockServices.sessionManager.getSessionMetadata as any).mockResolvedValue({
                createdAt: Date.now(),
                lastActivity: Date.now(),
                messageCount: 1,
            });
            (mockServices.sessionManager.getSession as any).mockResolvedValue({
                getHistory: vi.fn().mockResolvedValue([
                    {
                        role: 'user',
                        content: 'Need a title for this session',
                    },
                ]),
            });
            mockGenerateSessionTitle.mockResolvedValueOnce({
                title: 'Generated title',
                usage: {
                    inputTokens: 9,
                    outputTokens: 2,
                    totalTokens: 11,
                },
            });

            await agent.start();

            await expect(agent.generateSessionTitleDetails('session-123')).resolves.toEqual({
                source: 'llm',
                tokenUsage: {
                    inputTokens: 9,
                    outputTokens: 2,
                    totalTokens: 11,
                },
                title: 'Generated title',
            });
            await expect(agent.generateSessionTitle('session-123')).resolves.toBe(
                'Generated title'
            );
            expect(mockGenerateSessionTitle).toHaveBeenCalledWith(
                mockValidatedConfig.llm,
                'Need a title for this session',
                expect.anything(), // logger instance
                expect.objectContaining({
                    languageModelFactory,
                    providerContext: expect.objectContaining({
                        sessionId: 'session-123',
                        authResolver: null,
                        llmRegistry: expect.anything(),
                    }),
                })
            );
        });

        test('reports heuristic title provenance when LLM title generation fails', async () => {
            const agent = createTestAgent(mockValidatedConfig);

            (mockServices.sessionManager.getSessionMetadata as any).mockResolvedValue({
                createdAt: Date.now(),
                lastActivity: Date.now(),
                messageCount: 1,
            });
            (mockServices.sessionManager.getSession as any).mockResolvedValue({
                getHistory: vi.fn().mockResolvedValue([
                    {
                        role: 'user',
                        content: 'summarize cloudflare storage adapter decisions',
                    },
                ]),
            });
            mockGenerateSessionTitle.mockResolvedValueOnce({
                error: 'LLM returned empty title',
            });

            await agent.start();

            await expect(agent.generateSessionTitleDetails('session-123')).resolves.toEqual({
                reason: 'LLM returned empty title',
                source: 'heuristic',
                title: 'Summarize cloudflare storage adapter decisions',
            });
            expect(mockServices.sessionManager.setSessionTitle).toHaveBeenCalledWith(
                'session-123',
                'Summarize cloudflare storage adapter decisions',
                { ifUnsetOnly: true }
            );
        });
    });

    describe('start() Method', () => {
        test('should start successfully with valid config', async () => {
            const agent = createTestAgent(mockValidatedConfig);

            await agent.start();

            expect(agent.isStarted()).toBe(true);
            expect(agent.isStopped()).toBe(false);
            expect(mockCreateAgentServices).toHaveBeenCalledWith(
                mockValidatedConfig,
                expect.anything(), // logger instance
                expect.anything(), // eventBus instance
                expect.any(Object),
                null,
                expect.anything() // model registry
            );
        });

        test('should expose host runtime IDs through tool execution context', async () => {
            const hostRuntime = {
                ids: {
                    runId: 'run-1',
                    attemptId: 'attempt-1',
                },
            };
            const agent = createTestAgent(mockValidatedConfig);

            await agent.start();

            const setFactoryMock = vi.mocked(
                mockServices.toolManager.setToolExecutionContextFactory
            );
            const factory = setFactoryMock.mock.calls[0]?.[0];
            expect(factory).toBeDefined();

            const context = factory?.({
                sessionId: 'session-1',
                runContext: {
                    sessionId: 'session-1',
                    hostRuntime,
                    telemetryContext: {} as any,
                },
                logger: createLogger({
                    config: LoggerConfigSchema.parse({
                        level: 'error',
                        transports: [{ type: 'silent' }],
                    }),
                    agentId: 'test-agent',
                }),
            });

            expect(context).toMatchObject({
                sessionId: 'session-1',
                hostRuntime,
            });
        });

        test('should rebind workspace-aware Skills when the active workspace changes', async () => {
            const setWorkspaceRoot = vi.fn();
            const skills: Skills & { setWorkspaceRoot: typeof setWorkspaceRoot } = {
                list: vi.fn().mockResolvedValue([]),
                load: vi.fn().mockResolvedValue(null),
                readFile: vi.fn().mockResolvedValue(''),
                setWorkspaceRoot,
            };
            const initialWorkspace = {
                id: 'workspace-1',
                path: '/workspaces/active',
                createdAt: 1,
                lastActiveAt: 1,
            };
            mockServices.workspaceManager.getWorkspace = vi.fn(async () => initialWorkspace);

            const agent = new DextoAgent({
                ...mockValidatedConfig,
                logger: createLogger({
                    config: LoggerConfigSchema.parse({
                        level: 'error',
                        transports: [{ type: 'silent' }],
                    }),
                    agentId: mockValidatedConfig.agentId,
                }),
                stores: new InMemoryDextoStores(),
                tools: [],
                hooks: [],
                skills,
            });

            await agent.start();

            expect(setWorkspaceRoot).toHaveBeenCalledWith('/workspaces/active');

            const eventBus = mockCreateAgentServices.mock.calls[0]?.[2];
            expect(eventBus).toBeDefined();
            eventBus?.emit('workspace:changed', {
                workspace: { ...initialWorkspace, path: '/workspaces/next' },
            });
            eventBus?.emit('workspace:changed', { workspace: null });

            expect(setWorkspaceRoot).toHaveBeenNthCalledWith(2, '/workspaces/next');
            expect(setWorkspaceRoot).toHaveBeenNthCalledWith(3, undefined);
        });

        test('should reset workspace-aware Skills when no workspace is persisted', async () => {
            const setWorkspaceRoot = vi.fn();
            const skills: Skills & { setWorkspaceRoot: typeof setWorkspaceRoot } = {
                list: vi.fn().mockResolvedValue([]),
                load: vi.fn().mockResolvedValue(null),
                readFile: vi.fn().mockResolvedValue(''),
                setWorkspaceRoot,
            };
            const agent = new DextoAgent({
                ...mockValidatedConfig,
                logger: createLogger({
                    config: LoggerConfigSchema.parse({
                        level: 'error',
                        transports: [{ type: 'silent' }],
                    }),
                    agentId: mockValidatedConfig.agentId,
                }),
                stores: new InMemoryDextoStores(),
                tools: [],
                hooks: [],
                skills,
            });

            await agent.start();

            expect(setWorkspaceRoot).toHaveBeenCalledWith(undefined);
        });

        test('should start with per-server connection modes in config', async () => {
            const validatedConfigWithServerModes: AgentRuntimeSettings = {
                ...mockValidatedConfig,
                mcpServers: ServersConfigSchema.parse({
                    filesystem: {
                        type: 'stdio' as const,
                        command: 'npx',
                        args: ['@modelcontextprotocol/server-filesystem', '.'],
                        env: {},
                        timeout: 30000,
                        connectionMode: 'strict' as const,
                    },
                }),
            };
            const agent = createTestAgent(validatedConfigWithServerModes);

            await agent.start();

            expect(mockCreateAgentServices).toHaveBeenCalledWith(
                validatedConfigWithServerModes,
                expect.anything(), // logger instance
                expect.anything(), // eventBus instance
                expect.any(Object),
                null,
                expect.anything() // model registry
            );
        });

        test('should pass a telemetry bootstrap override through service initialization', async () => {
            const telemetryBootstrap = vi.fn();
            const loggerConfig = LoggerConfigSchema.parse({
                level: 'error',
                transports: [{ type: 'silent' }],
            });
            const agentLogger = createLogger({
                config: loggerConfig,
                agentId: mockValidatedConfig.agentId,
            });
            const agent = new DextoAgent({
                ...mockValidatedConfig,
                logger: agentLogger,
                stores: new InMemoryDextoStores(),
                tools: [],
                hooks: [],
                overrides: {
                    telemetryBootstrap,
                },
            });

            await agent.start();

            expect(mockCreateAgentServices).toHaveBeenCalledWith(
                mockValidatedConfig,
                expect.anything(),
                expect.anything(),
                expect.objectContaining({
                    telemetryBootstrap,
                }),
                null,
                expect.anything() // model registry
            );
        });

        test('should throw error when starting twice', async () => {
            const agent = createTestAgent(mockValidatedConfig);

            await agent.start();

            await expect(agent.start()).rejects.toThrow(
                expect.objectContaining({
                    code: AgentErrorCode.ALREADY_STARTED,
                    scope: ErrorScope.AGENT,
                    type: ErrorType.USER,
                })
            );
        });

        test('should handle start failure gracefully', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            mockCreateAgentServices.mockRejectedValue(new Error('Service initialization failed'));

            await expect(agent.start()).rejects.toThrow('Service initialization failed');
            expect(agent.isStarted()).toBe(false);
        });
    });

    describe('stop() Method', () => {
        test('should stop successfully after start', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            await agent.start();

            await agent.stop();

            expect(agent.isStarted()).toBe(false);
            expect(agent.isStopped()).toBe(true);
            expect(mockServices.sessionManager.cleanup).toHaveBeenCalled();
            expect(mockServices.mcpManager.disconnectAll).toHaveBeenCalled();
            expect(mockServices.stores.disconnect).toHaveBeenCalled();
        });

        test('should throw error when stopping before start', async () => {
            const agent = createTestAgent(mockValidatedConfig);

            await expect(agent.stop()).rejects.toThrow(
                expect.objectContaining({
                    code: AgentErrorCode.NOT_STARTED,
                    scope: ErrorScope.AGENT,
                    type: ErrorType.USER,
                })
            );
        });

        test('should warn when stopping twice but not throw', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            await agent.start();
            await agent.stop();

            // Second stop should not throw but should warn
            await expect(agent.stop()).resolves.toBeUndefined();
        });

        test('should handle partial cleanup failures gracefully', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            await agent.start();

            // Make session cleanup fail
            (mockServices.sessionManager.cleanup as any).mockRejectedValue(
                new Error('Session cleanup failed')
            );

            // Should not throw, but should still mark as stopped
            await expect(agent.stop()).resolves.toBeUndefined();
            expect(agent.isStopped()).toBe(true);

            // Should still try to clean other services
            expect(mockServices.mcpManager.disconnectAll).toHaveBeenCalled();
            expect(mockServices.stores.disconnect).toHaveBeenCalled();
        });
    });

    describe('Method Access Control', () => {
        const testMethods = [
            { name: 'run', args: ['test message'] },
            { name: 'createSession', args: [] },
            { name: 'getSession', args: ['session-id'] },
            { name: 'listSessions', args: [] },
            { name: 'deleteSession', args: ['session-id'] },
            { name: 'resetConversation', args: [] },
            { name: 'getCurrentLLMConfig', args: [] },
            { name: 'switchLLM', args: [{ model: 'gpt-5' }] },
            { name: 'addMcpServer', args: ['test', { type: 'stdio', command: 'test' }] },
            { name: 'getAllMcpTools', args: [] },
            { name: 'getSessionSystemPromptContributors', args: ['session-id'] },
            {
                name: 'upsertSessionSystemPromptContributor',
                args: ['session-id', { id: 'peer-origin', priority: 0, content: 'test' }],
            },
            { name: 'removeSessionSystemPromptContributor', args: ['session-id', 'peer-origin'] },
        ];

        test.each(testMethods)('$name should throw before start()', async ({ name, args }) => {
            const agent = createTestAgent(mockValidatedConfig);

            let thrownError: DextoRuntimeError | undefined;
            try {
                const method = agent[name as keyof DextoAgent] as Function;
                await method.apply(agent, args);
            } catch (error) {
                thrownError = error as DextoRuntimeError;
            }

            expect(thrownError).toBeDefined();
            expect(thrownError).toMatchObject({
                code: AgentErrorCode.NOT_STARTED,
                scope: ErrorScope.AGENT,
                type: ErrorType.USER,
            });
        });

        test.each(testMethods)('$name should throw after stop()', async ({ name, args }) => {
            const agent = createTestAgent(mockValidatedConfig);
            await agent.start();
            await agent.stop();

            let thrownError: DextoRuntimeError | undefined;
            try {
                const method = agent[name as keyof DextoAgent] as Function;
                await method.apply(agent, args);
            } catch (error) {
                thrownError = error as DextoRuntimeError;
            }

            expect(thrownError).toBeDefined();
            expect(thrownError).toMatchObject({
                code: AgentErrorCode.STOPPED,
                scope: ErrorScope.AGENT,
                type: ErrorType.USER,
            });
        });

        test('isStarted and isStopped should work without start() (read-only)', () => {
            const agent = createTestAgent(mockValidatedConfig);

            expect(() => agent.isStarted()).not.toThrow();
            expect(() => agent.isStopped()).not.toThrow();
        });

        test('switchLLM should not update runtime state when the target session is missing', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            await agent.start();

            const updateLLM = mockServices.stateManager.updateLLM as ReturnType<typeof vi.fn>;
            const getSession = mockServices.sessionManager.getSession as ReturnType<typeof vi.fn>;
            const switchLLMForSpecificSession = mockServices.sessionManager
                .switchLLMForSpecificSession as ReturnType<typeof vi.fn>;

            getSession.mockResolvedValue(undefined);

            await expect(
                agent.switchLLM({ model: 'gpt-5-nano' }, 'missing-session')
            ).rejects.toBeInstanceOf(DextoRuntimeError);
            expect(updateLLM).not.toHaveBeenCalled();
            expect(switchLLMForSpecificSession).not.toHaveBeenCalled();
        });

        test('switchLLM should reject empty session ids instead of falling back to global state', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            await agent.start();

            const updateLLM = mockServices.stateManager.updateLLM as ReturnType<typeof vi.fn>;
            const getSession = mockServices.sessionManager.getSession as ReturnType<typeof vi.fn>;
            const switchLLMForSpecificSession = mockServices.sessionManager
                .switchLLMForSpecificSession as ReturnType<typeof vi.fn>;
            const switchLLMForAllSessions = mockServices.sessionManager
                .switchLLMForAllSessions as ReturnType<typeof vi.fn>;

            await expect(agent.switchLLM({ model: 'gpt-5-nano' }, '')).rejects.toMatchObject({
                code: AgentErrorCode.API_VALIDATION_ERROR,
                scope: ErrorScope.AGENT,
                type: ErrorType.USER,
            });

            expect(updateLLM).not.toHaveBeenCalled();
            expect(getSession).not.toHaveBeenCalled();
            expect(switchLLMForSpecificSession).not.toHaveBeenCalled();
            expect(switchLLMForAllSessions).not.toHaveBeenCalled();
        });
    });

    describe('Session Auto-Approve Tools Cleanup (Memory Leak Fix)', () => {
        test('endSession should call clearSessionAutoApproveTools', async () => {
            const agent = createTestAgent(mockValidatedConfig);

            // Add clearSessionAutoApproveTools mock to toolManager
            mockServices.toolManager.clearSessionAutoApproveTools = vi.fn();
            mockServices.sessionManager.endSession = vi.fn().mockResolvedValue(undefined);

            await agent.start();

            await agent.endSession('test-session-123');

            expect(mockServices.toolManager.clearSessionAutoApproveTools).toHaveBeenCalledWith(
                'test-session-123'
            );
            expect(mockServices.sessionManager.endSession).toHaveBeenCalledWith('test-session-123');
        });

        test('deleteSession should call clearSessionAutoApproveTools', async () => {
            const agent = createTestAgent(mockValidatedConfig);

            // Add clearSessionAutoApproveTools mock to toolManager
            mockServices.toolManager.clearSessionAutoApproveTools = vi.fn();
            mockServices.sessionManager.deleteSession = vi.fn().mockResolvedValue(undefined);

            await agent.start();

            await agent.deleteSession('test-session-456');

            expect(mockServices.toolManager.clearSessionAutoApproveTools).toHaveBeenCalledWith(
                'test-session-456'
            );
            expect(mockServices.sessionManager.deleteSession).toHaveBeenCalledWith(
                'test-session-456'
            );
        });

        test('deleteSession tells listeners the session is gone, once it is', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            mockServices.toolManager.clearSessionAutoApproveTools = vi.fn();
            mockServices.sessionManager.deleteSession = vi.fn().mockResolvedValue(undefined);
            await agent.start();
            const deleted: string[] = [];
            agent.on('session:deleted', ({ sessionId }) => deleted.push(sessionId));

            await agent.deleteSession('test-session-789');

            expect(deleted).toEqual(['test-session-789']);
        });

        test('deleteSession tells no one when the delete fails', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            mockServices.toolManager.clearSessionAutoApproveTools = vi.fn();
            mockServices.sessionManager.deleteSession = vi
                .fn()
                .mockRejectedValue(new Error('storage down'));
            await agent.start();
            const deleted: string[] = [];
            agent.on('session:deleted', ({ sessionId }) => deleted.push(sessionId));

            await expect(agent.deleteSession('test-session-790')).rejects.toThrow('storage down');

            expect(deleted).toEqual([]);
        });

        test('clearSessionAutoApproveTools should be called before session cleanup', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const callOrder: string[] = [];

            mockServices.toolManager.clearSessionAutoApproveTools = vi.fn(() => {
                callOrder.push('clearSessionAutoApproveTools');
            });
            mockServices.sessionManager.endSession = vi.fn().mockImplementation(() => {
                callOrder.push('endSession');
                return Promise.resolve();
            });

            await agent.start();
            await agent.endSession('test-session');

            expect(callOrder).toEqual(['clearSessionAutoApproveTools', 'endSession']);
        });
    });

    describe('Stream Error Lifecycle', () => {
        test('passes an explicit run context to session.stream', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const executionContext = {
                ids: {
                    runId: 'run-1',
                    attemptId: 'attempt-1',
                },
            };
            const sessionStream = vi.fn().mockImplementation(async () => {
                agent.emit('run:complete', {
                    sessionId: 'test-session',
                    finishReason: 'stop',
                    stepCount: 0,
                    durationMs: 1,
                });
                return { text: 'ok' };
            });
            mockServices.sessionManager.getSession = vi.fn().mockResolvedValue({
                id: 'test-session',
                stream: sessionStream,
            });

            await agent.start();

            const events: StreamingEvent[] = [];
            for await (const event of await agent.stream('hello', 'test-session', {
                executionContext,
            })) {
                events.push(event);
            }

            expect(events).toEqual([
                {
                    name: 'run:complete',
                    sessionId: 'test-session',
                    finishReason: 'stop',
                    stepCount: 0,
                    durationMs: 1,
                },
            ]);
            expect(sessionStream).toHaveBeenCalledWith(
                [{ type: 'text', text: 'hello' }],
                expect.objectContaining({
                    runContext: expect.objectContaining({
                        sessionId: 'test-session',
                        hostRuntime: executionContext,
                    }),
                })
            );
            expect(mockServices.sessionManager).not.toHaveProperty('withExecutionContext');
        });

        test('streams blocked interactions before terminal completion', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const sessionStream = vi.fn().mockImplementation(async () => {
                agent.emit('interaction:blocked', {
                    sessionId: 'test-session',
                    content: 'Error: blocked by policy',
                    provider: 'openai',
                    model: 'gpt-4',
                    messageId: 'blocked-msg',
                });
                agent.emit('run:complete', {
                    sessionId: 'test-session',
                    finishReason: 'stop',
                    stepCount: 0,
                    durationMs: 0,
                });
                return { text: 'blocked by policy' };
            });
            mockServices.sessionManager.getSession = vi.fn().mockResolvedValue({
                id: 'test-session',
                stream: sessionStream,
            });

            await agent.start();

            const events: StreamingEvent[] = [];
            for await (const event of await agent.stream('blocked prompt', 'test-session')) {
                events.push(event);
            }

            expect(events).toEqual([
                {
                    name: 'interaction:blocked',
                    sessionId: 'test-session',
                    content: 'Error: blocked by policy',
                    provider: 'openai',
                    model: 'gpt-4',
                    messageId: 'blocked-msg',
                },
                {
                    name: 'run:complete',
                    sessionId: 'test-session',
                    finishReason: 'stop',
                    stepCount: 0,
                    durationMs: 0,
                },
            ]);
        });

        test('generate correlates tool calls and results by required call id', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const sessionStream = vi.fn().mockImplementation(async () => {
                agent.emit('llm:tool-call', {
                    sessionId: 'test-session',
                    toolName: 'read_file',
                    args: { path: 'README.md' },
                    callId: 'call-readme',
                });
                agent.emit('llm:tool-result', {
                    sessionId: 'test-session',
                    toolName: 'read_file',
                    callId: 'call-readme',
                    success: true,
                    sanitized: {
                        content: [{ type: 'text', text: 'README contents' }],
                        meta: {
                            toolName: 'read_file',
                            toolCallId: 'call-readme',
                            success: true,
                        },
                    },
                });
                agent.emit('llm:response', {
                    sessionId: 'test-session',
                    content: 'Done',
                    provider: 'openai',
                    model: 'gpt-4',
                    finishReason: 'stop',
                    tokenUsage: {
                        inputTokens: 1,
                        outputTokens: 1,
                        totalTokens: 2,
                        cacheReadTokens: 0,
                        cacheWriteTokens: 0,
                    },
                });
                agent.emit('run:complete', {
                    sessionId: 'test-session',
                    finishReason: 'stop',
                    stepCount: 1,
                    durationMs: 1,
                });
                return { text: 'Done' };
            });
            mockServices.sessionManager.getSession = vi.fn().mockResolvedValue({
                id: 'test-session',
                stream: sessionStream,
            });

            await agent.start();

            await expect(agent.generate('read the readme', 'test-session')).resolves.toMatchObject({
                content: 'Done',
                toolCalls: [
                    {
                        toolName: 'read_file',
                        args: { path: 'README.md' },
                        callId: 'call-readme',
                        result: {
                            success: true,
                            data: {
                                content: [{ type: 'text', text: 'README contents' }],
                                meta: {
                                    toolName: 'read_file',
                                    toolCallId: 'call-readme',
                                    success: true,
                                },
                            },
                        },
                    },
                ],
            });
        });

        test('should reject invalid execution context as a typed API validation error', async () => {
            const agent = createTestAgent(mockValidatedConfig);

            await agent.start();

            await expect(
                agent.stream('hello', 'test-session', {
                    executionContext: {
                        ids: {
                            'invalid+key': 'run-1',
                        },
                    },
                })
            ).rejects.toMatchObject({
                code: AgentErrorCode.API_VALIDATION_ERROR,
                scope: ErrorScope.AGENT,
                type: ErrorType.USER,
            });

            expect(mockServices.sessionManager.getSession).not.toHaveBeenCalled();
        });

        test('should clear the active stream controller when preflight rejects', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const sessionStream = vi.fn().mockImplementation(async () => {
                agent.emit('run:complete', {
                    sessionId: 'test-session',
                    finishReason: 'stop',
                    stepCount: 0,
                    durationMs: 1,
                });
                return { text: 'ok' };
            });
            const busySession = {
                id: 'test-session',
                isBusy: vi.fn().mockReturnValue(true),
            };
            let getSessionCallCount = 0;

            mockServices.sessionManager.getSession = vi.fn().mockImplementation(async () => {
                getSessionCallCount += 1;
                if (getSessionCallCount === 1) {
                    return busySession;
                }
                return undefined;
            });
            mockServices.sessionManager.createSession = vi.fn().mockResolvedValue({
                id: 'test-session',
                stream: sessionStream,
            });

            await agent.start();

            await expect(agent.stream('hello', 'test-session')).rejects.toMatchObject({
                code: AgentErrorCode.SESSION_BUSY,
                scope: ErrorScope.AGENT,
                type: ErrorType.CONFLICT,
            });

            const events: StreamingEvent[] = [];
            for await (const event of await agent.stream('again', 'test-session')) {
                events.push(event);
            }

            expect(events).toEqual([
                {
                    name: 'run:complete',
                    sessionId: 'test-session',
                    finishReason: 'stop',
                    stepCount: 0,
                    durationMs: 1,
                },
            ]);
            expect(sessionStream).toHaveBeenCalledTimes(1);
        });

        test('should reject overlapping stream calls for the same session', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const deferred = createDeferred<void>();
            const session = {
                id: 'test-session',
                stream: vi.fn().mockImplementation(async () => await deferred.promise),
                isBusy: vi.fn().mockReturnValue(true),
            };
            let getSessionCallCount = 0;

            mockServices.sessionManager.getSession = vi.fn().mockImplementation(async () => {
                getSessionCallCount += 1;
                return getSessionCallCount === 1 ? undefined : session;
            });

            await agent.start();

            const iterator = await agent.stream('hello', 'test-session');

            await expect(agent.stream('again', 'test-session')).rejects.toMatchObject({
                code: AgentErrorCode.SESSION_BUSY,
                scope: ErrorScope.AGENT,
                type: ErrorType.CONFLICT,
            });

            await iterator.return?.();
            deferred.resolve();
            await Promise.resolve();
        });

        test('ends the iterator when session.stream settles without a run:complete event', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const sessionStream = vi.fn().mockResolvedValue({ text: '' });
            mockServices.sessionManager.getSession = vi.fn().mockResolvedValue({
                id: 'test-session',
                stream: sessionStream,
                isBusy: vi.fn().mockReturnValue(false),
            });

            await agent.start();

            const cancel = new AbortController();
            const disconnect = new AbortController();
            cancel.abort();
            const drain = async (message: string) => {
                const events: StreamingEvent[] = [];
                for await (const event of await agent.stream(message, 'test-session', {
                    signal: cancel.signal,
                    disconnectSignal: disconnect.signal,
                })) {
                    events.push(event);
                }
                return events;
            };

            await expect(drain('hello')).resolves.toEqual([]);
            await expect(drain('again')).resolves.toEqual([]);
            expect(sessionStream).toHaveBeenCalledTimes(2);
        });

        test('should reject a new stream after disconnect when the session is still busy', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const deferred = createDeferred<void>();
            const session = {
                id: 'test-session',
                stream: vi.fn().mockImplementation(async () => await deferred.promise),
                isBusy: vi.fn().mockReturnValue(true),
            };
            let getSessionCallCount = 0;

            mockServices.sessionManager.getSession = vi.fn().mockImplementation(async () => {
                getSessionCallCount += 1;
                return getSessionCallCount === 1 ? undefined : session;
            });

            await agent.start();

            const iterator = await agent.stream('hello', 'test-session');
            await iterator.return?.();

            await expect(agent.stream('again', 'test-session')).rejects.toMatchObject({
                code: AgentErrorCode.SESSION_BUSY,
                scope: ErrorScope.AGENT,
                type: ErrorType.CONFLICT,
            });

            deferred.resolve();
            await Promise.resolve();
        });

        test('should prefer the terminal fatal event emitted on the agent bus over a fallback run_failed error', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const mappedError = new DextoRuntimeError(
                LLMErrorCode.INSUFFICIENT_CREDITS,
                ErrorScope.LLM,
                ErrorType.USER,
                'Insufficient Dexto credits. Balance: $0.00',
                { balance: 0 },
                'Run `dexto billing` to check your balance'
            );
            const sessionStream = vi.fn().mockImplementation(async () => {
                agent.emit('llm:error', {
                    sessionId: 'test-session',
                    error: mappedError,
                    recoverable: false,
                    context: 'TurnExecutor',
                });
                agent.emit('run:complete', {
                    sessionId: 'test-session',
                    finishReason: 'error',
                    stepCount: 0,
                    durationMs: 1,
                    error: mappedError,
                });
                throw mappedError;
            });
            mockServices.sessionManager.getSession = vi.fn().mockResolvedValue({
                id: 'test-session',
                stream: sessionStream,
            });

            await agent.start();

            const iterator = await agent.stream('hello', 'test-session');
            const first = await iterator.next();
            const second = await iterator.next();

            if (first.done || second.done) {
                throw new Error(
                    'Expected fatal llm:error and run:complete events before rejection'
                );
            }
            const events = [first.value, second.value];

            expect(events.map((event) => event.name)).toEqual(['llm:error', 'run:complete']);
            expect(events[0]).toMatchObject({
                name: 'llm:error',
                error: mappedError,
                context: 'TurnExecutor',
            });
            expect(events[1]).toMatchObject({
                name: 'run:complete',
                error: mappedError,
                finishReason: 'error',
            });
            expect(
                events.some((event) => event.name === 'llm:error' && event.context === 'run_failed')
            ).toBe(false);
            await expect(iterator.next()).rejects.toBe(mappedError);
        });

        test('should yield retrying events from agent stream', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const retryError = new DextoRuntimeError(
                LLMErrorCode.GENERATION_FAILED,
                ErrorScope.LLM,
                ErrorType.THIRD_PARTY,
                'Provider unavailable'
            );
            const sessionStream = vi.fn().mockImplementation(async () => {
                agent.emit('llm:retrying', {
                    sessionId: 'test-session',
                    error: retryError,
                    context: 'TurnExecutor.runModelStep',
                    attempt: 1,
                    maxRetries: 2,
                    provider: 'openai',
                    model: 'gpt-5',
                });
                agent.emit('run:complete', {
                    sessionId: 'test-session',
                    finishReason: 'stop',
                    stepCount: 1,
                    durationMs: 1,
                });
                return { text: 'Recovered', usage: null, finishReason: 'stop', stepCount: 1 };
            });
            mockServices.sessionManager.getSession = vi.fn().mockResolvedValue({
                id: 'test-session',
                stream: sessionStream,
            });

            await agent.start();

            const events: StreamingEvent[] = [];
            for await (const event of await agent.stream('hello', 'test-session')) {
                events.push(event);
            }

            expect(events).toEqual([
                expect.objectContaining({
                    name: 'llm:retrying',
                    error: retryError,
                    context: 'TurnExecutor.runModelStep',
                    attempt: 1,
                    maxRetries: 2,
                    provider: 'openai',
                    model: 'gpt-5',
                }),
                expect.objectContaining({
                    name: 'run:complete',
                    finishReason: 'stop',
                }),
            ]);
        });

        test('should reject with the original error when session streaming fails before any terminal event', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            const streamError = new Error('Session stream failed before event emission');
            const sessionStream = vi.fn().mockRejectedValue(streamError);
            mockServices.sessionManager.getSession = vi.fn().mockResolvedValue({
                id: 'test-session',
                stream: sessionStream,
            });

            await agent.start();

            const iterator = await agent.stream('hello', 'test-session');
            const first = await iterator.next();
            if (first.done) {
                throw new Error('Expected fallback llm:error event before rejection');
            }
            expect(first.value).toMatchObject({
                name: 'llm:error',
                context: 'run_failed',
                recoverable: false,
            });
            if (first.value.name !== 'llm:error') {
                throw new Error('Expected llm:error event');
            }
            expect(first.value.error).toBe(streamError);
            await expect(iterator.next()).rejects.toBe(streamError);
        });
    });

    describe('Integration Tests', () => {
        test('should validate extracted @resource media before session stream', async () => {
            const settingsWithExpandedVideo: AgentRuntimeSettings = {
                ...mockValidatedConfig,
                llm: LLMConfigSchema.parse({
                    ...mockValidatedConfig.llm,
                    allowedMediaTypes: ['video/*'],
                }),
            };
            mockValidatedConfig = settingsWithExpandedVideo;
            (mockServices.stateManager.getRuntimeConfig as any).mockReturnValue(
                settingsWithExpandedVideo
            );
            (mockServices.stateManager.getLLMConfig as any).mockReturnValue(
                settingsWithExpandedVideo.llm
            );

            const sessionStream = vi.fn().mockResolvedValue(undefined);
            mockServices.sessionManager.getSession = vi.fn().mockResolvedValue(undefined);
            mockServices.sessionManager.createSession = vi.fn().mockResolvedValue({
                id: 'test-session',
                stream: sessionStream,
            });

            mockServices.resourceManager = {
                list: vi.fn().mockResolvedValue({
                    'blob:video-1': {
                        uri: 'blob:video-1',
                        name: 'clip.mp4',
                        mimeType: 'video/mp4',
                        source: 'internal',
                    },
                }),
                read: vi.fn().mockResolvedValue({
                    contents: [{ blob: 'AAAA', mimeType: 'video/mp4' }],
                }),
                cleanup: vi.fn(),
            } as any;

            const agent = createTestAgent(settingsWithExpandedVideo);
            await agent.start();

            await expect(agent.generate('Analyze @clip.mp4', 'test-session')).rejects.toMatchObject(
                {
                    issues: expect.arrayContaining([
                        expect.objectContaining({
                            code: LLMErrorCode.INPUT_FILE_UNSUPPORTED,
                        }),
                    ]),
                }
            );

            expect(mockServices.sessionManager.createSession).not.toHaveBeenCalled();
            expect(sessionStream).not.toHaveBeenCalled();
        });

        test('should validate resource-only media input before session stream', async () => {
            const settingsWithExpandedVideo: AgentRuntimeSettings = {
                ...mockValidatedConfig,
                llm: LLMConfigSchema.parse({
                    ...mockValidatedConfig.llm,
                    allowedMediaTypes: ['video/*'],
                }),
            };
            mockValidatedConfig = settingsWithExpandedVideo;
            (mockServices.stateManager.getRuntimeConfig as any).mockReturnValue(
                settingsWithExpandedVideo
            );
            (mockServices.stateManager.getLLMConfig as any).mockReturnValue(
                settingsWithExpandedVideo.llm
            );

            const sessionStream = vi.fn().mockResolvedValue(undefined);
            mockServices.sessionManager.getSession = vi.fn().mockResolvedValue(undefined);
            mockServices.sessionManager.createSession = vi.fn().mockResolvedValue({
                id: 'test-session',
                stream: sessionStream,
            });

            mockServices.resourceManager = {
                read: vi.fn().mockResolvedValue({
                    contents: [{ blob: 'AAAA', mimeType: 'video/mp4' }],
                }),
                cleanup: vi.fn(),
            } as any;

            const agent = createTestAgent(settingsWithExpandedVideo);
            await agent.start();

            await expect(
                agent.generate(
                    [
                        {
                            type: 'resource',
                            uri: 'blob:video-1',
                            name: 'clip.mp4',
                            mimeType: 'video/mp4',
                            kind: 'video',
                        },
                    ],
                    'test-session'
                )
            ).rejects.toMatchObject({
                issues: expect.arrayContaining([
                    expect.objectContaining({
                        code: LLMErrorCode.INPUT_FILE_UNSUPPORTED,
                    }),
                ]),
            });

            expect(mockServices.resourceManager.read).toHaveBeenCalledWith('blob:video-1');
            expect(mockServices.sessionManager.createSession).not.toHaveBeenCalled();
            expect(sessionStream).not.toHaveBeenCalled();
        });

        test('should handle complete lifecycle without errors', async () => {
            const agent = createTestAgent(mockValidatedConfig);

            // Initial state
            expect(agent.isStarted()).toBe(false);
            expect(agent.isStopped()).toBe(false);

            // Start
            await agent.start();
            expect(agent.isStarted()).toBe(true);
            expect(agent.isStopped()).toBe(false);

            // Use agent (mock a successful operation)
            expect(agent.getCurrentLLMConfig()).toBeDefined();

            // Stop
            await agent.stop();
            expect(agent.isStarted()).toBe(false);
            expect(agent.isStopped()).toBe(true);
        });

        test('should handle resource cleanup in correct order', async () => {
            const agent = createTestAgent(mockValidatedConfig);
            await agent.start();

            const cleanupOrder: string[] = [];

            (mockServices.sessionManager.cleanup as any).mockImplementation(() => {
                cleanupOrder.push('sessions');
                return Promise.resolve();
            });

            (mockServices.mcpManager.disconnectAll as any).mockImplementation(() => {
                cleanupOrder.push('clients');
                return Promise.resolve();
            });

            (mockServices.stores.disconnect as any).mockImplementation(() => {
                cleanupOrder.push('storage');
                return Promise.resolve();
            });

            await agent.stop();

            expect(cleanupOrder).toEqual(['sessions', 'clients', 'storage']);
        });
    });
});

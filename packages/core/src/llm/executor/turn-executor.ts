import {
    LanguageModel,
    streamText,
    generateText,
    stepCountIs,
    ToolSet as VercelToolSet,
    jsonSchema,
    type ModelMessage,
    APICallError,
} from 'ai';
import { z } from 'zod';
import type { JSONValue, SharedV2ProviderOptions } from '@ai-sdk/provider';
import { trace } from '@opentelemetry/api';
import { ContextManager } from '../../context/manager.js';
import { ContextError } from '../../context/errors.js';
import type {
    TextPart,
    ImagePart,
    FilePart,
    ResourcePart,
    UIResourcePart,
    InternalMessage,
    SanitizedToolResult,
} from '../../context/types.js';
import { sanitizeToolResult } from '../../context/utils.js';
import { safeStringify } from '../../utils/safe-stringify.js';
import {
    ToolManager,
    type ExecutableToolCall,
    type PreparedToolCall,
    type RecordedToolApproval,
} from '../../tools/tool-manager.js';
import type { ToolSet } from '../../tools/types.js';
import type { ToolExecutionResult, ToolPresentationSnapshotV1 } from '../../tools/types.js';
import type { ToolCallMetadata } from '../../tools/tool-call-metadata.js';
import type { ModelHistoryLoad } from '../../storage/conversation/types.js';
import type { ToolExecutionIdentity } from '../../storage/tool-executions/types.js';
import { StreamProcessor } from './stream-processor.js';
import {
    planToolOutputSpills,
    toolOutputBudget,
    toolResultText,
    TOOL_OUTPUT_READ_TOOL_NAME,
    withToolOutputPreview,
} from './tool-output-spill.js';
import { findRepeatedPrunedToolCalls } from './repeated-pruned-tool-calls.js';
import type { ExecutorResult, ModelToolCall, StreamProcessorResult } from './types.js';
import {
    buildProviderOptions,
    canRequireToolCall,
    getEffectiveReasoningBudgetTokens,
} from './provider-options.js';
import type {
    TokenUsage,
    LLMReasoningConfig,
    LLMContext,
    LLMProvider,
    ModelRegistry,
    ReasoningVariant,
} from '@dexto/llm';
import type { Logger } from '../../logger/v2/types.js';
import { DextoLogComponent } from '../../logger/v2/types.js';
import type { SessionEventBus, LLMFinishReason } from '../../events/index.js';
import type { ResourceManager } from '../../resources/index.js';
import { DynamicContributorContext } from '../../systemPrompt/types.js';
import type { JSONSchema7 } from 'json-schema';
import { recordOperationSpan } from '../../telemetry/operation-span.js';

import type { MessageQueueService } from '../../session/message-queue.js';
import type { StreamProcessorConfig } from './stream-processor.js';
import type { CoalescedMessage } from '../../session/types.js';
import {
    extractProviderErrorDetails,
    isRejectedCredential,
    mapProviderError as mapCoreProviderError,
} from './provider-error.js';
import { isRejectedModelRequest, withholdRequestMedia } from './withheld-media.js';
import { isContentFilteredBeforeOutput, isEmptyModelResponse } from './empty-response.js';
import { LLMError } from '../errors.js';
import { LLMErrorCode } from '../error-codes.js';
import { createSafeDownload } from '../safe-download.js';
import { DextoRuntimeError } from '../../errors/DextoRuntimeError.js';
import { toError } from '../../utils/error-conversion.js';
import type { CompactionStrategy } from '../../context/compaction/types.js';
import type { ModelLimits } from '../../context/compaction/overflow.js';
import { isCodexBaseURL } from '../providers/codex-base-url.js';
import type { AgentRunContext } from '../../runtime/run-context.js';
import { createModelToolDefinitions } from './tool-definitions.js';
import {
    createModelRequestDiagnostics,
    modelRequestDiagnosticAttributes,
} from './model-request-diagnostics.js';
import type { ApprovalResponse } from '../../approval/types.js';
import { approvalResponseToDecisionInput } from '../../approval/manager.js';
import { ApprovalDeferredError } from '../../approval/errors.js';
import type { LLMExecutionControl } from '../services/types.js';
import {
    describeContentPartsForAudit,
    describeInternalMessageTailForAudit,
} from '../../context/content-audit.js';
import { cloneStructuredValuePreservingUrls } from '../../context/content-clone.js';

// Downloads image and file URLs for the model, refusing private addresses.
const safeDownload = createSafeDownload();

const MCP_TOOL_PREFIX = 'mcp--';
const MODEL_REQUEST_MAX_RETRIES = 2;
/** Retries for a reply that ended empty (see isEmptyModelResponse). */
const EMPTY_RESPONSE_MAX_RETRIES = 1;
const TOOL_SUPPORT_PROBE_TIMEOUT_MS = 5000;
type ToolSupportValidationResult =
    | {
          supported: boolean;
          cacheHit: true;
          validationMode: 'cache';
      }
    | {
          supported: true;
          cacheHit: false;
          validationMode:
              | 'codex_base_url_skip'
              | 'cloud_provider_assumed'
              | 'managed_gateway_assumed';
      }
    | {
          supported: boolean;
          cacheHit: false;
          validationMode: 'probe';
          probeOutcome: 'supported' | 'unsupported' | 'error_assumed_supported';
          probeTimeoutMs: typeof TOOL_SUPPORT_PROBE_TIMEOUT_MS;
      };
const LLMFinishReasonStateSchema = z.enum([
    'stop',
    'tool-calls',
    'length',
    'content-filter',
    'error',
    'other',
    'unknown',
    'cancelled',
    'max-steps',
    'tool-ended',
]);

const TokenUsageStateSchema = z
    .object({
        inputTokens: z.number().optional(),
        outputTokens: z.number().optional(),
        reasoningTokens: z.number().optional(),
        totalTokens: z.number().optional(),
        cacheReadTokens: z.number().optional(),
        cacheWriteTokens: z.number().optional(),
    })
    .strict()
    .transform((parsed): TokenUsage => {
        const usage: TokenUsage = {};
        if (parsed.inputTokens !== undefined) usage.inputTokens = parsed.inputTokens;
        if (parsed.outputTokens !== undefined) usage.outputTokens = parsed.outputTokens;
        if (parsed.reasoningTokens !== undefined) usage.reasoningTokens = parsed.reasoningTokens;
        if (parsed.totalTokens !== undefined) usage.totalTokens = parsed.totalTokens;
        if (parsed.cacheReadTokens !== undefined) usage.cacheReadTokens = parsed.cacheReadTokens;
        if (parsed.cacheWriteTokens !== undefined) usage.cacheWriteTokens = parsed.cacheWriteTokens;
        return usage;
    });

const ModelToolCallStateSchema = z
    .object({
        toolCallId: z.string(),
        toolName: z.string(),
        input: z.unknown(),
    })
    .strict();

export const ModelStepResultStateSchema = z
    .object({
        text: z.string(),
        finishReason: LLMFinishReasonStateSchema,
        usage: TokenUsageStateSchema,
        toolCalls: z.array(ModelToolCallStateSchema),
    })
    .strict();

const JsonValueSchema: z.ZodType<JSONValue> = z.json();
const ProviderOptionsStateSchema: z.ZodType<SharedV2ProviderOptions> = z.record(
    z.string(),
    z.record(z.string(), JsonValueSchema)
);
const JsonSchemaStateSchema = z.custom<JSONSchema7>(
    (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
);
const ToolAnnotationsStateSchema = z
    .object({
        title: z.string().optional(),
        readOnlyHint: z.boolean().optional(),
        destructiveHint: z.boolean().optional(),
        idempotentHint: z.boolean().optional(),
        openWorldHint: z.boolean().optional(),
    })
    // MCP servers may add their own annotation fields; keep them instead of failing the checkpoint.
    .catchall(JsonValueSchema);
const ToolSetEntryStateSchema = z
    .object({
        name: z.string().optional(),
        description: z.string().optional(),
        parameters: JsonSchemaStateSchema,
        outputSchema: JsonSchemaStateSchema.optional(),
        annotations: ToolAnnotationsStateSchema.optional(),
        _meta: z.record(z.string(), JsonValueSchema).optional(),
    })
    .strict()
    .transform((parsed): ToolSet[string] => {
        const tool: ToolSet[string] = { parameters: parsed.parameters };
        if (parsed.name !== undefined) tool.name = parsed.name;
        if (parsed.description !== undefined) tool.description = parsed.description;
        if (parsed.outputSchema !== undefined) tool.outputSchema = parsed.outputSchema;
        if (parsed.annotations !== undefined) tool.annotations = parsed.annotations;
        if (parsed._meta !== undefined) tool._meta = parsed._meta;
        return tool;
    });
const ToolSetStateSchema: z.ZodType<ToolSet> = z.record(z.string(), ToolSetEntryStateSchema);

const ModelStepRequestStateSchema = z
    .object({
        messages: z.array(
            z.custom<ModelMessage>(
                (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
            )
        ),
        estimatedInputTokens: z.number().int().nonnegative(),
        toolDefinitions: ToolSetStateSchema,
        reasoning: z
            .object({
                reasoningVariant: z.string().optional(),
                reasoningBudgetTokens: z.number().int().positive().optional(),
            })
            .strict()
            .optional(),
        providerOptions: ProviderOptionsStateSchema.optional(),
        streaming: z.boolean(),
    })
    .strict();

export const TurnDriverStateSchema = z.discriminatedUnion('phase', [
    z
        .object({
            phase: z.literal('ready-for-model'),
            stepCount: z.number().int().nonnegative(),
            startedAtMs: z.number().int().nonnegative(),
            supportsTools: z.boolean(),
            lastText: z.string(),
            lastUsage: TokenUsageStateSchema.nullable(),
            lastFinishReason: LLMFinishReasonStateSchema,
        })
        .strict(),
    z
        .object({
            phase: z.literal('model-step-prepared'),
            stepCount: z.number().int().nonnegative(),
            startedAtMs: z.number().int().nonnegative(),
            supportsTools: z.boolean(),
            modelStepId: z.string(),
            request: ModelStepRequestStateSchema,
            lastText: z.string(),
            lastUsage: TokenUsageStateSchema.nullable(),
            lastFinishReason: LLMFinishReasonStateSchema,
        })
        .strict(),
    z
        .object({
            phase: z.literal('model-step-complete'),
            stepCount: z.number().int().nonnegative(),
            startedAtMs: z.number().int().nonnegative(),
            supportsTools: z.boolean(),
            modelStepId: z.string(),
            result: ModelStepResultStateSchema,
            toolCallsExecuted: z.boolean(),
        })
        .strict(),
    z
        .object({
            phase: z.literal('stopped'),
            stepCount: z.number().int().nonnegative(),
            startedAtMs: z.number().int().nonnegative(),
            supportsTools: z.boolean(),
            lastText: z.string(),
            lastUsage: TokenUsageStateSchema.nullable(),
            lastFinishReason: LLMFinishReasonStateSchema,
            finished: z.boolean(),
        })
        .strict(),
]);

export function parseTurnDriverState(input: unknown): TurnDriverState {
    return TurnDriverStateSchema.parse(input);
}

type PreparedModelToolCall =
    | {
          kind: 'prepared';
          toolCall: ModelToolCall;
          prepared: PreparedToolCall;
      }
    | {
          kind: 'terminal';
          toolCall: ModelToolCall;
          modelVisibleResult: ToolExecutionResult;
      };

/**
 * A background start keeps no tool execution record, so a batch resumed after a deferral would
 * start it again. Batches holding one never defer.
 */
function startsInBackground(prepared: PreparedModelToolCall): boolean {
    return (
        prepared.kind === 'prepared' &&
        prepared.prepared.kind !== 'terminal' &&
        prepared.prepared.call.meta?.runInBackground === true
    );
}

/** What the approval gate decided for a call, or which check let it run without asking. */
function approvalGateOf(prepared: PreparedModelToolCall): string {
    if (prepared.kind === 'terminal') return 'terminal';
    return prepared.prepared.kind === 'ready' ? prepared.prepared.because : prepared.prepared.kind;
}

type ApprovalWaitResult =
    | {
          kind: 'response';
          response: ApprovalResponse;
      }
    | {
          kind: 'terminal';
          modelVisibleResult: ToolExecutionResult;
      };

type QueuedInputKind = 'late-steer' | 'follow-up';

type StepAdvance =
    | {
          kind: 'continue';
          stepCount: number;
      }
    | {
          kind: 'stop';
          stepCount: number;
          finishReason: 'max-steps';
      };

type QueuedInputAction =
    | {
          kind: 'continue';
          stepCount: number;
      }
    | {
          kind: 'stop';
          stepCount: number;
          finishReason: LLMFinishReason;
      };

type ModelStepRequest = {
    messages: ModelMessage[];
    tools: VercelToolSet;
    toolDefinitions: ToolSet;
    estimatedInputTokens: number;
    reasoning:
        | {
              reasoningVariant?: ReasoningVariant;
              reasoningBudgetTokens?: number;
          }
        | undefined;
    providerOptions: SharedV2ProviderOptions | undefined;
    streaming: boolean;
};

type ModelStepRequestState = z.output<typeof ModelStepRequestStateSchema>;

type ModelStepPreparationInput = {
    reasoning?: LLMReasoningConfig | undefined;
    contributorContext: DynamicContributorContext;
    supportsTools: boolean;
    stepCount: number;
    streaming: boolean;
};

type ModelStepApplicationInput = {
    result: StreamProcessorResult;
    request: ModelStepRequest;
    contributorContext: DynamicContributorContext;
};

type TurnStart = {
    supportsTools: boolean;
};

type FinishTurnInput = {
    startTime: number;
    stepCount: number;
    text: string;
    usage: TokenUsage | null;
    finishReason: LLMFinishReason;
};

type ModelStepScope = {
    [Symbol.dispose](): void;
};

function toModelStepRequestState(request: ModelStepRequest): ModelStepRequestState {
    return {
        messages: cloneStructuredValuePreservingUrls(request.messages),
        estimatedInputTokens: request.estimatedInputTokens,
        toolDefinitions: structuredClone(request.toolDefinitions),
        ...(request.reasoning === undefined
            ? {}
            : { reasoning: structuredClone(request.reasoning) }),
        ...(request.providerOptions === undefined
            ? {}
            : { providerOptions: structuredClone(request.providerOptions) }),
        streaming: request.streaming,
    };
}

export type ModelStepResultState = z.output<typeof ModelStepResultStateSchema>;
export type TurnDriverState = z.output<typeof TurnDriverStateSchema>;

export type TurnDriverOptions = {
    streaming: boolean;
    state?: TurnDriverState;
};

export type TurnDriverPreparedModelStep = {
    stepCount: number;
};

export type TurnDriverModelStep = {
    result: StreamProcessorResult;
    stepCount: number;
};

export type TurnDriverNextAction =
    | {
          kind: 'continue';
          stepCount: number;
      }
    | {
          kind: 'stop';
          stepCount: number;
          finishReason: LLMFinishReason;
      };

/**
 * `deferred`: an approval handler deferred at least one call's approval. Every other call settled,
 * nothing was persisted, and the tool calls stay unexecuted: a driver resumed from this state runs
 * the batch again, completed calls replaying from the tool execution store.
 */
export type TurnDriverToolCalls =
    | { kind: 'executed' }
    | { kind: 'deferred'; approvalIds: string[] };

export type TurnDriver = {
    prepareNextModelStep(options?: {
        reasoning?: LLMReasoningConfig;
    }): Promise<TurnDriverPreparedModelStep>;
    runNextModelStep(): Promise<TurnDriverModelStep>;
    executeToolCalls(): Promise<TurnDriverToolCalls>;
    decideNextStep(): Promise<TurnDriverNextAction>;
    finish(): Promise<ExecutorResult>;
    fail(error: unknown): Promise<Error>;
    getState(): TurnDriverState;
    checkpoint(): TurnDriverState;
    dispose(): void;
};

type TurnStepSpanAttributes = {
    'turn.step_count': number;
    'llm.model': string;
    'llm.provider': string;
};

/**
 * Static cache for tool support validation.
 * Persists across TurnExecutor instances to avoid repeated validation calls.
 * Key format: "provider:model:baseURL"
 */
const toolSupportCache = new Map<string, boolean>();

/**
 * Local providers that need tool support validation regardless of baseURL
 */
const LOCAL_PROVIDERS: readonly LLMProvider[] = ['ollama', 'local'] as const;

function isManagedGatewayProvider(provider: LLMProvider): boolean {
    return provider === 'dexto-nova';
}

function toolSupportValidationAttributes(result: ToolSupportValidationResult) {
    const attributes = {
        'llm.tool_support.cache_hit': result.cacheHit,
        'llm.tool_support.validation_mode': result.validationMode,
        'llm.tools_supported': result.supported,
    };

    if (result.validationMode !== 'probe') {
        return attributes;
    }

    return {
        ...attributes,
        'llm.tool_support.probe_outcome': result.probeOutcome,
        'llm.tool_support.probe_timeout_ms': result.probeTimeoutMs,
    };
}

/**
 * TurnExecutor orchestrates the agent loop using `stopWhen: stepCountIs(1)`.
 *
 * This is the main entry point that replaces Vercel's internal loop with our
 * controlled execution, giving us control between steps for:
 * - queued steer and follow-up input
 * - context compaction decisions
 * - old tool output pruning
 * - explicit tool preparation, approval, and execution
 *
 * Key design: Uses stopWhen: stepCountIs(1) to regain control after each step.
 * A "step" = ONE LLM call. Tool calls from that model step are executed by TurnExecutor
 * before the next model call.
 */
export class TurnExecutor {
    private logger: Logger;
    /**
     * Per-step abort controller. Created fresh for each iteration of the loop.
     * This allows soft cancel (abort current step) while still continuing with queued messages.
     */
    private stepAbortController: AbortController;
    private compactionStrategy: CompactionStrategy | null = null;
    private currentModelStepId = 'in-memory-model-step-0';
    constructor(
        private model: LanguageModel,
        private toolManager: ToolManager,
        private contextManager: ContextManager<ModelMessage>,
        private eventBus: SessionEventBus,
        private resourceManager: ResourceManager,
        private sessionId: string,
        private config: {
            maxSteps?: number | undefined;
            maxOutputTokens?: number | undefined;
            temperature?: number | undefined;
            baseURL?: string | undefined;
            usageScopeId?: string | undefined;
            executionControl?: LLMExecutionControl | undefined;
            llmRegistry?: ModelRegistry;
            // Provider-specific options
            reasoning?: LLMReasoningConfig | undefined;
        },
        private llmContext: LLMContext,
        logger: Logger,
        private steerQueue: MessageQueueService,
        private followUpQueue: MessageQueueService,
        private modelLimits?: ModelLimits,
        private externalSignal?: AbortSignal,
        compactionStrategy: CompactionStrategy | null = null,
        private runContext?: AgentRunContext
    ) {
        this.logger = logger.createChild(DextoLogComponent.EXECUTOR);
        // Initial controller - will be replaced per-step in execute()
        this.stepAbortController = new AbortController();

        // NOTE: We intentionally do NOT link external signal here permanently.
        // Instead, we link it per-step in execute() so that:
        // - Soft cancel: aborts current step, but queue can continue with fresh controller
        // - Hard cancel (external aborted + clearQueue): checked explicitly in loop

        this.compactionStrategy = compactionStrategy;
    }

    /**
     * Get StreamProcessor config from TurnExecutor state.
     * @param estimatedInputTokens Optional estimated input tokens for analytics
     */
    private getStreamProcessorConfig(
        estimatedInputTokens?: number,
        reasoning?: { reasoningVariant?: ReasoningVariant; reasoningBudgetTokens?: number }
    ): StreamProcessorConfig {
        return {
            provider: this.llmContext.provider,
            model: this.llmContext.model,
            ...(this.config.usageScopeId !== undefined && {
                usageScopeId: this.config.usageScopeId,
            }),
            ...(this.config.llmRegistry !== undefined && {
                llmRegistry: this.config.llmRegistry,
            }),
            ...(estimatedInputTokens !== undefined && { estimatedInputTokens }),
            ...(reasoning?.reasoningVariant !== undefined && {
                reasoningVariant: reasoning.reasoningVariant,
            }),
            ...(reasoning?.reasoningBudgetTokens !== undefined && {
                reasoningBudgetTokens: reasoning.reasoningBudgetTokens,
            }),
        };
    }

    /**
     * Main agent execution loop.
     * Uses stopWhen: stepCountIs(1) to regain control after each step.
     *
     * @param contributorContext Context for system prompt contributors
     * @param streaming If true, emits llm:chunk events during streaming. Default true.
     */
    async execute(
        contributorContext: DynamicContributorContext,
        streaming: boolean = true
    ): Promise<ExecutorResult> {
        const driver = await this.createDriver(contributorContext, { streaming });

        try {
            let stopped = false;
            try {
                while (!stopped) {
                    const modelStep = await driver.runNextModelStep();
                    if (modelStep.result.finishReason === 'tool-calls') {
                        const toolCalls = await driver.executeToolCalls();
                        if (toolCalls.kind === 'deferred') {
                            throw new Error(
                                'A tool approval was deferred in a turn that cannot pause'
                            );
                        }
                    }

                    const nextStep = await driver.decideNextStep();
                    if (nextStep.kind === 'stop') {
                        stopped = true;
                    }
                }
            } catch (error) {
                throw await driver.fail(error);
            }
            return await driver.finish();
        } finally {
            driver.dispose();
        }
    }

    async createDriver(
        contributorContext: DynamicContributorContext,
        options: TurnDriverOptions = { streaming: true }
    ): Promise<TurnDriver> {
        const now = Date.now();
        const state: TurnDriverState = options.state ?? {
            phase: 'ready-for-model',
            stepCount: 0,
            startedAtMs: now,
            supportsTools: await this.validateInitialToolSupport(),
            lastText: '',
            lastUsage: null,
            lastFinishReason: 'unknown',
        };
        const startTime = state.startedAtMs;

        let stepCount = state.stepCount;
        let lastStepTokens: TokenUsage | null =
            state.phase === 'model-step-complete'
                ? structuredClone(state.result.usage)
                : structuredClone(state.lastUsage);
        let lastFinishReason: LLMFinishReason =
            state.phase === 'model-step-complete'
                ? state.result.finishReason
                : state.lastFinishReason;
        let lastText = state.phase === 'model-step-complete' ? state.result.text : state.lastText;
        let currentStepScope: ModelStepScope | null = null;
        let currentResult: StreamProcessorResult | null =
            state.phase === 'model-step-complete' ? structuredClone(state.result) : null;
        let preparedModelRequest: ModelStepRequest | null =
            state.phase === 'model-step-prepared'
                ? await this.restorePreparedModelRequest(state.request, state.supportsTools)
                : null;
        let currentToolCallsExecuted =
            state.phase === 'model-step-complete' ? state.toolCallsExecuted : false;
        let modelStepPreparing = false;
        let modelStepRunning = false;
        let toolCallsRunning = false;
        let stopped = state.phase === 'stopped';
        let finished = state.phase === 'stopped' ? state.finished : false;
        let disposed = false;

        const turn: TurnStart = { supportsTools: state.supportsTools };

        if (state.phase === 'model-step-prepared' || state.phase === 'model-step-complete') {
            this.currentModelStepId = state.modelStepId;
            currentStepScope = this.startModelStepScope();
        }

        const closeCurrentStepScope = () => {
            currentStepScope?.[Symbol.dispose]();
            currentStepScope = null;
        };

        const getState = (): TurnDriverState => {
            if (modelStepPreparing) {
                throw new Error('Turn driver cannot checkpoint during model preparation');
            }
            if (modelStepRunning) {
                throw new Error('Turn driver cannot checkpoint during a model step');
            }
            if (toolCallsRunning) {
                throw new Error('Turn driver cannot checkpoint during tool execution');
            }

            if (stopped) {
                return {
                    phase: 'stopped',
                    stepCount,
                    startedAtMs: startTime,
                    supportsTools: turn.supportsTools,
                    lastText,
                    lastUsage: structuredClone(lastStepTokens),
                    lastFinishReason,
                    finished,
                };
            }

            if (preparedModelRequest !== null) {
                return {
                    phase: 'model-step-prepared',
                    stepCount,
                    startedAtMs: startTime,
                    supportsTools: turn.supportsTools,
                    modelStepId: this.currentModelStepId,
                    request: toModelStepRequestState(preparedModelRequest),
                    lastText,
                    lastUsage: structuredClone(lastStepTokens),
                    lastFinishReason,
                };
            }

            if (currentResult !== null) {
                return {
                    phase: 'model-step-complete',
                    stepCount,
                    startedAtMs: startTime,
                    supportsTools: turn.supportsTools,
                    modelStepId: this.currentModelStepId,
                    result: {
                        text: currentResult.text,
                        finishReason: currentResult.finishReason,
                        usage: structuredClone(currentResult.usage),
                        toolCalls: structuredClone(currentResult.toolCalls),
                    },
                    toolCallsExecuted: currentToolCallsExecuted,
                };
            }

            return {
                phase: 'ready-for-model',
                stepCount,
                startedAtMs: startTime,
                supportsTools: turn.supportsTools,
                lastText,
                lastUsage: structuredClone(lastStepTokens),
                lastFinishReason,
            };
        };

        const assertCanUseDriver = () => {
            if (disposed) {
                throw new Error('Turn driver has already been disposed');
            }
            if (finished) {
                throw new Error('Turn driver has already finished');
            }
        };

        return {
            prepareNextModelStep: async (stepOptions) => {
                assertCanUseDriver();
                if (stopped) {
                    throw new Error('Turn driver has already reached a stop decision');
                }
                if (preparedModelRequest !== null) {
                    return { stepCount };
                }
                if (currentStepScope !== null) {
                    throw new Error('Previous model step has not been decided yet');
                }
                currentStepScope = this.startModelStepScope();
                this.currentModelStepId = `in-memory-model-step-${stepCount}`;
                modelStepPreparing = true;
                try {
                    preparedModelRequest = await recordOperationSpan(
                        {
                            name: 'turn.prepare_model_step',
                            componentName: 'TurnExecutor',
                            attributes: this.createTurnStepSpanAttributes(stepCount),
                        },
                        () =>
                            this.prepareNextModelRequest({
                                contributorContext,
                                reasoning: stepOptions?.reasoning,
                                supportsTools: turn.supportsTools,
                                stepCount,
                                streaming: options.streaming,
                            }),
                        this.logger
                    );
                } catch (error) {
                    currentStepScope[Symbol.dispose]();
                    currentStepScope = null;
                    throw error;
                } finally {
                    modelStepPreparing = false;
                }

                return { stepCount };
            },
            runNextModelStep: async () => {
                assertCanUseDriver();
                if (stopped) {
                    throw new Error('Turn driver has already reached a stop decision');
                }
                if (currentResult !== null) {
                    throw new Error('Previous model step has not been decided yet');
                }
                modelStepRunning = true;
                try {
                    if (preparedModelRequest === null) {
                        if (currentStepScope !== null) {
                            throw new Error('Previous model step has not been decided yet');
                        }
                        currentStepScope = this.startModelStepScope();
                        this.currentModelStepId = `in-memory-model-step-${stepCount}`;
                        preparedModelRequest = await recordOperationSpan(
                            {
                                name: 'turn.prepare_model_step',
                                componentName: 'TurnExecutor',
                                attributes: this.createTurnStepSpanAttributes(stepCount),
                            },
                            () =>
                                this.prepareNextModelRequest({
                                    contributorContext,
                                    supportsTools: turn.supportsTools,
                                    stepCount,
                                    streaming: options.streaming,
                                }),
                            this.logger
                        );
                    }
                    const modelStepRequest = preparedModelRequest;
                    if (currentStepScope === null || modelStepRequest === null) {
                        throw new Error('Model step request was not prepared');
                    }
                    this.logger.debug(`Step ${stepCount}: Starting`);

                    const result = await recordOperationSpan(
                        {
                            name: 'turn.run_model_step',
                            componentName: 'TurnExecutor',
                            attributes: this.createTurnStepSpanAttributes(stepCount),
                            resultAttributes: (stepResult) => ({
                                'llm.finish_reason': stepResult.finishReason,
                                'llm.output_text_length': stepResult.text.length,
                                'tool.count': stepResult.toolCalls.length,
                            }),
                        },
                        () => this.runModelStepWithRetry(modelStepRequest),
                        this.logger
                    );
                    currentResult = result;
                    currentToolCallsExecuted = result.finishReason !== 'tool-calls';
                    preparedModelRequest = null;

                    lastStepTokens = result.usage;
                    lastFinishReason = result.finishReason;
                    lastText = result.text;

                    this.logger.debug(
                        `Step ${stepCount}: Finished with reason="${result.finishReason}", ` +
                            `tokens=${JSON.stringify(result.usage)}`
                    );

                    await this.applyModelStepResult({
                        result,
                        request: modelStepRequest,
                        contributorContext,
                    });

                    return {
                        result,
                        stepCount,
                    };
                } finally {
                    modelStepRunning = false;
                }
            },
            executeToolCalls: async () => {
                assertCanUseDriver();
                if (currentStepScope === null) {
                    throw new Error('No active model step is available for tool execution');
                }
                const result = currentResult;
                if (result === null) {
                    throw new Error('No model step result is available for tool execution');
                }
                if (currentToolCallsExecuted) {
                    throw new Error('Tool calls for the current model step have already run');
                }
                if (result.finishReason !== 'tool-calls') {
                    return { kind: 'executed' };
                }
                toolCallsRunning = true;
                currentToolCallsExecuted = true;
                try {
                    const toolCalls = await recordOperationSpan(
                        {
                            name: 'turn.execute_tool_calls',
                            componentName: 'TurnExecutor',
                            attributes: {
                                ...this.createTurnStepSpanAttributes(stepCount),
                                'tool.count': result.toolCalls.length,
                            },
                        },
                        () => this.executeModelToolCalls(result.toolCalls),
                        this.logger
                    );
                    currentToolCallsExecuted = toolCalls.kind === 'executed';
                    return toolCalls;
                } catch (error) {
                    currentToolCallsExecuted = false;
                    throw error;
                } finally {
                    toolCallsRunning = false;
                }
            },
            decideNextStep: async () => {
                assertCanUseDriver();
                if (currentStepScope === null) {
                    throw new Error('No active model step is available to decide');
                }
                const result = currentResult;
                if (result === null) {
                    throw new Error('No model step result is available to decide');
                }
                if (result.finishReason === 'tool-calls' && !currentToolCallsExecuted) {
                    throw new Error('Tool calls must finish before deciding the next model step');
                }
                const nextStep = await recordOperationSpan(
                    {
                        name: 'turn.decide_next_step',
                        componentName: 'TurnExecutor',
                        attributes: {
                            ...this.createTurnStepSpanAttributes(stepCount),
                            'llm.finish_reason': result.finishReason,
                            'tool.calls_executed': currentToolCallsExecuted,
                        },
                        resultAttributes: (decision) => ({
                            'turn.next_action': decision.kind,
                            'turn.next_step_count': decision.stepCount,
                        }),
                    },
                    () => this.decideNextStep(result, stepCount),
                    this.logger
                );
                stepCount = nextStep.stepCount;
                currentResult = null;
                currentToolCallsExecuted = false;
                closeCurrentStepScope();
                if (nextStep.kind === 'stop') {
                    lastFinishReason = nextStep.finishReason;
                    stopped = true;
                    return {
                        kind: 'stop',
                        stepCount,
                        finishReason: lastFinishReason,
                    };
                }
                return {
                    kind: 'continue',
                    stepCount,
                };
            },
            finish: async () => {
                assertCanUseDriver();
                if (!stopped) {
                    throw new Error('Turn driver cannot finish before a stop decision');
                }
                const result = await this.finishTurn({
                    startTime,
                    stepCount,
                    text: lastText,
                    usage: lastStepTokens,
                    finishReason: lastFinishReason,
                });
                finished = true;
                return result;
            },
            fail: async (error) => {
                closeCurrentStepScope();
                return this.failTurn(error, stepCount, startTime);
            },
            getState,
            checkpoint: () => {
                const state = getState();
                disposed = true;
                closeCurrentStepScope();
                return state;
            },
            dispose: () => {
                disposed = true;
                closeCurrentStepScope();
                this.cleanup();
            },
        };
    }

    /**
     * Abort the current step execution.
     * Note: For full run cancellation, use the external abort signal.
     */
    abort(): void {
        this.stepAbortController.abort();
    }

    private async validateInitialToolSupport(): Promise<boolean> {
        try {
            return (await this.startTurn()).supportsTools;
        } catch (error) {
            this.cleanup();
            throw error;
        }
    }

    private async startTurn(): Promise<TurnStart> {
        this.eventBus.emit('llm:thinking', {});

        const toolSupportValidation = await recordOperationSpan(
            {
                name: 'llm.tool_support_validation',
                componentName: 'TurnExecutor',
                attributes: {
                    'llm.model': this.llmContext.model,
                    'llm.provider': this.llmContext.provider,
                    'llm.base_url_present': this.config.baseURL !== undefined,
                },
                resultAttributes: toolSupportValidationAttributes,
            },
            () => this.validateToolSupport(),
            this.logger
        );
        const supportsTools = toolSupportValidation.supported;
        if (!supportsTools) {
            const modelKey = `${this.llmContext.provider}:${this.llmContext.model}`;
            this.eventBus.emit('llm:unsupported-input', {
                errors: [
                    `Model '${modelKey}' does not support tool calling.`,
                    'You can still chat, but the model will not be able to use tools or execute commands.',
                ],
                provider: this.llmContext.provider,
                model: this.llmContext.model,
                details: {
                    feature: 'tool-calling',
                    supported: false,
                },
            });
            this.logger.warn(
                `Model ${modelKey} does not support tools - continuing without tool calling`
            );
        }

        return { supportsTools };
    }

    private startModelStepScope(): ModelStepScope {
        // Fresh per-step controller: soft cancel aborts current work, while queued input can
        // continue in a later step with a new controller.
        this.stepAbortController = new AbortController();

        const abortHandler = () => this.stepAbortController.abort();
        if (this.externalSignal?.aborted) {
            this.stepAbortController.abort();
        } else if (this.externalSignal) {
            this.externalSignal.addEventListener('abort', abortHandler, { once: true });
        }

        return {
            [Symbol.dispose]: () => {
                this.externalSignal?.removeEventListener('abort', abortHandler);
            },
        };
    }

    private createTurnStepSpanAttributes(stepCount: number): TurnStepSpanAttributes {
        return {
            'turn.step_count': stepCount,
            'llm.model': this.llmContext.model,
            'llm.provider': this.llmContext.provider,
        };
    }

    private async finishTurn(input: FinishTurnInput): Promise<ExecutorResult> {
        await this.contextManager.flush();

        this.setTelemetryAttributes(input.usage);

        this.eventBus.emit('run:complete', {
            finishReason: input.finishReason,
            stepCount: input.stepCount,
            durationMs: Date.now() - input.startTime,
        });

        return {
            text: input.text,
            stepCount: input.stepCount,
            usage: input.usage,
            finishReason: input.finishReason,
        };
    }

    private async failTurn(error: unknown, stepCount: number, startTime: number): Promise<Error> {
        const mappedError = this.mapProviderError(error);
        // The host owns the run's failure level; core logs the terminal failure once.
        this.logger.warn('TurnExecutor failed', { error: mappedError });

        this.eventBus.emit('llm:error', {
            error: mappedError,
            context: 'TurnExecutor',
            recoverable: false,
            details: extractProviderErrorDetails({
                error,
                provider: this.llmContext.provider,
                model: this.llmContext.model,
                sessionId: this.sessionId,
            }),
        });

        await this.contextManager.flush();

        this.eventBus.emit('run:complete', {
            finishReason: 'error',
            stepCount,
            durationMs: Date.now() - startTime,
            error: mappedError,
        });

        return mappedError;
    }

    private advanceStep(stepCount: number): StepAdvance {
        const nextStepCount = stepCount + 1;
        if (this.config.maxSteps !== undefined && nextStepCount >= this.config.maxSteps) {
            return {
                kind: 'stop',
                stepCount: nextStepCount,
                finishReason: 'max-steps',
            };
        }
        return {
            kind: 'continue',
            stepCount: nextStepCount,
        };
    }

    private async continueWithQueuedInput(
        kind: QueuedInputKind,
        queue: MessageQueueService,
        stepCount: number,
        finishReason: LLMFinishReason
    ): Promise<QueuedInputAction> {
        const label = kind === 'late-steer' ? 'late steer' : 'follow-up';

        if (this.externalSignal?.aborted || finishReason === 'cancelled') {
            this.logger.debug(`Terminating: cancel received before ${label}`);
            return {
                kind: 'stop',
                stepCount,
                finishReason: 'cancelled',
            };
        }

        const stepAdvance = this.advanceStep(stepCount);
        if (stepAdvance.kind === 'stop') {
            this.logger.debug(`Terminating: reached maxSteps (${this.config.maxSteps})`);
            return stepAdvance;
        }

        const queued = await queue.dequeueAll();
        if (!queued) {
            this.logger.debug(`Terminating: finishReason is "${finishReason}"`);
            return {
                kind: 'stop',
                stepCount: stepAdvance.stepCount,
                finishReason,
            };
        }

        const messageName = kind === 'late-steer' ? 'steer' : 'follow-up';
        const suffix = kind === 'late-steer' ? ' at end of turn' : '';
        this.logger.debug(
            `Continuing: ${queued.messages.length} ${messageName} message(s) to process${suffix}`
        );
        await this.injectQueuedMessages(queued);
        return {
            kind: 'continue',
            stepCount: stepAdvance.stepCount,
        };
    }

    private async decideNextStep(
        result: StreamProcessorResult,
        stepCount: number
    ): Promise<QueuedInputAction> {
        if (result.finishReason === 'tool-calls') {
            await this.steerQueue.refresh();
            // Hard cancel check during tool-calls: if queue is empty and signal aborted, exit.
            if (this.externalSignal?.aborted && !this.steerQueue.hasPending()) {
                this.logger.debug('Terminating: hard cancel - external abort signal received');
                return {
                    kind: 'stop',
                    stepCount,
                    finishReason: 'cancelled',
                };
            }

            const endingCall = await this.findTurnEndingToolCall(result.toolCalls);
            if (endingCall !== undefined && !this.steerQueue.hasPending()) {
                this.logger.debug(`Terminating: ${endingCall.toolName} ended the turn`);
                return { kind: 'stop', stepCount, finishReason: 'tool-ended' };
            }

            return this.advanceStep(stepCount);
        }

        // Steer messages submitted while the final LLM request was already in flight missed the
        // pre-request injection point. Treat them as end-of-turn input before explicit follow-ups.
        await this.steerQueue.refresh();
        if (this.steerQueue.hasPending()) {
            return this.continueWithQueuedInput(
                'late-steer',
                this.steerQueue,
                stepCount,
                result.finishReason
            );
        }

        if (this.config.executionControl?.followUpQueueMode !== 'host-run') {
            // Follow-ups run only after the active turn naturally reaches a stop point.
            await this.followUpQueue.refresh();
            if (this.followUpQueue.hasPending()) {
                return this.continueWithQueuedInput(
                    'follow-up',
                    this.followUpQueue,
                    stepCount,
                    result.finishReason
                );
            }
        }

        const beforeTurnEnd = this.config.executionControl?.beforeTurnEnd;
        if (beforeTurnEnd !== undefined && !this.externalSignal?.aborted) {
            const decision = await beforeTurnEnd({
                sessionId: this.sessionId,
                finishReason: result.finishReason,
                stepCount,
            });
            if (decision.kind === 'continue') {
                const stepAdvance = this.advanceStep(stepCount);
                if (stepAdvance.kind === 'stop') return stepAdvance;
                this.logger.debug('Continuing: host asked to continue before the turn ends');
                await this.contextManager.addMessage({
                    role: 'user',
                    content: decision.content,
                    ...(decision.metadata !== undefined && { metadata: decision.metadata }),
                });
                return stepAdvance;
            }
        }

        this.logger.debug(`Terminating: finishReason is "${result.finishReason}"`);
        return {
            kind: 'stop',
            stepCount,
            finishReason: result.finishReason,
        };
    }

    /**
     * The step's first call to a tool that ends the turn, if it succeeded. Read from history so a
     * host can checkpoint between executing tools and deciding the next step.
     */
    private async findTurnEndingToolCall(
        toolCalls: readonly ModelToolCall[]
    ): Promise<ModelToolCall | undefined> {
        const endingCalls = toolCalls.filter((call) =>
            this.toolManager.endsTurn(call.toolName, call.input)
        );
        if (endingCalls.length === 0) return undefined;
        const results = await this.contextManager.getToolResults(
            endingCalls.map((call) => call.toolCallId)
        );
        return endingCalls.find((call) =>
            results.some(
                (message) => message.toolCallId === call.toolCallId && message.success !== false
            )
        );
    }

    /**
     * Inject coalesced queued messages into the context as a single user message.
     * This enables mid-task user guidance.
     */
    private async injectQueuedMessages(coalesced: CoalescedMessage): Promise<void> {
        // One injected message per dequeue: hosts match it to the dequeued batch by
        // originalMessageIds. A batch of one keeps that message's own metadata (for example a
        // host event source); hosts that need it dequeue such a message on its own.
        const [onlyMessage] = coalesced.messages.length === 1 ? coalesced.messages : [];
        await this.contextManager.addMessage({
            role: 'user',
            content: coalesced.combinedContent,
            metadata: {
                ...onlyMessage?.metadata,
                coalesced: coalesced.messages.length > 1,
                messageCount: coalesced.messages.length,
                originalMessageIds: coalesced.messages.map((m) => m.id),
            },
        });

        this.logger.info('Queued turn input injected into context', {
            count: coalesced.messages.length,
            firstQueued: coalesced.firstQueuedAt,
            lastQueued: coalesced.lastQueuedAt,
            originalMessageIds: coalesced.messages.map((message) => message.id),
            content: await describeContentPartsForAudit(coalesced.combinedContent),
        });
    }

    /**
     * Validates if the current model supports tools.
     * Uses a static cache to avoid repeated validation calls.
     *
     * For local providers (Ollama, local) and most custom baseURL endpoints, makes a test call
     * to verify tool support. Codex app-server uses a custom provider path for tool calling,
     * so it is treated as tool-capable without HTTP probing.
     * Known cloud providers without baseURL are assumed to support tools.
     */
    private async validateToolSupport(): Promise<ToolSupportValidationResult> {
        const modelKey = `${this.llmContext.provider}:${this.llmContext.model}:${this.config.baseURL ?? ''}`;

        // Check cache first
        if (toolSupportCache.has(modelKey)) {
            return {
                supported: toolSupportCache.get(modelKey)!,
                cacheHit: true,
                validationMode: 'cache',
            };
        }

        if (isCodexBaseURL(this.config.baseURL)) {
            this.logger.debug(
                `Skipping tool validation for ${modelKey} - Codex app-server integration manages tool support internally`
            );
            toolSupportCache.set(modelKey, true);
            return {
                supported: true,
                cacheHit: false,
                validationMode: 'codex_base_url_skip',
            };
        }

        if (isManagedGatewayProvider(this.llmContext.provider)) {
            this.logger.debug(
                `Skipping tool validation for ${modelKey} - managed gateway provider controls tool support`
            );
            toolSupportCache.set(modelKey, true);
            return {
                supported: true,
                cacheHit: false,
                validationMode: 'managed_gateway_assumed',
            };
        }

        // Local providers need validation regardless of baseURL (models have varying support)
        const isLocalProvider = LOCAL_PROVIDERS.includes(this.llmContext.provider);

        // Skip validation only for known cloud providers without custom baseURL
        if (!this.config.baseURL && !isLocalProvider) {
            this.logger.debug(
                `Skipping tool validation for ${modelKey} - known cloud provider without custom baseURL`
            );
            toolSupportCache.set(modelKey, true);
            return {
                supported: true,
                cacheHit: false,
                validationMode: 'cloud_provider_assumed',
            };
        }

        this.logger.debug(
            `Testing tool support for ${isLocalProvider ? 'local provider' : 'custom endpoint'} model: ${modelKey}`
        );

        // Create a minimal test tool
        const testTool = {
            test_tool: {
                inputSchema: jsonSchema({
                    type: 'object',
                    properties: {},
                    additionalProperties: false,
                }),
                execute: async () => ({ result: 'test' }),
            },
        };

        // Add timeout protection to fail fast if endpoint is unresponsive
        const testAbort = new AbortController();
        const testTimeout = setTimeout(() => testAbort.abort(), TOOL_SUPPORT_PROBE_TIMEOUT_MS);

        try {
            // Make a minimal generateText call with tools to test support
            await generateText({
                model: this.model,
                messages: [{ role: 'user', content: 'Hello' }],
                tools: testTool,
                stopWhen: stepCountIs(1),
                abortSignal: testAbort.signal,
            });
            clearTimeout(testTimeout);

            // If we get here, tools are supported
            toolSupportCache.set(modelKey, true);
            this.logger.debug(`Model ${modelKey} supports tools`);
            return {
                supported: true,
                cacheHit: false,
                validationMode: 'probe',
                probeOutcome: 'supported',
                probeTimeoutMs: TOOL_SUPPORT_PROBE_TIMEOUT_MS,
            };
        } catch (error: unknown) {
            clearTimeout(testTimeout);
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('does not support tools')) {
                toolSupportCache.set(modelKey, false);
                this.logger.debug(
                    `Detected that model ${modelKey} does not support tool calling - tool functionality will be disabled`
                );
                return {
                    supported: false,
                    cacheHit: false,
                    validationMode: 'probe',
                    probeOutcome: 'unsupported',
                    probeTimeoutMs: TOOL_SUPPORT_PROBE_TIMEOUT_MS,
                };
            }
            // Other errors (including timeout) - assume tools are supported and let the actual call handle it
            this.logger.debug(
                `Tool validation error for ${modelKey}, assuming supported: ${errorMessage}`
            );
            toolSupportCache.set(modelKey, true);
            return {
                supported: true,
                cacheHit: false,
                validationMode: 'probe',
                probeOutcome: 'error_assumed_supported',
                probeTimeoutMs: TOOL_SUPPORT_PROBE_TIMEOUT_MS,
            };
        }
    }

    private async prepareNextModelRequest(
        input: ModelStepPreparationInput
    ): Promise<ModelStepRequest> {
        // Check for queued messages before preparing context for the next model request.
        //
        // Step 0 already has the submitted turn input. Holding steer until a later boundary keeps
        // immediately submitted guidance from being folded into the first visible assistant answer.
        if (input.stepCount > 0) {
            const coalesced = await this.steerQueue.dequeueAll();
            if (coalesced) {
                await this.injectQueuedMessages(coalesced);
            }
        }

        // Report repeats against the pruning the model already saw, then prune old tool outputs
        // before compaction, so pruning can avoid unnecessary compaction.
        //
        // The step loads its history once. Everything below prepares from that load, and it is
        // loaded again only after something changes stored messages (pruning, compaction).
        let modelHistory = await this.contextManager.loadModelHistory();
        this.reportRepeatedPrunedToolCalls(modelHistory.messages);
        // Prune over what the model actually sees: stopped outputs and their results are excluded.
        const { preparedHistory: visibleHistory } =
            this.contextManager.prepareLoadedModelHistory(modelHistory);
        const { prunedCount } = await this.pruneOldToolOutputs(visibleHistory);
        if (prunedCount > 0) {
            modelHistory = await this.contextManager.loadModelHistory();
        }

        let systemPrompt = await recordOperationSpan(
            {
                name: 'system_prompt.build',
                componentName: 'TurnExecutor',
                attributes: {
                    'llm.model': this.llmContext.model,
                    'llm.provider': this.llmContext.provider,
                },
            },
            () => this.contextManager.getSystemPrompt(input.contributorContext),
            this.logger
        );

        let { preparedHistory, preparedHistoryStats, formattedMessages } =
            await recordOperationSpan(
                {
                    name: 'context.build_messages',
                    componentName: 'TurnExecutor',
                    attributes: {
                        'llm.model': this.llmContext.model,
                        'llm.provider': this.llmContext.provider,
                    },
                },
                async () => {
                    const preparedHistoryResult =
                        this.contextManager.prepareLoadedModelHistory(modelHistory);
                    const preparedHistory = preparedHistoryResult.preparedHistory;
                    const formattedMessages = await this.contextManager.getFormattedMessages(
                        input.contributorContext,
                        this.llmContext,
                        systemPrompt,
                        preparedHistory
                    );
                    return {
                        preparedHistory,
                        preparedHistoryStats: preparedHistoryResult.stats,
                        formattedMessages,
                    };
                },
                this.logger
            );

        const toolDefinitions = input.supportsTools
            ? await recordOperationSpan(
                  {
                      name: 'tools.list',
                      componentName: 'TurnExecutor',
                      attributes: { 'tools.supports': input.supportsTools },
                      resultAttributes: (tools) => ({ 'tools.count': Object.keys(tools).length }),
                  },
                  async () =>
                      this.toolManager.filterToolsForSession(
                          await this.toolManager.getAllTools(),
                          this.sessionId
                      ),
                  this.logger
              )
            : {};

        let estimatedInputTokens = await recordOperationSpan(
            {
                name: 'context.token_estimate',
                componentName: 'TurnExecutor',
                attributes: { 'tools.count': Object.keys(toolDefinitions).length },
                resultAttributes: (tokens) => ({ 'context.estimated_input_tokens': tokens }),
            },
            () =>
                this.contextManager.getEstimatedNextInputTokens(
                    systemPrompt,
                    preparedHistory,
                    toolDefinitions,
                    modelHistory
                ),
            this.logger
        );

        let compacted = false;
        if (this.shouldCompact(estimatedInputTokens)) {
            this.logger.debug(
                `Pre-check: estimated ${estimatedInputTokens} tokens exceeds threshold, compacting`
            );
            const compactedHistory = await recordOperationSpan(
                {
                    name: 'context.compact',
                    componentName: 'TurnExecutor',
                    attributes: { 'context.estimated_input_tokens': estimatedInputTokens },
                },
                () =>
                    this.compactContext(
                        estimatedInputTokens,
                        input.contributorContext,
                        toolDefinitions,
                        modelHistory,
                        this.modelLimits?.contextWindow ?? Infinity
                    ),
                this.logger
            );

            if (compactedHistory) {
                compacted = true;
                modelHistory = compactedHistory;
                systemPrompt = await recordOperationSpan(
                    {
                        name: 'system_prompt.build',
                        componentName: 'TurnExecutor',
                        attributes: {
                            'context.after_compaction': true,
                            'llm.model': this.llmContext.model,
                            'llm.provider': this.llmContext.provider,
                        },
                    },
                    () => this.contextManager.getSystemPrompt(input.contributorContext),
                    this.logger
                );
                ({ preparedHistory, preparedHistoryStats, formattedMessages } =
                    await recordOperationSpan(
                        {
                            name: 'context.build_messages',
                            componentName: 'TurnExecutor',
                            attributes: {
                                'context.after_compaction': true,
                                'llm.model': this.llmContext.model,
                                'llm.provider': this.llmContext.provider,
                            },
                        },
                        async () => {
                            const preparedHistoryResult =
                                this.contextManager.prepareLoadedModelHistory(modelHistory);
                            const preparedHistory = preparedHistoryResult.preparedHistory;
                            const formattedMessages =
                                await this.contextManager.getFormattedMessages(
                                    input.contributorContext,
                                    this.llmContext,
                                    systemPrompt,
                                    preparedHistory
                                );
                            return {
                                preparedHistory,
                                preparedHistoryStats: preparedHistoryResult.stats,
                                formattedMessages,
                            };
                        },
                        this.logger
                    ));
                estimatedInputTokens = await recordOperationSpan(
                    {
                        name: 'context.token_estimate',
                        componentName: 'TurnExecutor',
                        attributes: {
                            'context.after_compaction': true,
                            'tools.count': Object.keys(toolDefinitions).length,
                        },
                        resultAttributes: (tokens) => ({
                            'context.estimated_input_tokens': tokens,
                        }),
                    },
                    () =>
                        this.contextManager.getEstimatedNextInputTokens(
                            systemPrompt,
                            preparedHistory,
                            toolDefinitions,
                            modelHistory
                        ),
                    this.logger
                );
                this.logger.debug(
                    `Post-compaction: recomputed estimate is ${estimatedInputTokens} tokens`
                );
            }
        }

        const stepReasoning = input.reasoning ?? this.config.reasoning;
        const providerOptions = await recordOperationSpan(
            {
                name: 'llm.request_setup',
                componentName: 'TurnExecutor',
                attributes: {
                    'llm.model': this.llmContext.model,
                    'llm.provider': this.llmContext.provider,
                },
            },
            () =>
                buildProviderOptions({
                    provider: this.llmContext.provider,
                    model: this.llmContext.model,
                    reasoning: stepReasoning,
                    ...(this.config.llmRegistry !== undefined && {
                        llmRegistry: this.config.llmRegistry,
                    }),
                }),
            this.logger
        );

        // Debug log for verifying reasoning + provider options are actually being sent.
        // (Avoids logging headers/body; providerOptions captures the effective request knobs.)
        this.logger.debug('LLM request options', {
            provider: this.llmContext.provider,
            model: this.llmContext.model,
            requestedReasoning: {
                variant: stepReasoning?.variant,
                budgetTokens: stepReasoning?.budgetTokens,
            },
            providerOptions,
        });

        const reasoningVariant = stepReasoning?.variant;
        const reasoningBudgetTokens = getEffectiveReasoningBudgetTokens(providerOptions);
        const reasoning =
            reasoningVariant !== undefined || reasoningBudgetTokens !== undefined
                ? {
                      ...(reasoningVariant !== undefined && { reasoningVariant }),
                      ...(reasoningBudgetTokens !== undefined && { reasoningBudgetTokens }),
                  }
                : undefined;

        const requestProviderOptions = providerOptions as SharedV2ProviderOptions | undefined;
        const requestDiagnostics = createModelRequestDiagnostics({
            compacted,
            estimatedInputTokens,
            formattedMessages,
            model: this.llmContext.model,
            preparedHistoryCount: preparedHistory.length,
            preparedHistoryStats,
            provider: this.llmContext.provider,
            providerOptions: requestProviderOptions,
            reasoning,
            streaming: input.streaming,
            systemPrompt,
            toolDefinitions,
        });
        await recordOperationSpan(
            {
                name: 'llm.request_diagnostics',
                componentName: 'TurnExecutor',
                attributes: modelRequestDiagnosticAttributes(requestDiagnostics),
            },
            () => undefined,
            this.logger
        );

        this.logger.info('Model request context prepared', {
            sessionId: this.sessionId,
            provider: this.llmContext.provider,
            model: this.llmContext.model,
            streaming: input.streaming,
            estimatedInputTokens,
            toolCount: Object.keys(toolDefinitions).length,
            formattedMessageCount: formattedMessages.length,
            preparedHistoryCount: preparedHistory.length,
            compacted,
            requestDiagnostics,
            ...(this.runContext?.hostRuntime?.ids !== undefined && {
                hostRuntimeIds: this.runContext.hostRuntime.ids,
            }),
            historyTail: await describeInternalMessageTailForAudit(preparedHistory, 8),
        });

        return {
            messages: formattedMessages,
            tools: input.supportsTools ? createModelToolDefinitions(toolDefinitions) : {},
            toolDefinitions,
            estimatedInputTokens,
            reasoning,
            providerOptions: requestProviderOptions,
            streaming: input.streaming,
        };
    }

    private async restorePreparedModelRequest(
        state: ModelStepRequestState,
        supportsTools: boolean
    ): Promise<ModelStepRequest> {
        const toolDefinitions = supportsTools ? structuredClone(state.toolDefinitions) : {};

        return {
            messages: cloneStructuredValuePreservingUrls(state.messages),
            tools: supportsTools ? createModelToolDefinitions(toolDefinitions) : {},
            toolDefinitions,
            estimatedInputTokens: state.estimatedInputTokens,
            reasoning:
                state.reasoning === undefined
                    ? undefined
                    : {
                          ...(state.reasoning.reasoningVariant === undefined
                              ? {}
                              : { reasoningVariant: state.reasoning.reasoningVariant }),
                          ...(state.reasoning.reasoningBudgetTokens === undefined
                              ? {}
                              : { reasoningBudgetTokens: state.reasoning.reasoningBudgetTokens }),
                      },
            providerOptions: state.providerOptions,
            streaming: state.streaming,
        };
    }

    private async runModelStep(request: ModelStepRequest): Promise<StreamProcessorResult> {
        const hostRequiresToolCall = this.config.executionControl?.requiresToolCall;
        const requiresToolCall =
            hostRequiresToolCall !== undefined &&
            Object.keys(request.tools).length > 0 &&
            canRequireToolCall(this.llmContext.model, request.providerOptions) &&
            (await hostRequiresToolCall({ sessionId: this.sessionId }));
        if (
            typeof requiresToolCall === 'object' &&
            !Object.hasOwn(request.tools, requiresToolCall.toolName)
        ) {
            throw new Error('The host required a tool that is not advertised on this step.');
        }
        const toolChoice: 'required' | { type: 'tool'; toolName: string } | undefined =
            requiresToolCall === false
                ? undefined
                : requiresToolCall === true
                  ? 'required'
                  : { type: 'tool', toolName: requiresToolCall.toolName };
        const streamProcessor = new StreamProcessor(
            this.contextManager,
            this.eventBus,
            this.stepAbortController.signal,
            this.getStreamProcessorConfig(request.estimatedInputTokens, request.reasoning),
            this.logger,
            request.streaming,
            false
        );

        return recordOperationSpan(
            {
                name: 'llm.stream',
                componentName: 'TurnExecutor',
                attributes: {
                    'llm.model': this.llmContext.model,
                    'llm.provider': this.llmContext.provider,
                    'tools.count': Object.keys(request.toolDefinitions).length,
                },
                resultAttributes: (result) => ({
                    'llm.finish_reason': result.finishReason,
                    'llm.output_text_length': result.text.length,
                    'tool.count': result.toolCalls.length,
                }),
            },
            () =>
                streamProcessor.process((abortSignal) =>
                    streamText({
                        model: this.model,
                        stopWhen: stepCountIs(1),
                        maxRetries: 0,
                        tools: request.tools,
                        ...(toolChoice === undefined ? {} : { toolChoice }),
                        abortSignal,
                        messages: request.messages,
                        experimental_download: safeDownload,
                        ...(this.config.maxOutputTokens !== undefined && {
                            maxOutputTokens: this.config.maxOutputTokens,
                        }),
                        ...(this.config.temperature !== undefined && {
                            temperature: this.config.temperature,
                        }),
                        // Provider-specific options (caching, reasoning, etc.)
                        ...(request.providerOptions !== undefined && {
                            providerOptions: request.providerOptions,
                        }),
                        // The stream's error part carries the same failure to the stream
                        // processor; the turn logs it once if it ends the run.
                        onError: (error) => {
                            this.logger.debug('Stream error', { error });
                        },
                    })
                ),
            this.logger
        );
    }

    private async runModelStepWithRetry(request: ModelStepRequest): Promise<StreamProcessorResult> {
        let failedAttempts = 0;
        let emptyResponseRetries = 0;
        let attemptRequest = request;
        // 'retried' once a rejected request went again without its media, until it succeeds.
        let media: 'sent' | 'retried' | 'withheld' = 'sent';
        for (;;) {
            const historyLengthBefore = await this.contextManager.countModelMessages();

            let result: StreamProcessorResult;
            try {
                result = await this.runModelStep(attemptRequest);
            } catch (error) {
                const historyLengthAfter = await this.contextManager.countModelMessages();
                const historyLengthChanged = historyLengthAfter !== historyLengthBefore;

                // A rejected request that carried media is tried once more without it: the media
                // is the likeliest cause, and the same history would fail every later turn too.
                const withoutMedia =
                    media === 'sent' &&
                    !historyLengthChanged &&
                    !this.stepAbortController.signal.aborted &&
                    isRejectedModelRequest(error)
                        ? withholdRequestMedia(attemptRequest.messages, error)
                        : null;
                if (withoutMedia !== null) {
                    media = 'retried';
                    attemptRequest = { ...attemptRequest, messages: withoutMedia };
                    this.logger.warn('Retrying a rejected model request without its media', {
                        error: this.mapProviderError(error),
                    });
                    continue;
                }

                if (
                    !this.canRetryModelRequest(error, historyLengthChanged) ||
                    failedAttempts >= MODEL_REQUEST_MAX_RETRIES
                ) {
                    throw error;
                }

                failedAttempts += 1;
                const mappedError = this.mapProviderError(error);
                this.eventBus.emit('llm:retrying', {
                    error: mappedError,
                    context: 'TurnExecutor.runModelStep',
                    attempt: failedAttempts,
                    maxRetries: MODEL_REQUEST_MAX_RETRIES,
                    provider: this.llmContext.provider,
                    model: this.llmContext.model,
                    reason: 'transient_error',
                });

                this.logger.warn('Retrying model request after transient failure', {
                    attempt: failedAttempts,
                    maxRetries: MODEL_REQUEST_MAX_RETRIES,
                    error: mappedError,
                });
                continue;
            }

            if (media === 'retried' && result.finishReason !== 'cancelled') {
                media = 'withheld';
                // The provider took the request once its media was gone: keep it out of every
                // later request of this session.
                const withheldCount = await this.contextManager.withholdModelMedia();
                this.logger.warn('Withheld media the model provider rejected', { withheldCount });
            }

            // The provider's filter ended the reply before any text or tool call. Its response
            // (with the billed usage) was already emitted and nothing was stored; the turn fails
            // with its own outcome.
            if (isContentFilteredBeforeOutput(result) && !this.stepAbortController.signal.aborted) {
                throw LLMError.contentFiltered(this.llmContext.provider, this.llmContext.model);
            }

            if (!isEmptyModelResponse(result)) {
                return result;
            }

            // The step streamed at most reasoning, which was neither stored nor finalized, so
            // history must be unchanged before running it again.
            const historyLengthAfter = await this.contextManager.countModelMessages();
            if (this.stepAbortController.signal.aborted) {
                return this.cancelHeldEmptyResponse(result);
            }
            const emptyResponseError = LLMError.emptyResponse(
                this.llmContext.provider,
                this.llmContext.model,
                emptyResponseRetries + 1
            );
            if (
                historyLengthAfter !== historyLengthBefore ||
                emptyResponseRetries >= EMPTY_RESPONSE_MAX_RETRIES
            ) {
                throw emptyResponseError;
            }

            emptyResponseRetries += 1;
            this.eventBus.emit('llm:retrying', {
                error: emptyResponseError,
                context: 'TurnExecutor.runModelStep',
                attempt: emptyResponseRetries,
                maxRetries: EMPTY_RESPONSE_MAX_RETRIES,
                provider: this.llmContext.provider,
                model: this.llmContext.model,
                reason: 'empty_response',
            });

            this.logger.warn('Retrying model request after an empty reply', {
                attempt: emptyResponseRetries,
                maxRetries: EMPTY_RESPONSE_MAX_RETRIES,
                finishReason: result.finishReason,
            });
        }
    }

    /**
     * Cancelled after the stream processor held back an empty reply: finalize it like any other
     * cancelled step. Nothing was stored for it, so only the response event is owed.
     */
    private cancelHeldEmptyResponse(result: StreamProcessorResult): StreamProcessorResult {
        this.eventBus.emit('llm:response', {
            content: result.text,
            provider: this.llmContext.provider,
            model: this.llmContext.model,
            tokenUsage: result.usage,
            finishReason: 'cancelled',
        });
        return { ...result, finishReason: 'cancelled' };
    }

    private canRetryModelRequest(error: unknown, historyLengthChanged: boolean): boolean {
        if (historyLengthChanged) return false;
        if (this.stepAbortController.signal.aborted) return false;
        if (error instanceof DextoRuntimeError) return error.code === LLMErrorCode.STREAM_STALLED;
        if (!APICallError.isInstance?.(error)) return false;
        // A rejected credential stays rejected, whatever the provider says about retrying.
        if (isRejectedCredential(error)) return false;
        return error.isRetryable;
    }

    private async applyModelStepResult(input: ModelStepApplicationInput): Promise<void> {
        const { result, request, contributorContext } = input;

        // Store actual token counts for context estimation formula:
        // estimatedNextInput = lastInput + lastOutput + newMessagesEstimate.
        //
        // On cancellation, keep the last successful boundary. The partial response is saved to
        // history and included in newMessagesEstimate until a successful call self-corrects.
        // Tracking issue for AI SDK to support partial usage on cancel:
        // https://github.com/vercel/ai/issues/7628
        if (result.finishReason === 'cancelled') {
            this.logger.info(
                `Context estimation (cancelled): keeping last known actuals, partial response (${result.text.length} chars) will be estimated`
            );
            return;
        }

        const contextInputTokens = this.getContextInputTokens(result.usage);

        if (result.usage.inputTokens !== undefined) {
            const actualInputTokens = contextInputTokens ?? result.usage.inputTokens;
            const diff = request.estimatedInputTokens - actualInputTokens;
            const diffPercent =
                actualInputTokens > 0 ? ((diff / actualInputTokens) * 100).toFixed(1) : '0.0';
            this.logger.info(
                `Context estimation accuracy: estimated=${request.estimatedInputTokens}, actual=${actualInputTokens}, ` +
                    `error=${diff} (${diffPercent}%)`
            );
            this.contextManager.setLastActualInputTokens(actualInputTokens);

            if (result.usage.outputTokens !== undefined) {
                this.contextManager.setLastActualOutputTokens(result.usage.outputTokens);
            }

            await this.contextManager.recordLastCallMessageCount();
        }

        if (
            result.finishReason !== 'tool-calls' &&
            contextInputTokens &&
            this.shouldCompactFromActual(contextInputTokens)
        ) {
            this.logger.debug(
                `Post-response: actual ${contextInputTokens} tokens exceeds threshold, compacting`
            );
            await this.compactContext(
                contextInputTokens,
                contributorContext,
                request.toolDefinitions,
                await this.contextManager.loadModelHistory(),
                Infinity
            );
        }
    }

    private async executeModelToolCalls(toolCalls: ModelToolCall[]): Promise<TurnDriverToolCalls> {
        const preparedCalls: PreparedModelToolCall[] = [];

        for (const toolCall of toolCalls) {
            preparedCalls.push(
                await recordOperationSpan(
                    {
                        name: 'tool.prepare',
                        componentName: 'TurnExecutor',
                        attributes: {
                            'tool.call_id': toolCall.toolCallId,
                            'tool.name': toolCall.toolName,
                        },
                        resultAttributes: (prepared) => ({
                            'tool.prepare_kind': prepared.kind,
                            'tool.approval_gate': approvalGateOf(prepared),
                        }),
                    },
                    () => this.prepareModelToolCall(toolCall),
                    this.logger
                )
            );
        }

        const deferrable = !preparedCalls.some(startsInBackground);
        // Every call settles before a deferral returns, so none is still running when the host
        // ends this process; completed calls replay from the tool execution store on resume.
        const settled = await Promise.allSettled(
            preparedCalls.map((prepared) =>
                recordOperationSpan(
                    {
                        name: 'tool.execute',
                        componentName: 'TurnExecutor',
                        attributes: {
                            'tool.call_id': prepared.toolCall.toolCallId,
                            'tool.name': prepared.toolCall.toolName,
                            'tool.prepare_kind': prepared.kind,
                        },
                        resultAttributes: (result) => ({
                            'tool.success': this.isToolExecutionSuccessful(result),
                        }),
                    },
                    () => this.executePreparedModelToolCall(prepared, deferrable),
                    this.logger
                )
            )
        );
        const deferredApprovalIds = settled.flatMap((outcome) =>
            outcome.status === 'rejected' && outcome.reason instanceof ApprovalDeferredError
                ? [outcome.reason.approvalId]
                : []
        );
        if (deferredApprovalIds.length > 0) {
            return { kind: 'deferred', approvalIds: deferredApprovalIds };
        }
        const executionResults = settled.map((outcome) => {
            if (outcome.status === 'rejected') throw outcome.reason;
            return outcome.value;
        });
        const sanitizedResults = await Promise.all(
            toolCalls.map((toolCall, index) => {
                const executionResult = executionResults[index];
                if (executionResult === undefined) {
                    throw new Error('Tool call result count must match emitted tool call count');
                }
                return this.sanitizeModelToolResult(toolCall, executionResult);
            })
        );
        const modelResults = await this.storeOversizedToolOutputs(toolCalls, sanitizedResults);
        for (let index = 0; index < toolCalls.length; index += 1) {
            const toolCall = toolCalls[index];
            const executionResult = executionResults[index];
            const modelResult = modelResults[index];
            if (
                toolCall === undefined ||
                executionResult === undefined ||
                modelResult === undefined
            ) {
                throw new Error('Tool call result count must match emitted tool call count');
            }
            await recordOperationSpan(
                {
                    name: 'tool.persist_result',
                    componentName: 'TurnExecutor',
                    attributes: {
                        'tool.call_id': toolCall.toolCallId,
                        'tool.name': toolCall.toolName,
                        'tool.success': this.isToolExecutionSuccessful(executionResult),
                    },
                },
                () => this.persistModelToolResult(toolCall, executionResult, modelResult),
                this.logger
            );
        }
        return { kind: 'executed' };
    }

    private async prepareModelToolCall(toolCall: ModelToolCall): Promise<PreparedModelToolCall> {
        if (this.stepAbortController.signal.aborted) {
            return {
                kind: 'terminal',
                toolCall,
                modelVisibleResult: this.cancelledToolResult(
                    this.buildToolCallFallbackSnapshot(toolCall.toolName)
                ),
            };
        }

        let prepared: PreparedToolCall;
        try {
            // The model was never offered an unlisted tool, so its call is refused as unknown.
            if (!this.toolManager.isListedForModel(toolCall.toolName)) {
                throw new Error(`Tool '${toolCall.toolName}' not found`);
            }
            prepared = await this.toolManager.prepareToolCall({
                toolName: toolCall.toolName,
                input: toolCall.input,
                toolCallId: toolCall.toolCallId,
                sessionId: this.sessionId,
                ...(this.runContext !== undefined ? { runContext: this.runContext } : {}),
            });
        } catch (error) {
            const modelVisibleResult = this.failedToolResult(
                toolCall.toolName,
                error,
                this.buildToolCallFallbackSnapshot(toolCall.toolName)
            );
            this.emitFallbackToolCall(toolCall, modelVisibleResult);
            return {
                kind: 'terminal',
                toolCall,
                modelVisibleResult,
            };
        }

        if (prepared.kind === 'terminal') {
            if ('call' in prepared) {
                this.emitToolCall(toolCall, prepared.call);
            } else {
                this.emitFallbackToolCall(toolCall, prepared.modelVisibleResult);
            }
        } else {
            this.emitToolCall(toolCall, prepared.call);
        }

        return { kind: 'prepared', toolCall, prepared };
    }

    private async executePreparedModelToolCall(
        preparedCall: PreparedModelToolCall,
        deferrable: boolean
    ): Promise<ToolExecutionResult> {
        try {
            if (preparedCall.kind === 'terminal') {
                return preparedCall.modelVisibleResult;
            }

            const { prepared } = preparedCall;
            if (prepared.kind === 'terminal') {
                return prepared.modelVisibleResult;
            }

            if (prepared.kind === 'ready') {
                return this.executePreparedToolCallWithAbort(
                    prepared.call,
                    this.resolveModelToolExecutionIdentity(preparedCall.toolCall.toolCallId)
                );
            }

            const identity = this.resolveToolApprovalIdentity();
            const recorded = await this.toolManager.recordApprovalRequest(prepared, identity);
            const approval = await this.requestApprovalDecisionWithAbort(recorded, deferrable);
            if (approval.kind === 'terminal') {
                return approval.modelVisibleResult;
            }
            const decision = approvalResponseToDecisionInput(approval.response);
            const applied = await this.toolManager.applyApprovalDecision(recorded, decision);
            if (applied.kind === 'terminal') {
                return applied.modelVisibleResult;
            }

            return this.executePreparedToolCallWithAbort(
                applied.call,
                this.resolveModelToolExecutionIdentity(preparedCall.toolCall.toolCallId)
            );
        } catch (error) {
            if (error instanceof ApprovalDeferredError) throw error;
            return this.failedToolResult(
                preparedCall.toolCall.toolName,
                error,
                this.getPreparedToolCallSnapshot(preparedCall)
            );
        }
    }

    private emitFallbackToolCall(
        toolCall: ModelToolCall,
        executionResult: ToolExecutionResult
    ): void {
        this.emitToolCall(toolCall, {
            input: this.getToolCallInputForEvent(toolCall.input),
            presentationSnapshot:
                executionResult.presentationSnapshot ??
                this.buildToolCallFallbackSnapshot(toolCall.toolName),
            toolName: toolCall.toolName,
        });
    }

    private async executePreparedToolCallWithAbort(
        call: Parameters<ToolManager['executePreparedToolCall']>[0],
        executionIdentity: ToolExecutionIdentity
    ): Promise<ToolExecutionResult> {
        const abortSignal = this.stepAbortController.signal;
        let abortHandler: (() => void) | null = null;
        const abortPromise = new Promise<ToolExecutionResult>((resolve) => {
            abortHandler = () => {
                this.logger.debug(`Tool ${call.toolName} cancelled during execution`);
                resolve(this.cancelledToolResult(call.presentationSnapshot, call));
            };
            abortSignal.addEventListener('abort', abortHandler, { once: true });
        });

        try {
            return await Promise.race([
                this.toolManager.executePreparedToolCall(call, {
                    sessionId: this.sessionId,
                    abortSignal,
                    executionIdentity,
                    ...(this.runContext !== undefined ? { runContext: this.runContext } : {}),
                }),
                abortPromise,
            ]);
        } finally {
            if (abortHandler) {
                abortSignal.removeEventListener('abort', abortHandler);
            }
        }
    }

    private async requestApprovalDecisionWithAbort(
        recorded: RecordedToolApproval,
        deferrable: boolean
    ): Promise<ApprovalWaitResult> {
        const abortSignal = this.stepAbortController.signal;
        if (abortSignal.aborted) {
            return {
                kind: 'terminal',
                modelVisibleResult: this.cancelledToolResult(
                    recorded.prepared.call.presentationSnapshot,
                    recorded.prepared.call
                ),
            };
        }

        let abortHandler: (() => void) | null = null;
        const abortPromise = new Promise<ApprovalWaitResult>((resolve) => {
            abortHandler = () => {
                this.logger.debug(
                    `Tool ${recorded.prepared.call.toolName} approval cancelled before execution`
                );
                resolve({
                    kind: 'terminal',
                    modelVisibleResult: this.cancelledToolResult(
                        recorded.prepared.call.presentationSnapshot,
                        recorded.prepared.call
                    ),
                });
            };
            abortSignal.addEventListener('abort', abortHandler, { once: true });
        });

        try {
            return await Promise.race([
                this.toolManager.requestApprovalDecision(recorded, { deferrable }).then(
                    (response): ApprovalWaitResult => ({ kind: 'response', response }),
                    (error: unknown) => {
                        if (
                            error instanceof ApprovalDeferredError &&
                            error.approvalId !== recorded.request.approvalId
                        ) {
                            throw new Error(
                                `Approval ${recorded.request.approvalId} was answered by a deferral of ${error.approvalId}`
                            );
                        }
                        throw error;
                    }
                ),
                abortPromise,
            ]);
        } finally {
            if (abortHandler) {
                abortSignal.removeEventListener('abort', abortHandler);
            }
        }
    }

    private cancelledToolResult(
        presentationSnapshot: ToolPresentationSnapshotV1,
        call?: Pick<ExecutableToolCall, 'approval' | 'meta'>
    ): ToolExecutionResult {
        return {
            result: { error: 'Cancelled by user', cancelled: true },
            presentationSnapshot,
            ...(call?.meta !== undefined ? { meta: call.meta } : {}),
            ...(call?.approval !== undefined ? call.approval : {}),
        };
    }

    private failedToolResult(
        toolName: string,
        error: unknown,
        presentationSnapshot: ToolPresentationSnapshotV1
    ): ToolExecutionResult {
        const message = toError(error, this.logger).message;
        this.logger.error(`Tool ${toolName} failed before execution result was produced`, {
            error: message,
        });
        return {
            result: { error: message },
            presentationSnapshot,
        };
    }

    private getPreparedToolCallSnapshot(
        preparedCall: PreparedModelToolCall
    ): ToolPresentationSnapshotV1 {
        if (preparedCall.kind === 'terminal') {
            return (
                preparedCall.modelVisibleResult.presentationSnapshot ??
                this.buildToolCallFallbackSnapshot(preparedCall.toolCall.toolName)
            );
        }
        if ('call' in preparedCall.prepared) {
            return preparedCall.prepared.call.presentationSnapshot;
        }
        return (
            preparedCall.prepared.modelVisibleResult.presentationSnapshot ??
            this.buildToolCallFallbackSnapshot(preparedCall.toolCall.toolName)
        );
    }

    private async sanitizeModelToolResult(
        toolCall: ModelToolCall,
        executionResult: ToolExecutionResult
    ): Promise<SanitizedToolResult> {
        const success = this.isToolExecutionSuccessful(executionResult);
        return await sanitizeToolResult(
            executionResult.result,
            {
                artifactStore: this.resourceManager.getArtifactStore(),
                ...(executionResult.display !== undefined
                    ? { display: executionResult.display }
                    : {}),
                ...(executionResult.resultPresentation !== undefined
                    ? { resultPresentation: executionResult.resultPresentation }
                    : {}),
                toolName: toolCall.toolName,
                toolCallId: toolCall.toolCallId,
                success,
            },
            this.logger
        );
    }

    /**
     * Keeps oversized tool output out of model history: the full text goes to the session's tool
     * output store and history keeps a head and tail preview that names `tool_output_read`. If
     * storing fails, the full text stays inline so nothing is lost.
     */
    private async storeOversizedToolOutputs(
        toolCalls: ModelToolCall[],
        results: SanitizedToolResult[]
    ): Promise<SanitizedToolResult[]> {
        const texts = results.map(toolResultText);
        const previewChars = planToolOutputSpills(
            results.flatMap((result, index) =>
                // A read of stored output is already bounded; storing it again could loop.
                toolCalls[index]?.toolName === TOOL_OUTPUT_READ_TOOL_NAME
                    ? []
                    : [
                          {
                              toolCallId: result.meta.toolCallId,
                              textLength: texts[index]?.length ?? 0,
                          },
                      ]
            ),
            toolOutputBudget(this.contextManager.getMaxInputTokens())
        );
        return await Promise.all(
            results.map(async (result, index) => {
                const chars = previewChars.get(result.meta.toolCallId);
                const text = texts[index];
                if (chars === undefined || text === undefined) return result;
                try {
                    await this.contextManager.saveToolOutput(result.meta.toolCallId, text);
                } catch (error) {
                    this.logger.warn(
                        `Failed to store tool output for ${result.meta.toolCallId}; keeping it inline: ${error instanceof Error ? error.message : String(error)}`
                    );
                    return result;
                }
                return withToolOutputPreview(result, text, chars);
            })
        );
    }

    private async persistModelToolResult(
        toolCall: ModelToolCall,
        executionResult: ToolExecutionResult,
        truncated: SanitizedToolResult
    ): Promise<void> {
        const success = this.isToolExecutionSuccessful(executionResult);
        const metadata = this.getToolExecutionMetadata(executionResult);
        const errorMessage = this.getToolExecutionErrorMessage(executionResult.result);

        await this.contextManager.addToolResult(
            toolCall.toolCallId,
            toolCall.toolName,
            truncated,
            metadata
        );

        this.eventBus.emit('llm:tool-result', {
            toolName: toolCall.toolName,
            ...(metadata?.presentationSnapshot !== undefined && {
                presentationSnapshot: metadata.presentationSnapshot,
            }),
            ...(metadata?.meta !== undefined && {
                meta: metadata.meta,
            }),
            callId: toolCall.toolCallId,
            success,
            sanitized: truncated,
            rawResult: executionResult.result,
            ...(!success && errorMessage !== null ? { error: errorMessage } : {}),
            ...(metadata?.requireApproval !== undefined && {
                requireApproval: metadata.requireApproval,
            }),
            ...(metadata?.approvalStatus !== undefined && {
                approvalStatus: metadata.approvalStatus,
            }),
        });
    }

    private emitToolCall(
        toolCall: ModelToolCall,
        call: Pick<ExecutableToolCall, 'input' | 'meta' | 'presentationSnapshot' | 'toolName'>
    ): void {
        this.eventBus.emit('llm:tool-call', {
            toolName: toolCall.toolName,
            ...(call.presentationSnapshot !== undefined && {
                presentationSnapshot: call.presentationSnapshot,
            }),
            args: call.input,
            ...(call.meta !== undefined ? { meta: call.meta } : {}),
            callId: toolCall.toolCallId,
            ...(this.runContext?.hostRuntime !== undefined && {
                hostRuntime: this.runContext.hostRuntime,
            }),
        });
    }

    private resolveToolApprovalIdentity(): {
        runId: string;
        turnId: string;
        modelStepId: string;
    } {
        const ids = this.runContext?.hostRuntime?.ids;
        return {
            runId: ids?.runId ?? this.sessionId,
            turnId: ids?.turnId ?? 'in-memory-turn',
            modelStepId: ids?.modelStepId ?? this.currentModelStepId,
        };
    }

    private resolveModelToolExecutionIdentity(toolCallId: string): ToolExecutionIdentity {
        const ids = this.runContext?.hostRuntime?.ids;
        return {
            runId: ids?.runId ?? this.sessionId,
            turnId: ids?.turnId ?? 'in-memory-turn',
            modelStepId: ids?.modelStepId ?? this.currentModelStepId,
            toolCallId,
        };
    }

    private getToolExecutionMetadata(executionResult: ToolExecutionResult):
        | {
              presentationSnapshot?: ToolPresentationSnapshotV1;
              meta?: ToolCallMetadata;
              requireApproval?: boolean;
              approvalStatus?: 'approved' | 'rejected';
          }
        | undefined {
        const metadata: {
            presentationSnapshot?: ToolPresentationSnapshotV1;
            meta?: ToolCallMetadata;
            requireApproval?: boolean;
            approvalStatus?: 'approved' | 'rejected';
        } = {};
        if (executionResult.presentationSnapshot !== undefined) {
            metadata.presentationSnapshot = executionResult.presentationSnapshot;
        }
        if (executionResult.meta !== undefined) {
            metadata.meta = executionResult.meta;
        }
        if (executionResult.requireApproval !== undefined) {
            metadata.requireApproval = executionResult.requireApproval;
        }
        if (executionResult.approvalStatus !== undefined) {
            metadata.approvalStatus = executionResult.approvalStatus;
        }
        return Object.keys(metadata).length > 0 ? metadata : undefined;
    }

    private isToolExecutionSuccessful(executionResult: ToolExecutionResult): boolean {
        return this.getToolExecutionErrorMessage(executionResult.result) === null;
    }

    private getToolExecutionErrorMessage(result: unknown): string | null {
        if (result && typeof result === 'object' && 'error' in result) {
            const error = result.error;
            if (error == null) return null;
            if (typeof error === 'object') {
                if (
                    'message' in error &&
                    typeof error.message === 'string' &&
                    error.message.length > 0
                ) {
                    return error.message;
                }
                return safeStringify(error, 2000);
            }
            return String(error);
        }
        return null;
    }

    private getToolCallInputForEvent(input: unknown): Record<string, unknown> {
        return input !== null && typeof input === 'object' && !Array.isArray(input)
            ? (input as Record<string, unknown>)
            : {};
    }

    private buildToolCallFallbackSnapshot(toolName: string): ToolPresentationSnapshotV1 {
        return {
            version: 1,
            source: {
                type: toolName.startsWith(MCP_TOOL_PREFIX) ? 'mcp' : 'local',
            },
            header: {
                title: toolName.replace(/[_-]+/g, ' '),
            },
        };
    }

    /**
     * Constants for pruning thresholds. The protected budget scales with the model's input
     * window so large-window models keep more recent tool output visible.
     */
    private static readonly PRUNE_PROTECT_MIN = 40_000; // Always keep at least 40K tokens of tool outputs
    private static readonly PRUNE_PROTECT_WINDOW_RATIO = 0.3; // Or 30% of the input window, if larger
    private static readonly PRUNE_MINIMUM = 20_000; // Only prune if we can save 20K+

    private getPruneProtectTokens(): number {
        return Math.max(
            TurnExecutor.PRUNE_PROTECT_MIN,
            Math.floor(
                this.contextManager.getMaxInputTokens() * TurnExecutor.PRUNE_PROTECT_WINDOW_RATIO
            )
        );
    }

    /**
     * Emits `context:pruned-tool-call-repeated` for each call in the latest assistant message that
     * repeats a call whose result was already pruned. This is a no-progress signal for hosts;
     * the executor never stops the run because of it.
     */
    private reportRepeatedPrunedToolCalls(history: Readonly<InternalMessage[]>): void {
        for (const repeat of findRepeatedPrunedToolCalls(history)) {
            this.logger.warn(
                `Model repeated ${repeat.toolName} after its earlier result was pruned (${repeat.repeatCount}x)`
            );
            try {
                this.eventBus.emit('context:pruned-tool-call-repeated', repeat);
            } catch (error) {
                // Alert-only signal: a failing listener must not stop the run.
                this.logger.warn(
                    `A context:pruned-tool-call-repeated listener failed: ${error instanceof Error ? error.message : String(error)}`
                );
            }
        }
    }

    /**
     * Prunes old tool outputs by marking them with compactedAt timestamp.
     * Does NOT modify content - transformation happens at format time in
     * ContextManager.prepareModelHistory().
     *
     * Algorithm:
     * 1. Go backwards through history (most recent first)
     * 2. Stop at summary message (only process post-summary messages)
     * 3. Count tool message tokens
     * 4. If total exceeds the protected budget, mark older ones for pruning
     * 5. Never prune results the model has not seen yet
     * 6. Only prune if savings exceed PRUNE_MINIMUM
     */
    private async pruneOldToolOutputs(
        history: Readonly<InternalMessage[]>
    ): Promise<{ prunedCount: number; savedTokens: number }> {
        const protectTokens = this.getPruneProtectTokens();
        let totalToolTokens = 0;
        let prunedTokens = 0;
        const toPrune: string[] = []; // Message IDs to mark

        // Tool results after the latest assistant message have not been sent to the model yet.
        // They count toward the protected budget but are never pruned, so the model always sees
        // every result at least once.
        let seenByModel = false;

        // Go backwards through history (most recent first)
        for (let i = history.length - 1; i >= 0; i--) {
            const msg = history[i];
            if (!msg) continue;

            // Stop at summary message - only prune AFTER the summary
            if (msg.metadata?.isSummary === true) break;

            if (msg.role === 'assistant') seenByModel = true;

            // Only process tool messages
            if (msg.role !== 'tool') continue;

            // Skip already pruned messages
            if (msg.compactedAt) continue;

            // Tool message content is always an array after sanitization
            if (!Array.isArray(msg.content)) continue;

            const tokens = this.estimateToolTokens(msg.content);
            totalToolTokens += tokens;

            // If we've exceeded protection threshold, mark for pruning
            if (seenByModel && totalToolTokens > protectTokens && msg.id) {
                prunedTokens += tokens;
                toPrune.push(msg.id);
            }
        }

        // Only prune if significant savings
        if (prunedTokens > TurnExecutor.PRUNE_MINIMUM && toPrune.length > 0) {
            const markedCount = await this.contextManager.markMessagesAsCompacted(toPrune);

            this.eventBus.emit('context:pruned', {
                prunedCount: markedCount,
                savedTokens: prunedTokens,
            });

            this.logger.debug(`Pruned ${markedCount} tool outputs, saving ~${prunedTokens} tokens`);

            return { prunedCount: markedCount, savedTokens: prunedTokens };
        }

        return { prunedCount: 0, savedTokens: 0 };
    }

    /**
     * Estimates tokens for tool message content using simple heuristic (length/4).
     * Used for pruning decisions only - actual token counts come from API.
     *
     * Tool message content is always Array<TextPart | ImagePart | FilePart | ResourcePart | UIResourcePart>
     * after sanitization via SanitizedToolResult.
     */
    private estimateToolTokens(
        content: Array<TextPart | ImagePart | FilePart | ResourcePart | UIResourcePart>
    ): number {
        return content.reduce((sum, part) => {
            if (part.type === 'text') {
                return sum + Math.ceil(part.text.length / 4);
            }
            // Images/files contribute ~1000 tokens estimate
            if (part.type === 'image' || part.type === 'file' || part.type === 'resource') {
                return sum + 1000;
            }
            // UIResourcePart - minimal token contribution
            return sum;
        }, 0);
    }

    /**
     * Cleanup resources when execution scope exits.
     * Called automatically by the turn driver on normal exit, throw, or abort.
     */
    private cleanup(): void {
        this.logger.debug('TurnExecutor cleanup triggered');

        // Abort any pending operations for current step
        if (!this.stepAbortController.signal.aborted) {
            this.stepAbortController.abort();
        }
    }

    /**
     * Check if context should be compacted based on estimated token count.
     * Uses the threshold percentage from compaction config to trigger earlier (e.g., at 90%).
     *
     * @param estimatedTokens Estimated token count from the current context
     * @returns true if compaction is needed before making the LLM call
     */
    private shouldCompact(estimatedTokens: number): boolean {
        if (!this.modelLimits || !this.compactionStrategy) {
            return false;
        }
        return this.compactionStrategy.shouldCompact(estimatedTokens, this.modelLimits);
    }

    /**
     * Check if context should be compacted based on actual token count from API response.
     * This is a post-response check using real token counts rather than estimates.
     *
     * @param actualTokens Actual input token count from the API response
     * @returns true if compaction is needed
     */
    private shouldCompactFromActual(actualTokens: number): boolean {
        if (!this.modelLimits || !this.compactionStrategy) {
            return false;
        }
        return this.compactionStrategy.shouldCompact(actualTokens, this.modelLimits);
    }

    /**
     * Compact context by generating a summary and adding it to the same session.
     *
     * The summary message is added to the conversation history with `isSummary: true` metadata.
     * When the context is loaded via getFormattedMessagesForLLM(), filterCompacted() will
     * exclude all messages before the summary, effectively compacting the context.
     *
     * @param originalTokens The estimated input token count that triggered overflow
     * @param contributorContext Context for system prompt contributors (needed for accurate token estimation)
     * @param tools Tool definitions (needed for accurate token estimation)
     * @param modelHistory The model history as just loaded; compaction summarizes this load
     * @param mustFitTokens The window the next request must fit. When compaction shrinks nothing
     *   and the input is over it, the turn stops with a clear error and no `context:compacted`
     *   event (sending would only fail with the provider's raw overflow error). History is untouched.
     * @returns the model history as loaded after compaction, or null if compaction was skipped
     */
    private async compactContext(
        originalTokens: number,
        contributorContext: DynamicContributorContext,
        tools: Record<string, { name?: string; description?: string; parameters?: unknown }>,
        modelHistory: ModelHistoryLoad,
        mustFitTokens: number
    ): Promise<ModelHistoryLoad | null> {
        if (!this.compactionStrategy) {
            return null;
        }
        const stopIfStillTooLong = () => {
            if (originalTokens > mustFitTokens) {
                throw ContextError.compactionFailed(
                    this.llmContext.model,
                    originalTokens,
                    mustFitTokens
                );
            }
        };

        this.logger.info(
            `Context overflow detected (${originalTokens} tokens), checking if compression is possible`
        );

        const history = modelHistory.messages;
        const { filterCompacted } = await import('../../context/utils.js');
        const originalFiltered = filterCompacted(history);
        const originalMessages = originalFiltered.length;

        // Pre-check if history is long enough for compaction (need at least 4 messages for meaningful summary)
        if (history.length < 4) {
            this.logger.debug('Compaction skipped: history too short to summarize');
            stopIfStillTooLong();
            return null;
        }

        // Emit event BEFORE the LLM summarization call so UI shows indicator during compaction
        this.eventBus.emit('context:compacting', {
            estimatedTokens: originalTokens,
        });

        // Generate summary message(s) - this makes an LLM call
        const summaryMessages = await this.compactionStrategy.compact(history, {
            sessionId: this.sessionId,
            model: this.model,
            logger: this.logger,
        });

        if (summaryMessages.length === 0) {
            stopIfStillTooLong();
            // Compaction returned empty - nothing to summarize (e.g., already compacted)
            // Still emit context:compacted to clear the UI's compacting state
            this.logger.debug(
                'Compaction skipped: strategy returned no summary (likely already compacted or nothing to summarize)'
            );
            this.eventBus.emit('context:compacted', {
                originalTokens,
                compactedTokens: originalTokens, // No change
                originalMessages,
                compactedMessages: originalMessages, // No change
                strategy: this.compactionStrategy.name,
                reason: 'overflow',
            });
            return null;
        }

        // Add summary to history - filterCompacted() will exclude pre-summary messages at read-time
        for (const summary of summaryMessages) {
            await this.contextManager.addMessage(summary);
        }

        // Reset actual token tracking since context has fundamentally changed
        // The formula (lastInput + lastOutput + newEstimate) is no longer valid after compaction
        this.contextManager.resetActualTokenTracking();

        // Get accurate token estimate after compaction using the same method as /context command
        // This ensures consistency between what we report and what /context shows
        const compactedHistory = await this.contextManager.loadModelHistory();
        const afterEstimate = await this.contextManager.getContextTokenEstimate(
            contributorContext,
            tools,
            compactedHistory
        );
        const compactedTokens = afterEstimate.estimated;
        const compactedMessages = afterEstimate.stats.filteredMessageCount;

        this.eventBus.emit('context:compacted', {
            originalTokens,
            compactedTokens,
            originalMessages,
            compactedMessages,
            strategy: this.compactionStrategy.name,
            reason: 'overflow',
        });

        this.logger.info(
            `Compaction complete: ${originalTokens} → ~${compactedTokens} tokens ` +
                `(${originalMessages} → ${compactedMessages} messages after filtering)`
        );

        return compactedHistory;
    }

    /**
     * Set telemetry span attributes for token usage.
     */
    private setTelemetryAttributes(usage: TokenUsage | null): void {
        const activeSpan = trace.getActiveSpan();
        if (!activeSpan || !usage) {
            return;
        }

        if (usage.inputTokens !== undefined) {
            activeSpan.setAttribute('gen_ai.usage.input_tokens', usage.inputTokens);
        }
        if (usage.outputTokens !== undefined) {
            activeSpan.setAttribute('gen_ai.usage.output_tokens', usage.outputTokens);
        }
        if (usage.totalTokens !== undefined) {
            activeSpan.setAttribute('gen_ai.usage.total_tokens', usage.totalTokens);
        }
        if (usage.reasoningTokens !== undefined) {
            activeSpan.setAttribute('gen_ai.usage.reasoning_tokens', usage.reasoningTokens);
        }
    }

    private getContextInputTokens(usage: TokenUsage): number | null {
        if (usage.inputTokens === undefined) return null;
        return usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
    }

    /**
     * Map provider errors to DextoRuntimeError.
     */
    private mapProviderError(err: unknown): Error {
        return mapCoreProviderError({
            error: err,
            provider: this.llmContext.provider,
            model: this.llmContext.model,
            sessionId: this.sessionId,
        });
    }
}

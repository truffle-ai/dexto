import { beforeEach, describe, expect, it, vi } from 'vitest';
import { realpathSync } from 'node:fs';
import type React from 'react';
import { LLMErrorCode, type QueuedMessage, type StreamingEvent } from '@dexto/core';
import type { Message, UIState, SessionState } from '../state/types.js';
import { processStream } from './processStream.js';
import type { ApprovalRequest } from '../components/ApprovalPrompt.js';

const { captureAnalyticsMock } = vi.hoisted(() => ({
    captureAnalyticsMock: vi.fn(),
}));

vi.mock('../host/index.js', () => ({
    captureAnalytics: captureAnalyticsMock,
}));

type SetStateAction<T> = React.SetStateAction<T>;
type Dispatch<T> = React.Dispatch<SetStateAction<T>>;

function isStateUpdater<T>(action: SetStateAction<T>): action is (prev: T) => T {
    return typeof action === 'function';
}

function createState<T>(initial: T): { get: () => T; set: Dispatch<T> } {
    let state = initial;
    return {
        get: () => state,
        set: (action: SetStateAction<T>) => {
            state = isStateUpdater(action) ? action(state) : action;
        },
    };
}

async function* eventStream(events: StreamingEvent[]) {
    for (const event of events) {
        yield event;
    }
}

function llmResponse(overrides: Partial<Extract<StreamingEvent, { name: 'llm:response' }>>) {
    return {
        name: 'llm:response',
        sessionId: 'test-session',
        content: 'Hello',
        provider: 'openai',
        model: 'gpt-4',
        finishReason: 'stop',
        tokenUsage: {
            inputTokens: 1,
            outputTokens: 1,
            totalTokens: 2,
        },
        ...overrides,
    } satisfies Extract<StreamingEvent, { name: 'llm:response' }>;
}

function createSetters({
    steerMessages: initialSteerMessages = [],
    queuedMessages: initialQueuedMessages = [],
}: {
    steerMessages?: QueuedMessage[];
    queuedMessages?: QueuedMessage[];
} = {}) {
    const messages = createState<Message[]>([]);
    const pendingMessages = createState<Message[]>([]);
    const dequeuedBuffer = createState<Message[]>([]);
    const steerMessages = createState<QueuedMessage[]>(initialSteerMessages);
    const queuedMessages = createState<QueuedMessage[]>(initialQueuedMessages);
    const ui = createState<UIState>({
        isProcessing: false,
        isCancelling: false,
        isThinking: false,
        isCompacting: false,
        activeOverlay: 'none',
        showReasoning: true,
        exitWarningShown: false,
        exitWarningTimestamp: null,
        mcpWizardServerType: null,
        copyModeEnabled: false,
        pendingModelSwitch: null,
        selectedMcpServer: null,
        historySearch: {
            isActive: false,
            query: '',
            matchIndex: 0,
            originalInput: '',
            lastMatch: '',
        },
        promptAddWizard: null,
        autoApproveEdits: false,
        todoExpanded: true,
        chatgptRateLimitStatus: null,
        insufficientCredits: null,
        planModeActive: false,
        planModeInitialized: false,
        commandOutput: null,
        bypassPermissions: false,
    });
    const session = createState<SessionState>({
        id: 'test-session',
        hasActiveSession: true,
        modelName: 'test-model',
    });

    const createNoopDispatch =
        <T>(): React.Dispatch<React.SetStateAction<T>> =>
        () =>
            undefined;

    return {
        getMessages: messages.get,
        getPendingMessages: pendingMessages.get,
        getSteerMessages: steerMessages.get,
        getQueuedMessages: queuedMessages.get,
        getUi: ui.get,
        setters: {
            setMessages: messages.set,
            setPendingMessages: pendingMessages.set,
            setDequeuedBuffer: dequeuedBuffer.set,
            setUi: ui.set,
            setSession: session.set,
            setSteerMessages: steerMessages.set,
            setQueuedMessages: queuedMessages.set,
            setApproval: createNoopDispatch<ApprovalRequest | null>(),
            setApprovalQueue: createNoopDispatch<ApprovalRequest[]>(),
        },
    };
}

describe('processStream (reasoning)', () => {
    it('continues automatically for ordinary requests when session auto-approval is enabled', async () => {
        const { setters } = createSetters();
        const approval = createState<ApprovalRequest | null>(null);
        const emit = vi.fn();
        await processStream(
            eventStream([
                {
                    name: 'approval:request',
                    approvalId: 'ordinary',
                    type: 'tool_approval',
                    sessionId: 'test-session',
                    timestamp: new Date(),
                    metadata: {
                        toolName: 'bash_exec',
                        toolCallId: 'call',
                        args: { command: 'pnpm test' },
                    },
                },
            ]),
            { ...setters, setApproval: approval.set },
            {
                useStreaming: true,
                autoApproveEditsRef: { current: false },
                bypassPermissionsRef: { current: true },
                eventBus: { emit },
            }
        );
        expect(emit).toHaveBeenCalledWith(
            'approval:response',
            expect.objectContaining({
                approvalId: 'ordinary',
                status: 'approved',
            })
        );
        expect(approval.get()).toBeNull();
    });

    it('keeps a mandatory manual request visible in auto-approve mode', async () => {
        const { setters } = createSetters();
        const approval = createState<ApprovalRequest | null>(null);
        const emit = vi.fn();
        await processStream(
            eventStream([
                {
                    name: 'approval:request',
                    approvalId: 'mandatory',
                    type: 'tool_approval',
                    sessionId: 'test-session',
                    timestamp: new Date(),
                    autoApproval: 'disallowed',
                    metadata: { toolName: 'write_file', toolCallId: 'call', args: {} },
                },
            ]),
            { ...setters, setApproval: approval.set },
            {
                useStreaming: true,
                autoApproveEditsRef: { current: true },
                bypassPermissionsRef: { current: true },
                eventBus: { emit },
            }
        );
        expect(emit).not.toHaveBeenCalledWith('approval:response', expect.anything());
        expect(approval.get()?.approvalId).toBe('mandatory');
    });

    it('accepts workspace edits in accept-edits mode and keeps keyed edits outside it asking', async () => {
        const { setters } = createSetters();
        const approval = createState<ApprovalRequest | null>(null);
        const emit = vi.fn();
        await processStream(
            eventStream([
                {
                    name: 'approval:request',
                    approvalId: 'workspace-edit',
                    type: 'tool_approval',
                    sessionId: 'test-session',
                    timestamp: new Date(),
                    metadata: { toolName: 'edit_file', toolCallId: 'call-1', args: {} },
                },
                {
                    name: 'approval:request',
                    approvalId: 'workspace-keyed-edit',
                    type: 'tool_approval',
                    sessionId: 'test-session',
                    timestamp: new Date(),
                    metadata: {
                        toolName: 'write_file',
                        toolCallId: 'call-3',
                        args: {},
                        approvalKey: `directory:${realpathSync(process.cwd())}:operation:write`,
                    },
                },
                {
                    name: 'approval:request',
                    approvalId: 'outside-edit',
                    type: 'tool_approval',
                    sessionId: 'test-session',
                    timestamp: new Date(),
                    metadata: {
                        toolName: 'edit_file',
                        toolCallId: 'call-2',
                        args: {},
                        approvalKey: 'directory:/outside-dexto-workspace:operation:edit',
                    },
                },
            ]),
            { ...setters, setApproval: approval.set },
            {
                useStreaming: true,
                autoApproveEditsRef: { current: true },
                bypassPermissionsRef: { current: false },
                eventBus: { emit },
            }
        );
        expect(emit).toHaveBeenCalledWith(
            'approval:response',
            expect.objectContaining({ approvalId: 'workspace-edit', status: 'approved' })
        );
        expect(emit).toHaveBeenCalledWith(
            'approval:response',
            expect.objectContaining({ approvalId: 'workspace-keyed-edit', status: 'approved' })
        );
        expect(emit).not.toHaveBeenCalledWith(
            'approval:response',
            expect.objectContaining({ approvalId: 'outside-edit' })
        );
        expect(approval.get()?.approvalId).toBe('outside-edit');
    });

    beforeEach(() => {
        captureAnalyticsMock.mockClear();
    });

    it('removes only dequeued queue ids from steer and follow-up state', async () => {
        const steer: QueuedMessage = {
            id: 'steer-1',
            content: [{ type: 'text', text: 'active steer' }],
            queuedAt: Date.now(),
            kind: 'default',
        };
        const followUp: QueuedMessage = {
            id: 'follow-up-1',
            content: [{ type: 'text', text: 'later' }],
            queuedAt: Date.now(),
            kind: 'default',
        };
        const { getSteerMessages, getQueuedMessages, setters } = createSetters({
            steerMessages: [steer],
            queuedMessages: [followUp],
        });

        await processStream(
            eventStream([
                {
                    name: 'message:dequeued',
                    sessionId: 'test-session',
                    count: 1,
                    ids: [steer.id],
                    queue: 'steer',
                    coalesced: false,
                    content: steer.content,
                    messages: [steer],
                },
            ]),
            setters,
            {
                useStreaming: true,
                autoApproveEditsRef: { current: false },
                bypassPermissionsRef: { current: false },
                eventBus: { emit: vi.fn() },
            }
        );

        expect(getSteerMessages()).toEqual([]);
        expect(getQueuedMessages()).toEqual([followUp]);
    });

    it('renders blocked interactions as final assistant messages', async () => {
        const { getMessages, getUi, setters } = createSetters();

        await processStream(
            eventStream([
                { name: 'llm:thinking', sessionId: 'test-session' },
                {
                    name: 'interaction:blocked',
                    sessionId: 'test-session',
                    content: 'Error: blocked by policy',
                    provider: 'openai',
                    model: 'gpt-4',
                    messageId: 'blocked-message',
                },
            ]),
            setters,
            {
                useStreaming: true,
                autoApproveEditsRef: { current: false },
                bypassPermissionsRef: { current: false },
                eventBus: { emit: vi.fn() },
            }
        );

        expect(getUi().isThinking).toBe(false);
        expect(getMessages()).toEqual([
            expect.objectContaining({
                id: 'blocked-message',
                role: 'assistant',
                content: 'Error: blocked by policy',
                isStreaming: false,
            }),
        ]);
    });

    it('attaches streamed reasoning chunks to the assistant message', async () => {
        const { getMessages, getPendingMessages, setters } = createSetters();

        const events: StreamingEvent[] = [
            { name: 'llm:thinking', sessionId: 'test-session' },
            {
                name: 'llm:chunk',
                sessionId: 'test-session',
                chunkType: 'reasoning',
                content: 'R1',
            },
            {
                name: 'llm:chunk',
                sessionId: 'test-session',
                chunkType: 'reasoning',
                content: 'R2',
            },
            {
                name: 'llm:chunk',
                sessionId: 'test-session',
                chunkType: 'text',
                content: 'Hello',
            },
            llmResponse({
                content: 'Hello',
            }),
            {
                name: 'run:complete',
                sessionId: 'test-session',
                finishReason: 'stop',
                stepCount: 1,
                durationMs: 1,
            },
        ];

        const iterator = eventStream(events);

        await processStream(iterator, setters, {
            useStreaming: true,
            autoApproveEditsRef: { current: false },
            bypassPermissionsRef: { current: false },
            eventBus: { emit: vi.fn() },
        });

        expect(getPendingMessages()).toEqual([]);

        const assistantMessages = getMessages().filter((m) => m.role === 'assistant');
        expect(assistantMessages).toHaveLength(1);
        expect(assistantMessages[0]?.content).toBe('Hello');
        expect(assistantMessages[0]?.reasoning).toBe('R1R2');
    });

    it('does not duplicate reasoning when progressive splitting occurs', async () => {
        const { getMessages, setters } = createSetters();

        const longText = 'A'.repeat(120) + '\n\n' + 'B'.repeat(120) + '\n\n' + 'C'.repeat(120);

        const events: StreamingEvent[] = [
            { name: 'llm:thinking', sessionId: 'test-session' },
            {
                name: 'llm:chunk',
                sessionId: 'test-session',
                chunkType: 'reasoning',
                content: 'R',
            },
            {
                name: 'llm:chunk',
                sessionId: 'test-session',
                chunkType: 'text',
                content: longText,
            },
            llmResponse({
                content: longText,
            }),
            {
                name: 'run:complete',
                sessionId: 'test-session',
                finishReason: 'stop',
                stepCount: 1,
                durationMs: 1,
            },
        ];

        const iterator = eventStream(events);

        await processStream(iterator, setters, {
            useStreaming: true,
            autoApproveEditsRef: { current: false },
            bypassPermissionsRef: { current: false },
            eventBus: { emit: vi.fn() },
        });

        const assistantMessages = getMessages().filter((m) => m.role === 'assistant');

        // We should get at least 2 messages due to progressive splitting.
        expect(assistantMessages.length).toBeGreaterThanOrEqual(2);

        const messagesWithReasoning = assistantMessages.filter((m) => m.reasoning);
        expect(messagesWithReasoning).toHaveLength(1);
        expect(messagesWithReasoning[0]?.reasoning).toBe('R');
    });

    it.each([true, false])(
        'drops reasoning from an empty reply that is retried (streaming: %s)',
        async (useStreaming) => {
            const { getMessages, getPendingMessages, setters } = createSetters();

            const events: StreamingEvent[] = [
                { name: 'llm:thinking', sessionId: 'test-session' },
                {
                    name: 'llm:chunk',
                    sessionId: 'test-session',
                    chunkType: 'reasoning',
                    content: 'FIRST',
                },
                {
                    name: 'llm:retrying',
                    sessionId: 'test-session',
                    error: new Error('The model ended its reply without answering. Try again.'),
                    context: 'TurnExecutor.runModelStep',
                    attempt: 1,
                    maxRetries: 1,
                    provider: 'openai',
                    model: 'gpt-4',
                    reason: 'empty_response',
                },
                {
                    name: 'llm:chunk',
                    sessionId: 'test-session',
                    chunkType: 'reasoning',
                    content: 'SECOND',
                },
                {
                    name: 'llm:chunk',
                    sessionId: 'test-session',
                    chunkType: 'text',
                    content: 'Hello',
                },
                llmResponse({
                    content: 'Hello',
                    reasoning: 'SECOND',
                }),
                {
                    name: 'run:complete',
                    sessionId: 'test-session',
                    finishReason: 'stop',
                    stepCount: 1,
                    durationMs: 1,
                },
            ];

            await processStream(eventStream(events), setters, {
                useStreaming,
                autoApproveEditsRef: { current: false },
                bypassPermissionsRef: { current: false },
                eventBus: { emit: vi.fn() },
            });

            expect(getPendingMessages()).toEqual([]);
            const assistantMessages = getMessages().filter((m) => m.role === 'assistant');
            expect(assistantMessages).toHaveLength(1);
            expect(assistantMessages[0]?.content).toBe('Hello');
            expect(assistantMessages[0]?.reasoning).toBe('SECOND');
        }
    );

    it('includes reasoning in non-streaming mode (accumulated from chunks)', async () => {
        const { getMessages, setters } = createSetters();

        const events: StreamingEvent[] = [
            { name: 'llm:thinking', sessionId: 'test-session' },
            {
                name: 'llm:chunk',
                sessionId: 'test-session',
                chunkType: 'reasoning',
                content: 'R',
            },
            {
                name: 'llm:chunk',
                sessionId: 'test-session',
                chunkType: 'text',
                content: 'Hello',
            },
            llmResponse({
                content: 'Hello',
            }),
            {
                name: 'run:complete',
                sessionId: 'test-session',
                finishReason: 'stop',
                stepCount: 1,
                durationMs: 1,
            },
        ];

        const iterator = eventStream(events);

        await processStream(iterator, setters, {
            useStreaming: false,
            autoApproveEditsRef: { current: false },
            bypassPermissionsRef: { current: false },
            eventBus: { emit: vi.fn() },
        });

        const assistantMessages = getMessages().filter((m) => m.role === 'assistant');
        expect(assistantMessages).toHaveLength(1);
        expect(assistantMessages[0]?.content).toBe('Hello');
        expect(assistantMessages[0]?.reasoning).toBe('R');
    });

    it('does not duplicate reasoning in non-streaming mode when reasoning is emitted before a tool call', async () => {
        const { getMessages, setters } = createSetters();

        const events: StreamingEvent[] = [
            { name: 'llm:thinking', sessionId: 'test-session' },
            {
                name: 'llm:chunk',
                sessionId: 'test-session',
                chunkType: 'reasoning',
                content: 'R',
            },
            {
                name: 'llm:tool-call',
                sessionId: 'test-session',
                toolName: 'test-tool',
                callId: 'call-1',
                args: {},
            },
            llmResponse({
                content: 'Final',
                reasoning: 'R',
            }),
            {
                name: 'run:complete',
                sessionId: 'test-session',
                finishReason: 'stop',
                stepCount: 1,
                durationMs: 1,
            },
        ];

        const iterator = eventStream(events);

        await processStream(iterator, setters, {
            useStreaming: false,
            autoApproveEditsRef: { current: false },
            bypassPermissionsRef: { current: false },
            eventBus: { emit: vi.fn() },
        });

        const assistantMessages = getMessages().filter((m) => m.role === 'assistant');
        expect(assistantMessages).toHaveLength(2);

        expect(assistantMessages[0]?.content).toBe('');
        expect(assistantMessages[0]?.reasoning).toBe('R');

        expect(assistantMessages[1]?.content).toBe('Final');
        expect(assistantMessages[1]?.reasoning).toBeUndefined();
    });

    it('reports a fatal error once when the stream rethrows it', async () => {
        const { getMessages, setters } = createSetters();
        const error = new Error('Provider error 500');
        async function* failing(): AsyncGenerator<StreamingEvent> {
            yield { name: 'llm:error', sessionId: 'test-session', error };
            throw new Error('Provider error 500');
        }

        await processStream(failing(), setters, {
            useStreaming: true,
            autoApproveEditsRef: { current: false },
            bypassPermissionsRef: { current: false },
            eventBus: { emit: vi.fn() },
        });

        const faults = getMessages().filter((each) => each.content.includes('Provider error 500'));
        expect(faults).toHaveLength(1);
        expect(faults[0]?.systemKind).toBe('fault');
    });

    it('still reports a stream failure nothing has reported', async () => {
        const { getMessages, setters } = createSetters();
        async function* failing(): AsyncGenerator<StreamingEvent> {
            yield* [];
            throw new Error('socket closed');
        }

        await processStream(failing(), setters, {
            useStreaming: true,
            autoApproveEditsRef: { current: false },
            bypassPermissionsRef: { current: false },
            eventBus: { emit: vi.fn() },
        });

        expect(getMessages().at(-1)).toMatchObject({
            content: 'Stream error: socket closed',
            systemKind: 'fault',
        });
    });

    it('clears the compacting indicator when a compaction ends the turn with a fatal error', async () => {
        const { getUi, setters } = createSetters();
        setters.setUi((prev) => ({ ...prev, isCompacting: true, isProcessing: true }));
        const error = Object.assign(
            new Error('This chat is too long for small-model, and summarizing it to fit failed.'),
            { code: 'context_compaction_failed' }
        );

        await processStream(
            eventStream([{ name: 'llm:error', sessionId: 'test-session', error }]),
            setters,
            {
                useStreaming: true,
                autoApproveEditsRef: { current: false },
                bypassPermissionsRef: { current: false },
                eventBus: { emit: vi.fn() },
            }
        );

        expect(getUi().isCompacting).toBe(false);
        expect(getUi().isProcessing).toBe(false);
    });

    it('shows the billing recovery overlay for insufficient credits', async () => {
        const { getMessages, getUi, setters } = createSetters();

        const error = Object.assign(new Error('Insufficient Dexto credits. Balance: $0.00'), {
            code: LLMErrorCode.INSUFFICIENT_CREDITS,
            context: {
                balance: 0,
            },
            recovery: 'Run `dexto billing` to check your balance',
        });

        const events: StreamingEvent[] = [
            {
                name: 'llm:error',
                sessionId: 'test-session',
                error,
            },
        ];

        await processStream(eventStream(events), setters, {
            useStreaming: true,
            autoApproveEditsRef: { current: false },
            bypassPermissionsRef: { current: false },
            eventBus: { emit: vi.fn() },
        });

        const ui = getUi();
        expect(ui.activeOverlay).toBe('insufficient-credits');
        expect(ui.insufficientCredits).toEqual({ balanceUsd: 0 });
        expect(ui.isProcessing).toBe(false);

        const latestMessage = getMessages().at(-1);
        expect(latestMessage?.content).toContain('Out of Dexto credits');
        expect(latestMessage?.content).not.toContain('Error:');
    });

    it('captures analytics cost fields for priced llm responses', async () => {
        const { setters } = createSetters();

        const events: StreamingEvent[] = [
            { name: 'llm:thinking', sessionId: 'test-session' },
            llmResponse({
                content: 'Priced response',
                provider: 'openai',
                model: 'gpt-4',
                estimatedCost: 0.0015,
                costBreakdown: {
                    inputUsd: 0.001,
                    outputUsd: 0.0005,
                    reasoningUsd: 0,
                    cacheReadUsd: 0,
                    cacheWriteUsd: 0,
                    totalUsd: 0.0015,
                },
                tokenUsage: {
                    inputTokens: 10,
                    outputTokens: 20,
                    totalTokens: 30,
                },
            }),
            {
                name: 'run:complete',
                sessionId: 'test-session',
                finishReason: 'stop',
                stepCount: 1,
                durationMs: 1,
            },
        ];

        await processStream(eventStream(events), setters, {
            useStreaming: false,
            autoApproveEditsRef: { current: false },
            bypassPermissionsRef: { current: false },
            eventBus: { emit: vi.fn() },
        });

        expect(captureAnalyticsMock).toHaveBeenCalledWith(
            'dexto_llm_tokens_consumed',
            expect.objectContaining({
                source: 'cli',
                sessionId: 'test-session',
                estimatedCostUsd: 0.0015,
                inputCostUsd: 0.001,
                outputCostUsd: 0.0005,
                reasoningCostUsd: 0,
                cacheReadCostUsd: 0,
                cacheWriteCostUsd: 0,
            })
        );
    });
});

describe('processStream (stop)', () => {
    it('clears the stop state when a cancelled run ends its stream', async () => {
        const { setters, getUi } = createSetters();
        // What Escape leaves behind; agent.cancel() then ends the iterator without run:complete.
        setters.setUi((prev) => ({ ...prev, isProcessing: false, isCancelling: true }));

        await processStream(
            eventStream([{ name: 'llm:thinking', sessionId: 'test-session' }]),
            setters,
            {
                useStreaming: true,
                autoApproveEditsRef: { current: false },
                bypassPermissionsRef: { current: false },
                eventBus: { emit: vi.fn() },
            }
        );

        expect(getUi().isCancelling).toBe(false);
    });
});

import { generateText, type LanguageModel } from 'ai';
import type { InternalMessage, ToolCall } from '../../types.js';
import { isAssistantMessage, isToolMessage } from '../../types.js';
import type { Logger } from '../../../logger/v2/types.js';
import { filterCompacted } from '../../utils.js';
import { isOverflow, type ModelLimits } from '../overflow.js';
import type { CompactionRuntimeContext, CompactionSettings, CompactionStrategy } from '../types.js';

/**
 * Configuration options for ReactiveOverflowCompactionStrategy.
 */
export interface ReactiveOverflowOptions {
    /**
     * Number of recent turns to preserve (not summarize).
     * A "turn" is a user message + assistant response pair.
     * Default: 2
     */
    preserveLastNTurns?: number;

    /**
     * Maximum tokens for the summary output.
     * Default: 2000
     */
    maxSummaryTokens?: number;

    /**
     * Custom summary prompt template.
     * Use {conversation} as placeholder for formatted messages.
     */
    summaryPrompt?: string;
}

export interface ReactiveOverflowCompactionStrategyOptions {
    enabled?: boolean | undefined;
    maxContextTokens?: number | undefined;
    thresholdPercent?: number | undefined;
    strategy?: ReactiveOverflowOptions | undefined;
}

const DEFAULT_OPTIONS: Required<ReactiveOverflowOptions> = {
    preserveLastNTurns: 2,
    maxSummaryTokens: 2000,
    summaryPrompt: `You are a conversation summarizer creating a structured summary for session continuation.

Analyze the conversation and produce a summary in the following XML format:

<session_compaction>
  <conversation_history>
    A concise summary of what happened in the conversation:
    - Tasks attempted and their outcomes (success/failure/in-progress)
    - Important decisions made
    - Key information discovered (file paths, configurations, errors encountered)
    - Tools used and their results
  </conversation_history>

  <current_task>
    The most recent task or instruction the user requested that may still be in progress.
    Be specific - include the exact request and current status.
  </current_task>

  <important_context>
    Critical state that must be preserved:
    - File paths being worked on
    - Variable values or configurations
    - Error messages that need addressing
    - Any pending actions or next steps
  </important_context>
</session_compaction>

IMPORTANT: The assistant will continue working based on this summary. Ensure the current_task section clearly states what needs to be done next.

Conversation to summarize:
{conversation}`,
};

/**
 * Records the first message a summary preserves, so filterCompacted() cuts at that message. The
 * compaction input is the full history (manual) or the model history (overflow), so the summary's
 * `originalMessageCount` alone can't place the cut. Messages without an id keep the count.
 */
function firstPreservedMetadata(toKeep: readonly InternalMessage[]) {
    const id = toKeep[0]?.id;
    return id === undefined ? {} : { firstPreservedMessageId: id };
}

/**
 * ReactiveOverflowCompactionStrategy implements reactive compaction.
 *
 * Key behaviors:
 * - Triggers on overflow (after actual tokens exceed context limit)
 * - Uses LLM to generate intelligent summary of older messages
 * - Returns summary message to ADD to history (not replace)
 * - Read-time filtering via filterCompacted() excludes pre-summary messages
 *
 * This strategy is designed to work with TurnExecutor's main loop:
 * 1. After each step, check if overflow occurred
 * 2. If yes, generate summary and ADD it to history
 * 3. filterCompacted() in getFormattedMessages() excludes old messages
 * 4. Continue with fresh context (summary + recent messages)
 *
 * NOTE: This does NOT replace history. The summary message is ADDED,
 * and filterCompacted() handles excluding old messages at read-time.
 * This preserves full history for audit/recovery purposes.
 */
export class ReactiveOverflowCompactionStrategy implements CompactionStrategy {
    readonly name = 'reactive-overflow';

    private readonly settings: CompactionSettings;
    private readonly strategyOptions: Required<ReactiveOverflowOptions>;

    constructor(options: ReactiveOverflowCompactionStrategyOptions = {}) {
        this.settings = {
            enabled: options.enabled ?? true,
            maxContextTokens: options.maxContextTokens,
            thresholdPercent: options.thresholdPercent ?? 0.9,
        };
        this.strategyOptions = {
            ...DEFAULT_OPTIONS,
            ...(options.strategy ?? {}),
        };
    }

    getSettings(): CompactionSettings {
        return this.settings;
    }

    getModelLimits(modelContextWindow: number): ModelLimits {
        const capped =
            this.settings.enabled && this.settings.maxContextTokens !== undefined
                ? Math.min(modelContextWindow, this.settings.maxContextTokens)
                : modelContextWindow;

        return { contextWindow: capped };
    }

    shouldCompact(inputTokens: number, modelLimits: ModelLimits): boolean {
        if (!this.settings.enabled) {
            return false;
        }
        return isOverflow({ inputTokens }, modelLimits, this.settings.thresholdPercent);
    }

    async compact(
        history: readonly InternalMessage[],
        context: CompactionRuntimeContext
    ): Promise<InternalMessage[]> {
        if (!this.settings.enabled) {
            return [];
        }

        const { model, logger } = context;

        // Don't compact if history is too short
        if (history.length <= 2) {
            logger.debug(
                'ReactiveOverflowCompactionStrategy: History too short, skipping compaction'
            );
            return [];
        }

        // Check if there's already a summary in history
        // If so, we need to work with messages AFTER the summary only
        // Use reverse search to find the MOST RECENT summary (important for re-compaction)
        let existingSummaryIndex = -1;
        for (let i = history.length - 1; i >= 0; i--) {
            const msg = history[i];
            if (msg?.metadata?.isSummary === true || msg?.metadata?.isSessionSummary === true) {
                existingSummaryIndex = i;
                break;
            }
        }

        if (existingSummaryIndex !== -1) {
            const newMessages = history.length - existingSummaryIndex - 1;

            // If there are very few messages after the summary, skip compaction
            // (nothing meaningful to re-summarize)
            if (newMessages <= 4) {
                logger.debug(
                    `ReactiveOverflowCompactionStrategy: Only ${newMessages} messages after existing summary, skipping re-compaction`
                );
                return [];
            }

            // Work on what the model sees now: the summary, then the messages it kept and those
            // since. Older messages are already in the summary.
            const [existingSummary, ...messagesAfterSummary] = filterCompacted(history);
            if (existingSummary === undefined) {
                return [];
            }

            logger.info(
                `ReactiveOverflowCompactionStrategy: Found existing summary at index ${existingSummaryIndex}, ` +
                    `working with ${messagesAfterSummary.length} messages after it`
            );

            return this.compactSubset(
                existingSummary,
                messagesAfterSummary,
                history,
                model,
                logger
            );
        }

        // Split history into messages to summarize and messages to keep
        const { toSummarize, toKeep } = this.splitHistory(history);

        // If nothing to summarize, return empty (no summary needed)
        if (toSummarize.length === 0) {
            logger.debug('ReactiveOverflowCompactionStrategy: No messages to summarize');
            return [];
        }

        // Find the most recent user message to understand current task
        const currentTaskMessage = this.findCurrentTaskMessage(history);

        logger.info(
            `ReactiveOverflowCompactionStrategy: Summarizing ${toSummarize.length} messages, keeping ${toKeep.length}`
        );

        // Generate LLM summary of old messages with current task context
        const summary = await this.generateSummary(toSummarize, currentTaskMessage, model, logger);
        if (summary === null) {
            return [];
        }

        // Create summary message (will be ADDED to history, not replace)
        // originalMessageCount tells filterCompacted() how many messages were summarized
        const summaryMessage: InternalMessage = {
            role: 'assistant',
            assistantOutput: { status: 'complete' },
            content: [{ type: 'text', text: summary }],
            timestamp: Date.now(),
            metadata: {
                isSummary: true,
                summarizedAt: Date.now(),
                originalMessageCount: toSummarize.length,
                ...firstPreservedMetadata(toKeep),
                originalFirstTimestamp: toSummarize[0]?.timestamp,
                originalLastTimestamp: toSummarize[toSummarize.length - 1]?.timestamp,
            },
        };

        // Return just the summary message - caller adds it to history
        // filterCompacted() will handle excluding old messages at read-time
        return [summaryMessage];
    }

    /**
     * Handle re-compaction when there's already a summary in history.
     * The new summary replaces the existing one, so it summarizes the existing summary together
     * with the messages after it that are not kept: what only the existing summary still holds
     * (the chat before the first compaction) carries over into the new one.
     */
    private async compactSubset(
        existingSummary: InternalMessage,
        messagesAfterSummary: readonly InternalMessage[],
        fullHistory: readonly InternalMessage[],
        model: LanguageModel,
        logger: Logger
    ): Promise<InternalMessage[]> {
        // Split the subset into messages to summarize and keep
        const { toSummarize, toKeep } = this.splitHistory(messagesAfterSummary);

        if (toSummarize.length === 0) {
            logger.debug('ReactiveOverflowCompactionStrategy: No messages to summarize in subset');
            return [];
        }

        // Get current task from the full history
        const currentTaskMessage = this.findCurrentTaskMessage(fullHistory);

        logger.info(
            `ReactiveOverflowCompactionStrategy (re-compact): Summarizing ${toSummarize.length} messages after existing summary, keeping ${toKeep.length}`
        );

        // Generate summary, starting from the existing one
        const summary = await this.generateSummary(
            [existingSummary, ...toSummarize],
            currentTaskMessage,
            model,
            logger
        );
        if (summary === null) {
            return [];
        }

        // Create summary message
        // originalMessageCount is an index into this compaction's input: the full history for a
        // manual compaction, the model history for an overflow one. Readers that haven't upgraded
        // still use it; filterCompacted() cuts at firstPreservedMessageId instead.
        const firstKept = toKeep[0];
        const absoluteOriginalMessageCount =
            firstKept === undefined ? fullHistory.length : fullHistory.indexOf(firstKept);

        const summaryMessage: InternalMessage = {
            role: 'assistant',
            assistantOutput: { status: 'complete' },
            content: [{ type: 'text', text: summary }],
            timestamp: Date.now(),
            metadata: {
                isSummary: true,
                summarizedAt: Date.now(),
                originalMessageCount: absoluteOriginalMessageCount,
                isRecompaction: true,
                ...firstPreservedMetadata(toKeep),
                originalFirstTimestamp: toSummarize[0]?.timestamp,
                originalLastTimestamp: toSummarize[toSummarize.length - 1]?.timestamp,
            },
        };

        return [summaryMessage];
    }

    /**
     * Find the most recent user message that represents the current task.
     */
    private findCurrentTaskMessage(history: readonly InternalMessage[]): string | null {
        for (let i = history.length - 1; i >= 0; i--) {
            const msg = history[i];
            if (msg?.role === 'user') {
                if (typeof msg.content === 'string') {
                    return msg.content;
                } else if (Array.isArray(msg.content)) {
                    const textParts = msg.content
                        .filter(
                            (part): part is { type: 'text'; text: string } => part.type === 'text'
                        )
                        .map((part) => part.text)
                        .join('\n');
                    if (textParts.length > 0) {
                        return textParts;
                    }
                }
            }
        }
        return null;
    }

    /**
     * Split history into messages to summarize and messages to keep.
     */
    private splitHistory(history: readonly InternalMessage[]): {
        toSummarize: readonly InternalMessage[];
        toKeep: readonly InternalMessage[];
    } {
        const turnsToKeep = this.strategyOptions.preserveLastNTurns;

        // Find indices of the last N user messages (start of each turn)
        const userMessageIndices: number[] = [];
        for (let i = history.length - 1; i >= 0; i--) {
            if (history[i]?.role === 'user') {
                userMessageIndices.unshift(i);
                if (userMessageIndices.length >= turnsToKeep) {
                    break;
                }
            }
        }

        // If we found turn boundaries, split at the first one
        if (userMessageIndices.length > 0) {
            const splitIndex = userMessageIndices[0];
            if (splitIndex !== undefined && splitIndex > 0) {
                return {
                    toSummarize: history.slice(0, splitIndex),
                    toKeep: history.slice(splitIndex),
                };
            }
        }

        // Fallback for agentic conversations
        const minKeep = 3;
        const maxKeepPercent = 0.2;
        const keepCount = Math.max(minKeep, Math.floor(history.length * maxKeepPercent));

        if (keepCount >= history.length) {
            return {
                toSummarize: [],
                toKeep: history,
            };
        }

        return {
            toSummarize: history.slice(0, -keepCount),
            toKeep: history.slice(-keepCount),
        };
    }

    /**
     * Generate an LLM summary of the messages, or null when it fails.
     * A failed summary is retried in two halves, and each failed half in halves again, until
     * every part fits (a switch to a much smaller model may fit only a small part of the span in
     * one call). If a single message still fails, nothing is compacted: a lossy stand-in would
     * drop the chat's context for every later turn, so the caller keeps the full history.
     */
    private async generateSummary(
        messages: readonly InternalMessage[],
        currentTask: string | null,
        model: LanguageModel,
        logger: Logger
    ): Promise<string | null> {
        const summary = await this.summarizeInParts(messages, currentTask, model, logger);
        return summary === null ? null : `[Session Compaction Summary]\n${summary}`;
    }

    private async summarizeInParts(
        messages: readonly InternalMessage[],
        currentTask: string | null,
        model: LanguageModel,
        logger: Logger
    ): Promise<string | null> {
        const whole = await this.summarize(messages, currentTask, model, logger);
        if (whole !== null || messages.length < 2) {
            return whole;
        }

        const middle = Math.ceil(messages.length / 2);
        logger.info(
            `ReactiveOverflowCompactionStrategy: Retrying the summary in two halves of ${middle} and ${messages.length - middle} messages`
        );
        const firstHalf = await this.summarizeInParts(
            messages.slice(0, middle),
            currentTask,
            model,
            logger
        );
        if (firstHalf === null) {
            return null;
        }
        const secondHalf = await this.summarizeInParts(
            messages.slice(middle),
            currentTask,
            model,
            logger
        );
        if (secondHalf === null) {
            return null;
        }
        return `${firstHalf}\n\n${secondHalf}`;
    }

    /**
     * One summary call: the summary text, or null when the call fails.
     */
    private async summarize(
        messages: readonly InternalMessage[],
        currentTask: string | null,
        model: LanguageModel,
        logger: Logger
    ): Promise<string | null> {
        const formattedConversation = this.formatMessagesForSummary(messages);

        let conversationWithContext = formattedConversation;
        if (currentTask) {
            conversationWithContext += `\n\n--- CURRENT TASK (most recent user request) ---\n${currentTask}`;
        }

        const prompt = this.strategyOptions.summaryPrompt.replace(
            '{conversation}',
            conversationWithContext
        );

        try {
            const result = await generateText({
                model,
                prompt,
                maxOutputTokens: this.strategyOptions.maxSummaryTokens,
            });

            return result.text;
        } catch (error) {
            logger.error(
                `ReactiveOverflowCompactionStrategy: Failed to generate summary - ${error instanceof Error ? error.message : String(error)}`
            );
            return null;
        }
    }

    /**
     * Format messages for the summary prompt.
     */
    private formatMessagesForSummary(messages: readonly InternalMessage[]): string {
        return messages
            .map((msg) => {
                const role = msg.role.toUpperCase();
                let content: string;

                if (typeof msg.content === 'string') {
                    content = msg.content;
                } else if (Array.isArray(msg.content)) {
                    content = msg.content
                        .filter(
                            (part): part is { type: 'text'; text: string } => part.type === 'text'
                        )
                        .map((part) => part.text)
                        .join('\n');
                } else {
                    content = '[no content]';
                }

                // A summary being folded into a new one is kept whole: what it holds is not
                // anywhere else.
                const isSummary =
                    msg.metadata?.isSummary === true || msg.metadata?.isSessionSummary === true;
                if (!isSummary && content.length > 2000) {
                    content = content.slice(0, 2000) + '... [truncated]';
                }

                if (isAssistantMessage(msg) && msg.toolCalls && msg.toolCalls.length > 0) {
                    const toolNames = msg.toolCalls
                        .map((tc: ToolCall) => tc.function.name)
                        .join(', ');
                    content += `\n[Used tools: ${toolNames}]`;
                }

                if (isToolMessage(msg)) {
                    return `TOOL (${msg.name}): ${content.slice(0, 500)}${content.length > 500 ? '...' : ''}`;
                }

                return `${role}: ${content}`;
            })
            .join('\n\n');
    }
}

import type { TokenUsage } from '@dexto/llm';
import type { StreamProcessorResult } from './types.js';

/**
 * Some providers occasionally close a stream with finish reason "other" before producing an
 * answer: no text, no tool calls and no billed tokens (reasoning may have streamed first). Such a
 * step did nothing, so it is safe to run again.
 */
export function isEmptyModelResponse(
    result: Pick<StreamProcessorResult, 'text' | 'finishReason' | 'usage' | 'toolCalls'>
): boolean {
    return (
        result.finishReason === 'other' &&
        result.text === '' &&
        result.toolCalls.length === 0 &&
        hasZeroUsage(result.usage)
    );
}

function hasZeroUsage(usage: TokenUsage): boolean {
    return (
        (usage.inputTokens ?? 0) === 0 &&
        (usage.outputTokens ?? 0) === 0 &&
        (usage.reasoningTokens ?? 0) === 0 &&
        (usage.totalTokens ?? 0) === 0 &&
        (usage.cacheReadTokens ?? 0) === 0 &&
        (usage.cacheWriteTokens ?? 0) === 0
    );
}

/**
 * The provider's content filter ended the reply before any text or tool call (reasoning alone is
 * no output). TurnExecutor fails the turn with llm_content_filtered and never retries it.
 */
export function isContentFilteredBeforeOutput(
    result: Pick<StreamProcessorResult, 'text' | 'finishReason' | 'toolCalls'>
): boolean {
    return (
        result.finishReason === 'content-filter' &&
        result.text === '' &&
        result.toolCalls.length === 0
    );
}

import type { StreamProcessorResult } from './types.js';

/**
 * Some providers occasionally close a stream before producing an answer: no text and no tool
 * calls, with finish reason "other" or no finish reason at all ("unknown"). Reasoning may have
 * streamed first, and a gateway such as OpenRouter may still bill the prompt, so usage is not a
 * signal. Nothing of the step is kept, so it is safe to run again. A "stop" without text is a
 * deliberate end (for example after a reply tool call) and is not empty.
 */
export function isEmptyModelResponse(
    result: Pick<StreamProcessorResult, 'text' | 'finishReason' | 'toolCalls'>
): boolean {
    return (
        (result.finishReason === 'other' || result.finishReason === 'unknown') &&
        result.text === '' &&
        result.toolCalls.length === 0
    );
}

import { describe, expect, it } from 'vitest';
import { isEmptyModelResponse } from './empty-response.js';

describe('isEmptyModelResponse', () => {
    it.each(['other', 'unknown'] as const)(
        'counts a "%s" finish with no text or tool calls as empty',
        (finishReason) => {
            expect(isEmptyModelResponse({ text: '', finishReason, toolCalls: [] })).toBe(true);
        }
    );

    it.each(['stop', 'length', 'content-filter', 'tool-calls', 'cancelled', 'error'] as const)(
        'does not count a "%s" finish as empty',
        (finishReason) => {
            expect(isEmptyModelResponse({ text: '', finishReason, toolCalls: [] })).toBe(false);
        }
    );

    it('does not count a reply with text or tool calls as empty', () => {
        expect(isEmptyModelResponse({ text: 'Hi', finishReason: 'other', toolCalls: [] })).toBe(
            false
        );
        expect(
            isEmptyModelResponse({
                text: '',
                finishReason: 'unknown',

                toolCalls: [{ toolCallId: 'call-1', toolName: 'search', input: {} }],
            })
        ).toBe(false);
    });
});

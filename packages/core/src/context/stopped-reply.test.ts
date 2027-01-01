import { describe, expect, it } from 'vitest';
import type { AssistantMessage, AssistantOutputLifecycle, InternalMessage } from './types.js';
import {
    estimateMessagesTokens,
    filterCompacted,
    prepareModelVisibleMessages,
    STOPPED_REPLY_MARK,
} from './utils.js';

const user = (text: string): InternalMessage => ({
    role: 'user',
    content: [{ type: 'text', text }],
});
const reply = (
    text: string,
    assistantOutput: AssistantOutputLifecycle,
    more: Partial<AssistantMessage> = {}
): InternalMessage => ({
    role: 'assistant',
    content: [{ type: 'text', text }],
    assistantOutput,
    ...more,
});
const stopped = { status: 'stopped', reason: 'user_stopped' } as const;
const cancelled = { status: 'stopped', reason: 'cancelled' } as const;
const complete = { status: 'complete' } as const;

/** Each message the model reads, as its text. */
function read(history: InternalMessage[]): string[] {
    return prepareModelVisibleMessages(filterCompacted(history)).messages.map((message) =>
        Array.isArray(message.content)
            ? message.content.map((part) => (part.type === 'text' ? part.text : '')).join('|')
            : ''
    );
}

describe('a stopped reply in the history the model reads', () => {
    it.each([cancelled, stopped])('is its text and the mark (%o)', (output) => {
        expect(read([user('Story'), reply('Once upon a', output), user('Go on')])).toEqual([
            'Story',
            `Once upon a|${STOPPED_REPLY_MARK}`,
            'Go on',
        ]);
    });

    it.each([
        { status: 'stopped', reason: 'failed' } as const,
        { status: 'stopped', reason: 'replaced' } as const,
        { status: 'draft' } as const,
    ])('is left out when it was not stopped (%o)', (output) => {
        expect(read([user('Story'), reply('Once upon a', output), user('Go on')])).toEqual([
            'Story',
            'Go on',
        ]);
    });

    it('is left out when it has only spaces', () => {
        expect(read([user('Story'), reply(' \n ', stopped), user('Go on')])).toEqual([
            'Story',
            'Go on',
        ]);
    });

    it('gives way to a later reply to the same message', () => {
        expect(
            read([
                user('Story'),
                reply('First half', stopped),
                reply('Second half', stopped),
                user('Go on'),
            ])
        ).toEqual(['Story', `Second half|${STOPPED_REPLY_MARK}`, 'Go on']);
        expect(
            read([user('Story'), reply('First half', stopped), reply('The story', complete)])
        ).toEqual(['Story', 'The story']);
    });

    it('drops its reasoning, its tool call and the result saved for that call', () => {
        const messages = prepareModelVisibleMessages([
            user('Weather?'),
            reply('Let me look', stopped, {
                reasoning: 'Half a thought',
                reasoningMetadata: { anthropic: { signature: 'half' } },
                toolCalls: [
                    {
                        id: 'call-1',
                        type: 'function',
                        function: { name: 'look_up', arguments: '{}' },
                    },
                ],
            }),
            {
                role: 'tool',
                name: 'look_up',
                toolCallId: 'call-1',
                content: [{ type: 'text', text: 'Cancelled by user' }],
            },
            user('Go on'),
        ]).messages;
        expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
        expect(JSON.stringify(messages)).not.toMatch(/Half a thought|half"|call-1|Cancelled/);
    });

    it('is kept once after a message that joined the running turn', () => {
        expect(
            read([
                user('Plan a trip'),
                reply('Looking at flights', complete),
                user('By train, please'),
                reply('Trains leave at', stopped),
                user('Go on'),
            ])
        ).toEqual([
            'Plan a trip',
            'Looking at flights',
            'By train, please',
            `Trains leave at|${STOPPED_REPLY_MARK}`,
            'Go on',
        ]);
    });

    it('follows the same rule in the part a summary keeps and after it', () => {
        const summary = reply('Summary', complete, {
            id: 'summary',
            metadata: { isSummary: true, firstPreservedMessageId: 'kept' },
        });
        expect(
            read([
                user('Old'),
                reply('Old half', stopped),
                reply('Kept older half', stopped, { id: 'kept' }),
                reply('Kept half', stopped),
                user('More'),
                summary,
                reply('New half', stopped),
                user('Go on'),
            ])
        ).toEqual([
            'Summary',
            `Kept half|${STOPPED_REPLY_MARK}`,
            'More',
            `New half|${STOPPED_REPLY_MARK}`,
            'Go on',
        ]);
    });

    it('counts a long half reply towards the size of the chat', () => {
        const history = (text: string) =>
            prepareModelVisibleMessages([user('Story'), reply(text, stopped), user('Go on')])
                .messages;
        const long = 'word '.repeat(20_000);
        const added =
            estimateMessagesTokens(history(long)) - estimateMessagesTokens(history('word '));
        expect(added).toBeGreaterThan(15_000);
    });
});

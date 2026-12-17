import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ReactiveOverflowCompactionStrategy } from './reactive-overflow-compaction.js';
import type { InternalMessage } from '../../types.js';
import type { LanguageModel } from 'ai';
import { createMockLogger } from '../../../logger/v2/test-utils.js';
import { filterCompacted } from '../../utils.js';
import type { CompactionRuntimeContext } from '../types.js';

// Mock the ai module
vi.mock('ai', async (importOriginal) => {
    const actual = await importOriginal<typeof import('ai')>();
    return {
        ...actual,
        generateText: vi.fn(),
    };
});

import { generateText } from 'ai';

const mockGenerateText = vi.mocked(generateText);

/**
 * Helper to create a mock LanguageModel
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

/**
 * Helper to create test messages
 */
function createUserMessage(text: string, timestamp?: number): InternalMessage {
    return {
        role: 'user',
        content: [{ type: 'text', text }],
        timestamp: timestamp ?? Date.now(),
    };
}

function createAssistantMessage(text: string, timestamp?: number): InternalMessage {
    return {
        role: 'assistant',
        assistantOutput: { status: 'complete' },
        content: [{ type: 'text', text }],
        timestamp: timestamp ?? Date.now(),
    };
}

function createSummaryMessage(
    text: string,
    originalMessageCount: number,
    timestamp?: number
): InternalMessage {
    return {
        role: 'assistant',
        assistantOutput: { status: 'complete' },
        content: [{ type: 'text', text }],
        timestamp: timestamp ?? Date.now(),
        metadata: {
            isSummary: true,
            summarizedAt: Date.now(),
            originalMessageCount,
        },
    };
}

/** The messages with ids, as a context manager stores them. */
function withIds(messages: InternalMessage[]): InternalMessage[] {
    return messages.map((message, index) => ({ ...message, id: `message-${index}` }));
}

describe('ReactiveOverflowCompactionStrategy', () => {
    const logger = createMockLogger();
    let strategy: ReactiveOverflowCompactionStrategy;
    let mockModel: LanguageModel;

    beforeEach(() => {
        vi.clearAllMocks();
        mockGenerateText.mockReset();
        mockModel = createMockModel();
        strategy = new ReactiveOverflowCompactionStrategy({});
    });

    function createContext(): CompactionRuntimeContext {
        return {
            sessionId: 'test-session',
            model: mockModel,
            logger,
        };
    }

    describe('compact() - short history guard', () => {
        it('should return empty array when history has 2 or fewer messages', async () => {
            const history: InternalMessage[] = [
                createUserMessage('Hello'),
                createAssistantMessage('Hi there!'),
            ];

            const result = await strategy.compact(history, createContext());

            expect(result).toEqual([]);
            expect(mockGenerateText).not.toHaveBeenCalled();
        });

        it('should return empty array for empty history', async () => {
            const result = await strategy.compact([], createContext());

            expect(result).toEqual([]);
            expect(mockGenerateText).not.toHaveBeenCalled();
        });

        it('should return empty array for single message', async () => {
            const history: InternalMessage[] = [createUserMessage('Hello')];

            const result = await strategy.compact(history, createContext());

            expect(result).toEqual([]);
        });
    });

    describe('compact() - summary message metadata', () => {
        it('should return summary with isSummary=true metadata', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Test summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('First question', 1000),
                createAssistantMessage('First answer', 1001),
                createUserMessage('Second question', 1002),
                createAssistantMessage('Second answer', 1003),
                createUserMessage('Third question', 1004),
                createAssistantMessage('Third answer', 1005),
            ];

            const result = await strategy.compact(history, createContext());

            expect(result).toHaveLength(1);
            expect(result[0]?.metadata?.isSummary).toBe(true);
        });

        it('should set originalMessageCount to number of summarized messages', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Test summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('Old question 1', 1000),
                createAssistantMessage('Old answer 1', 1001),
                createUserMessage('Recent question 1', 1002),
                createAssistantMessage('Recent answer 1', 1003),
                createUserMessage('Recent question 2', 1004),
                createAssistantMessage('Recent answer 2', 1005),
            ];

            const result = await strategy.compact(history, createContext());

            expect(result).toHaveLength(1);
            expect(result[0]?.metadata?.originalMessageCount).toBe(2);
        });

        it('should include summarizedAt timestamp in metadata', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Test summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('Question 1', 1000),
                createAssistantMessage('Answer 1', 1001),
                createUserMessage('Question 2', 1002),
                createAssistantMessage('Answer 2', 1003),
                createUserMessage('Question 3', 1004),
                createAssistantMessage('Answer 3', 1005),
            ];

            const beforeTime = Date.now();
            const result = await strategy.compact(history, createContext());
            const afterTime = Date.now();

            expect(result[0]?.metadata?.summarizedAt).toBeGreaterThanOrEqual(beforeTime);
            expect(result[0]?.metadata?.summarizedAt).toBeLessThanOrEqual(afterTime);
        });

        it('should include original timestamps in metadata', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Test summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('Old question', 1000),
                createAssistantMessage('Old answer', 2000),
                createUserMessage('Recent question 1', 3000),
                createAssistantMessage('Recent answer 1', 4000),
                createUserMessage('Recent question 2', 5000),
                createAssistantMessage('Recent answer 2', 6000),
            ];

            const result = await strategy.compact(history, createContext());

            expect(result[0]?.metadata?.originalFirstTimestamp).toBe(1000);
            expect(result[0]?.metadata?.originalLastTimestamp).toBe(2000);
        });
    });

    describe('compact() - re-compaction with existing summary', () => {
        it('summarizes the existing summary with the messages after it, never what it replaced', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>New summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('Very old question', 1000),
                createAssistantMessage('Very old answer', 1001),
                createSummaryMessage('Previous summary', 2, 1002),
                createUserMessage('Question after summary 1', 2000),
                createAssistantMessage('Answer after summary 1', 2001),
                createUserMessage('Question after summary 2', 2002),
                createAssistantMessage('Answer after summary 2', 2003),
                createUserMessage('Question after summary 3', 2004),
                createAssistantMessage('Answer after summary 3', 2005),
            ];

            const result = await strategy.compact(history, createContext());

            expect(result).toHaveLength(1);
            expect(result[0]?.metadata?.isRecompaction).toBe(true);
            // The new summary replaces the existing one, so it is written from it.
            expect(mockGenerateText).toHaveBeenCalledTimes(1);
            const prompt = mockGenerateText.mock.calls[0]?.[0]?.prompt;
            expect(prompt).toContain('ASSISTANT: Previous summary');
            expect(prompt).toContain('Question after summary 1');
            expect(prompt).not.toContain('Very old question');
            // The last two turns are kept, not summarized.
            expect(prompt).not.toContain('Answer after summary 2');
        });

        it('summarizes the messages the existing summary kept, which the model still sees', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>New summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            // A manual compaction's summary is stored after the turns it kept (Q2 and Q3).
            const history: InternalMessage[] = withIds([
                createUserMessage('Q1 the launch code is PELICAN-42', 1000),
                createAssistantMessage('A1', 1001),
                createUserMessage('Q2', 1002),
                createAssistantMessage('A2', 1003),
                createUserMessage('Q3', 1004),
                createAssistantMessage('A3', 1005),
                createSummaryMessage('First summary: the launch code is PELICAN-42', 2, 1006),
                createUserMessage('Q4', 2000),
                createAssistantMessage('A4', 2001),
                createUserMessage('Q5', 2002),
                createAssistantMessage('A5', 2003),
                createUserMessage('Q6', 2004),
                createAssistantMessage('A6', 2005),
            ]);

            const result = await strategy.compact(history, createContext());

            expect(result).toHaveLength(1);
            const prompt = mockGenerateText.mock.calls[0]?.[0]?.prompt;
            expect(prompt).toContain('ASSISTANT: First summary: the launch code is PELICAN-42');
            for (const kept of ['USER: Q2', 'ASSISTANT: A3', 'USER: Q4', 'ASSISTANT: A4']) {
                expect(prompt).toContain(kept);
            }
            expect(prompt).not.toContain('Q1 the launch code');
            expect(prompt).not.toContain('Q5');

            // The model now sees the new summary and the last two turns, each once.
            const filtered = filterCompacted([...history, result[0]!]);
            expect(filtered.map((message) => message.content)).toEqual([
                result[0]?.content,
                [{ type: 'text', text: 'Q5' }],
                [{ type: 'text', text: 'A5' }],
                [{ type: 'text', text: 'Q6' }],
                [{ type: 'text', text: 'A6' }],
            ]);
        });

        it('passes a long existing summary whole, never cut like a long message', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>New summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);
            const longSummary = `${'context '.repeat(1000)}the launch code is PELICAN-42`;

            const history: InternalMessage[] = withIds([
                createUserMessage('Q1', 1000),
                createAssistantMessage('A1', 1001),
                createSummaryMessage(longSummary, 2, 1002),
                createUserMessage('Q2', 2000),
                createAssistantMessage('A2', 2001),
                createUserMessage('Q3', 2002),
                createAssistantMessage('A3', 2003),
                createUserMessage('Q4', 2004),
                createAssistantMessage('A4', 2005),
            ]);

            const result = await strategy.compact(history, createContext());

            expect(result).toHaveLength(1);
            expect(mockGenerateText.mock.calls[0]?.[0]?.prompt).toContain(
                'the launch code is PELICAN-42'
            );
        });

        it('should skip re-compaction if few messages after existing summary', async () => {
            const history: InternalMessage[] = [
                createUserMessage('Old question', 1000),
                createAssistantMessage('Old answer', 1001),
                createSummaryMessage('Existing summary', 2, 1002),
                createUserMessage('New question', 2000),
                createAssistantMessage('New answer', 2001),
                createUserMessage('Another question', 2002),
            ];

            const result = await strategy.compact(history, createContext());

            expect(result).toEqual([]);
            expect(mockGenerateText).not.toHaveBeenCalled();
        });

        it('should find most recent summary when multiple exist', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Newest summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('Ancient question', 100),
                createSummaryMessage('First summary', 1, 200),
                createUserMessage('Old question', 300),
                createAssistantMessage('Old answer', 301),
                createSummaryMessage('Second summary', 2, 400),
                createUserMessage('Q1', 500),
                createAssistantMessage('A1', 501),
                createUserMessage('Q2', 502),
                createAssistantMessage('A2', 503),
                createUserMessage('Q3', 504),
                createAssistantMessage('A3', 505),
            ];

            const result = await strategy.compact(history, createContext());

            expect(result).toHaveLength(1);
            expect(result[0]?.metadata?.isRecompaction).toBe(true);
        });

        it('should set originalMessageCount as absolute index for filterCompacted compatibility', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Re-compacted summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('Very old question', 1000),
                createAssistantMessage('Very old answer', 1001),
                createSummaryMessage('Previous summary', 2, 1002),
                createUserMessage('Q1', 2000),
                createAssistantMessage('A1', 2001),
                createUserMessage('Q2', 2002),
                createAssistantMessage('A2', 2003),
                createUserMessage('Q3', 2004),
                createAssistantMessage('A3', 2005),
            ];

            const result = await strategy.compact(history, createContext());
            expect(result).toHaveLength(1);

            const newSummary = result[0]!;
            expect(newSummary.metadata?.isRecompaction).toBe(true);
            expect(newSummary.metadata?.originalMessageCount).toBe(5);

            const historyAfterCompaction = [...history, newSummary];
            const filtered = filterCompacted(historyAfterCompaction);

            expect(filtered).toHaveLength(5);
            expect(filtered[0]?.metadata?.isRecompaction).toBe(true);
            expect(filtered[1]?.role).toBe('user');
            expect(filtered[4]?.role).toBe('assistant');
        });

        it('should ensure filterCompacted does not return old summary or pre-summary messages after re-compaction', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>New summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [];
            for (let i = 0; i < 50; i++) {
                history.push(createUserMessage(`Old Q${i}`, 1000 + i * 2));
                history.push(createAssistantMessage(`Old A${i}`, 1001 + i * 2));
            }
            history.push(createSummaryMessage('Old summary', 90, 2000));
            for (let i = 0; i < 15; i++) {
                history.push(createUserMessage(`New Q${i}`, 3000 + i * 2));
                history.push(createAssistantMessage(`New A${i}`, 3001 + i * 2));
            }

            expect(history).toHaveLength(131);

            const result = await strategy.compact(history, createContext());
            expect(result).toHaveLength(1);

            const newSummary = result[0]!;
            expect(newSummary.metadata?.isRecompaction).toBe(true);

            const historyAfterCompaction = [...history, newSummary];
            const filtered = filterCompacted(historyAfterCompaction);

            const hasOldSummary = filtered.some(
                (msg) => msg.metadata?.isSummary && !msg.metadata?.isRecompaction
            );
            expect(hasOldSummary).toBe(false);
            expect(filtered.length).toBeLessThan(20);
        });

        it('should handle three sequential compactions correctly', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Summary content</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            let history: InternalMessage[] = [];

            for (let i = 0; i < 10; i++) {
                history.push(createUserMessage(`Q${i}`, 1000 + i * 2));
                history.push(createAssistantMessage(`A${i}`, 1001 + i * 2));
            }
            expect(history).toHaveLength(20);

            const result1 = await strategy.compact(history, createContext());
            expect(result1).toHaveLength(1);
            const summary1 = result1[0]!;
            expect(summary1.metadata?.isRecompaction).toBeUndefined();

            history.push(summary1);
            expect(history).toHaveLength(21);

            let filtered = filterCompacted(history);
            expect(filtered.length).toBeLessThan(15);

            for (let i = 10; i < 20; i++) {
                history.push(createUserMessage(`Q${i}`, 2000 + i * 2));
                history.push(createAssistantMessage(`A${i}`, 2001 + i * 2));
            }
            expect(history).toHaveLength(41);

            const result2 = await strategy.compact(history, createContext());
            expect(result2).toHaveLength(1);
            const summary2 = result2[0]!;
            expect(summary2.metadata?.isRecompaction).toBe(true);

            history.push(summary2);
            expect(history).toHaveLength(42);

            filtered = filterCompacted(history);
            expect(filtered[0]?.metadata?.isRecompaction).toBe(true);
            const hasSummary1 = filtered.some(
                (m) => m.metadata?.isSummary && !m.metadata?.isRecompaction
            );
            expect(hasSummary1).toBe(false);

            for (let i = 20; i < 30; i++) {
                history.push(createUserMessage(`Q${i}`, 3000 + i * 2));
                history.push(createAssistantMessage(`A${i}`, 3001 + i * 2));
            }
            expect(history).toHaveLength(62);

            const result3 = await strategy.compact(history, createContext());
            expect(result3).toHaveLength(1);
            const summary3 = result3[0]!;
            expect(summary3.metadata?.isRecompaction).toBe(true);

            history.push(summary3);
            expect(history).toHaveLength(63);

            filtered = filterCompacted(history);

            expect(filtered[0]?.metadata?.isRecompaction).toBe(true);
            expect(filtered[0]).toBe(summary3);

            const oldSummaries = filtered.filter((m) => m.metadata?.isSummary && m !== summary3);
            expect(oldSummaries).toHaveLength(0);
            expect(filtered.length).toBeLessThan(20);

            for (const msg of filtered) {
                if (msg === summary3) continue;
                expect(msg.timestamp).toBeGreaterThanOrEqual(3000);
            }
        });

        it('should work correctly with manual compaction followed by automatic compaction', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            let history: InternalMessage[] = [];
            for (let i = 0; i < 10; i++) {
                history.push(createUserMessage(`Q${i}`, 1000 + i));
                history.push(createAssistantMessage(`A${i}`, 1000 + i));
            }

            const manualResult = await strategy.compact(history, createContext());
            expect(manualResult).toHaveLength(1);
            history.push(manualResult[0]!);

            for (let i = 10; i < 20; i++) {
                history.push(createUserMessage(`Q${i}`, 2000 + i));
                history.push(createAssistantMessage(`A${i}`, 2000 + i));
            }

            const autoResult = await strategy.compact(history, createContext());
            expect(autoResult).toHaveLength(1);
            expect(autoResult[0]?.metadata?.isRecompaction).toBe(true);
            history.push(autoResult[0]!);

            const filtered = filterCompacted(history);
            expect(filtered[0]?.metadata?.isRecompaction).toBe(true);

            const summaryCount = filtered.filter((m) => m.metadata?.isSummary).length;
            expect(summaryCount).toBe(1);
        });
    });

    describe('compact() - history splitting', () => {
        it('should preserve last N turns based on options', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const customStrategy = new ReactiveOverflowCompactionStrategy({
                strategy: { preserveLastNTurns: 3 },
            });

            const history: InternalMessage[] = [
                createUserMessage('Turn 1 Q', 1000),
                createAssistantMessage('Turn 1 A', 1001),
                createUserMessage('Turn 2 Q', 2000),
                createAssistantMessage('Turn 2 A', 2001),
                createUserMessage('Turn 3 Q', 3000),
                createAssistantMessage('Turn 3 A', 3001),
                createUserMessage('Turn 4 Q', 4000),
                createAssistantMessage('Turn 4 A', 4001),
            ];

            const result = await customStrategy.compact(history, createContext());

            expect(result).toHaveLength(1);
            expect(result[0]?.metadata?.originalMessageCount).toBe(2);
        });

        it('should return empty when message count is at or below minKeep threshold', async () => {
            const history: InternalMessage[] = [
                createUserMessage('Q1', 1000),
                createAssistantMessage('A1', 1001),
                createUserMessage('Q2', 2000),
            ];

            const result = await strategy.compact(history, createContext());

            expect(result).toEqual([]);
            expect(mockGenerateText).not.toHaveBeenCalled();
        });
    });

    describe('compact() - LLM failure', () => {
        it('retries a failed summary once in two halves and keeps both halves', async () => {
            mockGenerateText
                .mockRejectedValueOnce(new Error('prompt is too long for this model'))
                .mockResolvedValueOnce({
                    text: '<session_compaction>first half</session_compaction>',
                } as Awaited<ReturnType<typeof generateText>>)
                .mockResolvedValueOnce({
                    text: '<session_compaction>second half</session_compaction>',
                } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('The code word is PELICAN', 1000),
                createAssistantMessage('Noted', 1001),
                createUserMessage('Question 2', 2000),
                createAssistantMessage('Answer 2', 2001),
                createUserMessage('Question 3', 3000),
                createAssistantMessage('Answer 3', 3001),
            ];

            const result = await strategy.compact(history, createContext());

            expect(mockGenerateText).toHaveBeenCalledTimes(3);
            expect(mockGenerateText.mock.calls[1]?.[0].prompt).toContain('PELICAN');
            expect(mockGenerateText.mock.calls[2]?.[0].prompt).not.toContain('PELICAN');
            expect(result).toHaveLength(1);
            expect(result[0]?.metadata?.originalMessageCount).toBe(2);
            const content = result[0]?.content;
            const text = content?.[0]?.type === 'text' ? content[0].text : '';
            expect(text).toMatch(/^\[Session Compaction Summary\]/);
            expect(text).toContain('first half');
            expect(text).toContain('second half');
        });

        it('keeps halving until each part fits a much smaller model', async () => {
            // A switch from a 1M model to a 200k one: only two messages fit in one summary call.
            const fittingMessages = 2;
            mockGenerateText.mockImplementation(async ({ prompt }) => {
                const messageCount = String(prompt).match(/^(USER|ASSISTANT): /gm)?.length ?? 0;
                if (messageCount > fittingMessages) {
                    throw new Error('prompt is too long for this model');
                }
                const words = String(prompt).match(/WORD-\d/g) ?? [];
                return {
                    text: `<session_compaction>${words.join(' ')}</session_compaction>`,
                } as Awaited<ReturnType<typeof generateText>>;
            });

            const history: InternalMessage[] = [];
            for (let turn = 1; turn <= 6; turn++) {
                history.push(createUserMessage(`WORD-${turn}`, turn * 1000));
                history.push(createAssistantMessage(`Noted ${turn}`, turn * 1000 + 1));
            }

            const result = await strategy.compact(history, createContext());

            expect(result).toHaveLength(1);
            expect(result[0]?.metadata?.originalMessageCount).toBe(8);
            const content = result[0]?.content;
            const text = content?.[0]?.type === 'text' ? content[0].text : '';
            expect(text).toMatch(/^\[Session Compaction Summary\]/);
            for (const word of ['WORD-1', 'WORD-2', 'WORD-3', 'WORD-4']) {
                expect(text).toContain(word);
            }
            expect(text.indexOf('WORD-1')).toBeLessThan(text.indexOf('WORD-4'));
        });

        it('keeps the full history when one message alone is too big for the model', async () => {
            // Every message fits a summary call on its own except one oversized message.
            mockGenerateText.mockImplementation(async ({ prompt }) => {
                const messageCount = String(prompt).match(/^(USER|ASSISTANT): /gm)?.length ?? 0;
                if (messageCount > 2 || String(prompt).includes('OVERSIZED')) {
                    throw new Error('prompt is too long for this model');
                }
                return {
                    text: '<session_compaction>part</session_compaction>',
                } as Awaited<ReturnType<typeof generateText>>;
            });

            const history: InternalMessage[] = [];
            for (let turn = 1; turn <= 10; turn++) {
                history.push(createUserMessage(turn === 3 ? 'OVERSIZED' : `Q${turn}`, turn * 1000));
                history.push(createAssistantMessage(`A${turn}`, turn * 1000 + 1));
            }

            const result = await strategy.compact(history, createContext());

            expect(result).toEqual([]);
            // 16 messages to summarise: 16, 8, 4 fail; 0-1 and 2-3 fit; 4-7, 4-5 and the oversized
            // message alone fail, and it stops there without trying the rest.
            expect(mockGenerateText).toHaveBeenCalledTimes(8);
        });

        it('does not compact when the summary call fails', async () => {
            mockGenerateText.mockRejectedValue(new Error('Network connection lost'));

            const history: InternalMessage[] = [
                createUserMessage('The code word is PELICAN', 1000),
                createAssistantMessage('Noted', 1001),
                createUserMessage('Question 2', 2000),
                createAssistantMessage('Answer 2', 2001),
                createUserMessage('Question 3', 3000),
                createAssistantMessage('Answer 3', 3001),
            ];

            const result = await strategy.compact(history, createContext());

            expect(mockGenerateText).toHaveBeenCalledTimes(2);
            expect(result).toEqual([]);
        });

        it('does not re-compact when the summary call fails after an existing summary', async () => {
            mockGenerateText.mockRejectedValue(new Error('Network connection lost'));

            const history: InternalMessage[] = [
                createUserMessage('Very old question', 1000),
                createAssistantMessage('Very old answer', 1001),
                createSummaryMessage('Previous summary', 2, 1002),
                createUserMessage('The code word is PELICAN', 2000),
                createAssistantMessage('Noted', 2001),
                createUserMessage('Question after summary 2', 2002),
                createAssistantMessage('Answer after summary 2', 2003),
                createUserMessage('Question after summary 3', 2004),
                createAssistantMessage('Answer after summary 3', 2005),
            ];

            const result = await strategy.compact(history, createContext());

            // The existing summary, the code word and its answer; then halves until the summary
            // alone fails.
            expect(mockGenerateText).toHaveBeenCalledTimes(3);
            expect(result).toEqual([]);
        });
    });

    describe('compact() - summary content', () => {
        it('should prefix summary with [Session Compaction Summary]', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>LLM generated content</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('Q1', 1000),
                createAssistantMessage('A1', 1001),
                createUserMessage('Q2', 2000),
                createAssistantMessage('A2', 2001),
                createUserMessage('Q3', 3000),
                createAssistantMessage('A3', 3001),
            ];

            const result = await strategy.compact(history, createContext());

            expect(result).toHaveLength(1);
            const content = result[0]!.content;
            expect(content).not.toBeNull();
            const firstContent = content![0];
            const summaryText = firstContent?.type === 'text' ? firstContent.text : '';
            expect(summaryText).toMatch(/^\[Session Compaction Summary\]/);
        });

        it('should pass conversation to LLM with proper formatting', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Summary</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('What is 2+2?', 1000),
                createAssistantMessage('The answer is 4', 1001),
                createUserMessage('Thanks!', 2000),
                createAssistantMessage('You are welcome', 2001),
                createUserMessage('New question', 3000),
                createAssistantMessage('New answer', 3001),
            ];

            await strategy.compact(history, createContext());

            expect(mockGenerateText).toHaveBeenCalledWith(
                expect.objectContaining({
                    prompt: expect.stringContaining('USER: What is 2+2?'),
                })
            );
            expect(mockGenerateText).toHaveBeenCalledWith(
                expect.objectContaining({
                    prompt: expect.stringContaining('ASSISTANT: The answer is 4'),
                })
            );
        });
    });

    describe('compact() - tool message handling', () => {
        it('should include tool call information in summary', async () => {
            mockGenerateText.mockResolvedValue({
                text: '<session_compaction>Summary with tools</session_compaction>',
            } as Awaited<ReturnType<typeof generateText>>);

            const history: InternalMessage[] = [
                createUserMessage('Read the file', 1000),
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Let me read that file' }],
                    timestamp: 1001,
                    toolCalls: [
                        {
                            id: 'call-1',
                            type: 'function',
                            function: { name: 'read_file', arguments: '{"path": "/test.txt"}' },
                        },
                    ],
                },
                {
                    role: 'tool',
                    content: [{ type: 'text', text: 'File contents here' }],
                    timestamp: 1002,
                    name: 'read_file',
                    toolCallId: 'call-1',
                },
                createUserMessage('Q2', 2000),
                createAssistantMessage('A2', 2001),
                createUserMessage('Q3', 3000),
                createAssistantMessage('A3', 3001),
            ];

            await strategy.compact(history, createContext());

            expect(mockGenerateText).toHaveBeenCalledWith(
                expect.objectContaining({
                    prompt: expect.stringContaining('[Used tools: read_file]'),
                })
            );
        });
    });

    describe('getSettings()', () => {
        it('should return compaction settings', () => {
            const settings = strategy.getSettings();
            expect(settings.enabled).toBe(true);
            expect(settings.thresholdPercent).toBe(0.9);
        });

        it('should respect enabled option', () => {
            const disabledStrategy = new ReactiveOverflowCompactionStrategy({ enabled: false });
            const settings = disabledStrategy.getSettings();
            expect(settings.enabled).toBe(false);
        });

        it('should respect maxContextTokens option', () => {
            const limitedStrategy = new ReactiveOverflowCompactionStrategy({
                maxContextTokens: 10000,
            });
            const settings = limitedStrategy.getSettings();
            expect(settings.maxContextTokens).toBe(10000);
        });
    });

    describe('getModelLimits()', () => {
        it('should return context window when no maxContextTokens set', () => {
            const limits = strategy.getModelLimits(100000);
            expect(limits.contextWindow).toBe(100000);
        });

        it('should cap context window when maxContextTokens is set', () => {
            const limitedStrategy = new ReactiveOverflowCompactionStrategy({
                maxContextTokens: 50000,
            });
            const limits = limitedStrategy.getModelLimits(100000);
            expect(limits.contextWindow).toBe(50000);
        });

        it('should not cap when model window is smaller than maxContextTokens', () => {
            const limitedStrategy = new ReactiveOverflowCompactionStrategy({
                maxContextTokens: 100000,
            });
            const limits = limitedStrategy.getModelLimits(50000);
            expect(limits.contextWindow).toBe(50000);
        });
    });

    describe('shouldCompact()', () => {
        it('should return false when disabled', () => {
            const disabledStrategy = new ReactiveOverflowCompactionStrategy({ enabled: false });
            const limits = { contextWindow: 100000 };
            expect(disabledStrategy.shouldCompact(90000, limits)).toBe(false);
        });

        it('should return false when under threshold', () => {
            const limits = { contextWindow: 100000 };
            expect(strategy.shouldCompact(80000, limits)).toBe(false);
        });

        it('should return true when over threshold', () => {
            const limits = { contextWindow: 100000 };
            expect(strategy.shouldCompact(95000, limits)).toBe(true);
        });

        it('should respect custom thresholdPercent', () => {
            const customStrategy = new ReactiveOverflowCompactionStrategy({
                thresholdPercent: 0.5,
            });
            const limits = { contextWindow: 100000 };
            expect(customStrategy.shouldCompact(60000, limits)).toBe(true);
            expect(customStrategy.shouldCompact(40000, limits)).toBe(false);
        });
    });
});

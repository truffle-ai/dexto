import { describe, test, expect, vi } from 'vitest';
import { VercelMessageFormatter } from './vercel.js';
import { createMockLogger } from '../../logger/v2/test-utils.js';
import { IMPORTED_TRANSCRIPT_METADATA_KEY, type InternalMessage } from '../../context/types.js';
import * as llm from '@dexto/llm';

vi.mock('@dexto/llm');
const mockValidateModelFileSupport = vi.mocked(llm.validateModelFileSupport);
mockValidateModelFileSupport.mockReturnValue({ isSupported: true, fileType: 'pdf' });

const mockLogger = createMockLogger();

describe('VercelMessageFormatter', () => {
    test('keeps the pre-change output for a normal parallel-tool history', () => {
        const formatter = new VercelMessageFormatter(mockLogger);
        const history: InternalMessage[] = [
            { role: 'system', content: [{ type: 'text', text: 'system' }] },
            { role: 'user', content: [{ type: 'text', text: 'question' }] },
            {
                role: 'assistant',
                content: [{ type: 'text', text: 'calling' }],
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'a', type: 'function', function: { name: 'one', arguments: '{}' } },
                    { id: 'b', type: 'function', function: { name: 'two', arguments: '{}' } },
                ],
            },
            {
                role: 'tool',
                name: 'two',
                toolCallId: 'b',
                success: true,
                content: [{ type: 'text', text: 'result-b' }],
            },
            {
                role: 'tool',
                name: 'one',
                toolCallId: 'a',
                success: true,
                content: [{ type: 'text', text: 'result-a' }],
            },
            {
                role: 'tool',
                name: 'orphan',
                toolCallId: 'x',
                success: true,
                content: [{ type: 'text', text: 'orphan' }],
            },
            { role: 'user', content: [{ type: 'text', text: 'follow up' }] },
        ];
        const context = { provider: 'xai', model: 'grok-4' } as const;
        const expected = [
            { role: 'system', content: '[object Object]' },
            { role: 'user', content: [{ type: 'text', text: 'question' }] },
            {
                role: 'assistant',
                content: [
                    { type: 'text', text: 'calling' },
                    { type: 'tool-call', toolCallId: 'a', toolName: 'one', input: {} },
                    { type: 'tool-call', toolCallId: 'b', toolName: 'two', input: {} },
                ],
                function_call: { name: 'one', arguments: '{}' },
            },
            {
                role: 'tool',
                content: [
                    {
                        type: 'tool-result',
                        toolCallId: 'b',
                        toolName: 'two',
                        output: { type: 'text', value: 'result-b' },
                    },
                ],
            },
            {
                role: 'tool',
                content: [
                    {
                        type: 'tool-result',
                        toolCallId: 'a',
                        toolName: 'one',
                        output: { type: 'text', value: 'result-a' },
                    },
                ],
            },
            { role: 'user', content: [{ type: 'text', text: 'follow up' }] },
        ];
        expect(formatter.format(history, context, null)).toEqual(expected);
        expect(
            formatter.format(
                history.map((message) => ({
                    ...message,
                    metadata: { [IMPORTED_TRANSCRIPT_METADATA_KEY]: true },
                })),
                context,
                null
            )
        ).toEqual(expected);
    });

    test.each([
        { provider: 'anthropic', model: 'claude-sonnet-4-6' },
        { provider: 'openai', model: 'gpt-5.4' },
    ] as const)('keeps imported tool results adjacent for $provider', (context) => {
        const metadata = { [IMPORTED_TRANSCRIPT_METADATA_KEY]: true };
        const history: InternalMessage[] = [
            {
                role: 'assistant',
                metadata,
                content: [],
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'a', type: 'function', function: { name: 'one', arguments: '{}' } },
                    { id: 'b', type: 'function', function: { name: 'two', arguments: '{}' } },
                ],
            },
            {
                role: 'assistant',
                metadata,
                content: [{ type: 'text', text: 'between' }],
                assistantOutput: { status: 'complete' },
            },
            {
                role: 'tool',
                metadata,
                name: 'two',
                toolCallId: 'b',
                success: true,
                content: [{ type: 'text', text: 'result-b' }],
            },
            {
                role: 'tool',
                metadata,
                name: 'one',
                toolCallId: 'a',
                success: true,
                content: [{ type: 'text', text: 'result-a' }],
            },
        ];
        const result = new VercelMessageFormatter(mockLogger).format(history, context, null);
        expect(result.map((message) => message.role)).toEqual([
            'assistant',
            'tool',
            'tool',
            'assistant',
        ]);
        expect(
            result
                .slice(1, 3)
                .flatMap((message) =>
                    message.role === 'tool' ? message.content.map((part) => part.toolCallId) : []
                )
        ).toEqual(['b', 'a']);
    });
    test('retains the real result after interleaved assistant text', () => {
        const formatter = new VercelMessageFormatter(mockLogger);
        const metadata = { [IMPORTED_TRANSCRIPT_METADATA_KEY]: true };
        const history: InternalMessage[] = [
            {
                role: 'assistant',
                metadata,
                content: [],
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'c', type: 'function', function: { name: 'shell', arguments: '{}' } },
                ],
            },
            {
                role: 'assistant',
                metadata,
                content: [{ type: 'text', text: 'between' }],
                assistantOutput: { status: 'complete' },
            },
            {
                role: 'tool',
                metadata,
                name: 'shell',
                toolCallId: 'c',
                success: true,
                content: [{ type: 'text', text: 'REAL_OUTPUT' }],
            },
        ];
        const result = formatter.format(history, { provider: 'xai', model: 'grok-4' }, null);
        const serialized = JSON.stringify(result);
        expect(serialized).toContain('REAL_OUTPUT');
        expect(serialized).toContain('between');
        expect(serialized).not.toContain('Tool execution was interrupted');
    });
    test('retains real results when imported assistant content interleaves with tool calls', () => {
        const formatter = new VercelMessageFormatter(mockLogger);
        const history: InternalMessage[] = [
            {
                role: 'assistant',
                content: [],
                metadata: { [IMPORTED_TRANSCRIPT_METADATA_KEY]: true },
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'a', type: 'function', function: { name: 'first', arguments: '{}' } },
                ],
            },
            {
                role: 'assistant',
                content: [{ type: 'text', text: 'between' }],
                assistantOutput: { status: 'complete' },
            },
            {
                role: 'assistant',
                content: [],
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'b', type: 'function', function: { name: 'second', arguments: '{}' } },
                ],
            },
            {
                role: 'tool',
                name: 'second',
                toolCallId: 'b',
                success: true,
                content: [{ type: 'text', text: 'result-b' }],
            },
            {
                role: 'tool',
                name: 'first',
                toolCallId: 'a',
                success: true,
                content: [{ type: 'text', text: 'result-a' }],
            },
        ];
        const result = formatter.format(
            history.map((message) => ({
                ...message,
                metadata: { ...message.metadata, [IMPORTED_TRANSCRIPT_METADATA_KEY]: true },
            })),
            { provider: 'xai', model: 'grok-4' },
            null
        );
        expect(result.map((message) => message.role)).toEqual([
            'assistant',
            'tool',
            'assistant',
            'assistant',
            'tool',
        ]);
        const serialized = JSON.stringify(result);
        expect(serialized).toContain('result-a');
        expect(serialized).toContain('result-b');
        expect(serialized).not.toContain('Tool execution was interrupted');
        expect(serialized).toContain('between');
    });
    test('retains a result after interleaved user input', () => {
        const formatter = new VercelMessageFormatter(mockLogger);
        const history: InternalMessage[] = [
            {
                role: 'assistant',
                content: [],
                metadata: { [IMPORTED_TRANSCRIPT_METADATA_KEY]: true },
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'a', type: 'function', function: { name: 'first', arguments: '{}' } },
                ],
            },
            { role: 'user', content: [{ type: 'text', text: 'follow up' }] },
            {
                role: 'tool',
                name: 'first',
                toolCallId: 'a',
                success: true,
                content: [{ type: 'text', text: 'result-a' }],
            },
        ];
        const result = formatter.format(
            history.map((message) => ({
                ...message,
                metadata: { ...message.metadata, [IMPORTED_TRANSCRIPT_METADATA_KEY]: true },
            })),
            { provider: 'xai', model: 'grok-4' },
            null
        );
        expect(result.map((message) => message.role)).toEqual(['assistant', 'tool', 'user']);
        expect(JSON.stringify(result)).toContain('result-a');
        expect(JSON.stringify(result)).toContain('follow up');
        expect(JSON.stringify(result)).not.toContain('Tool execution was interrupted');
    });
    test('leaves genuinely incomplete calls on the interrupted path', () => {
        const formatter = new VercelMessageFormatter(mockLogger);
        const history: InternalMessage[] = [
            {
                role: 'assistant',
                content: [],
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'a', type: 'function', function: { name: 'first', arguments: '{}' } },
                ],
            },
            {
                role: 'assistant',
                content: [{ type: 'text', text: 'after interruption' }],
                assistantOutput: { status: 'complete' },
            },
        ];
        const result = formatter.format(history, { provider: 'xai', model: 'grok-4' }, null);
        expect(JSON.stringify(result)).toContain('Tool execution was interrupted');
        expect(JSON.stringify(result)).toContain('after interruption');
    });
    test('does not reorder non-imported history', () => {
        const formatter = new VercelMessageFormatter(mockLogger);
        const history: InternalMessage[] = [
            {
                role: 'assistant',
                content: [],
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'a', type: 'function', function: { name: 'first', arguments: '{}' } },
                ],
            },
            {
                role: 'assistant',
                content: [{ type: 'text', text: 'after' }],
                assistantOutput: { status: 'complete' },
            },
            {
                role: 'tool',
                name: 'first',
                toolCallId: 'a',
                success: true,
                content: [{ type: 'text', text: 'late' }],
            },
        ];
        const result = formatter.format(history, { provider: 'xai', model: 'grok-4' }, null);
        expect(result).toEqual([
            {
                role: 'assistant',
                content: [{ type: 'tool-call', toolCallId: 'a', toolName: 'first', input: {} }],
                function_call: { name: 'first', arguments: '{}' },
            },
            {
                role: 'tool',
                content: [
                    {
                        type: 'tool-result',
                        toolCallId: 'a',
                        toolName: 'first',
                        output: {
                            type: 'text',
                            value: 'Error: Tool execution was interrupted (session crashed or cancelled before completion)',
                        },
                        isError: true,
                    },
                ],
            },
            { role: 'assistant', content: [{ type: 'text', text: 'after' }] },
        ]);
    });

    test('retains a paired result when another imported call remains incomplete', () => {
        const formatter = new VercelMessageFormatter(mockLogger);
        const history: InternalMessage[] = [
            {
                role: 'assistant',
                content: [],
                metadata: { [IMPORTED_TRANSCRIPT_METADATA_KEY]: true },
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'a', type: 'function', function: { name: 'first', arguments: '{}' } },
                ],
            },
            {
                role: 'assistant',
                content: [],
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'b', type: 'function', function: { name: 'second', arguments: '{}' } },
                ],
            },
            {
                role: 'tool',
                name: 'first',
                toolCallId: 'a',
                success: true,
                content: [{ type: 'text', text: 'result-a' }],
            },
            { role: 'user', content: [{ type: 'text', text: 'later user' }] },
        ];
        const result = formatter.format(
            history.map((message, index) =>
                index < 3
                    ? {
                          ...message,
                          metadata: {
                              ...message.metadata,
                              [IMPORTED_TRANSCRIPT_METADATA_KEY]: true,
                          },
                      }
                    : message
            ),
            { provider: 'xai', model: 'grok-4' },
            null
        );
        expect(JSON.stringify(result)).toContain('result-a');
        expect(JSON.stringify(result)).toContain('Tool execution was interrupted');
        expect(result.map((message) => message.role)).toEqual([
            'assistant',
            'tool',
            'assistant',
            'tool',
            'user',
        ]);
    });
    test('does not move later native turns into an incomplete imported group', () => {
        const formatter = new VercelMessageFormatter(mockLogger);
        const history: InternalMessage[] = [
            {
                role: 'assistant',
                content: [],
                metadata: { [IMPORTED_TRANSCRIPT_METADATA_KEY]: true },
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'a', type: 'function', function: { name: 'first', arguments: '{}' } },
                ],
            },
            { role: 'user', content: [{ type: 'text', text: 'native question' }] },
            {
                role: 'assistant',
                content: [],
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'b', type: 'function', function: { name: 'second', arguments: '{}' } },
                ],
            },
            {
                role: 'tool',
                name: 'second',
                toolCallId: 'b',
                success: true,
                content: [{ type: 'text', text: 'native result' }],
            },
        ];
        const result = formatter.format(history, { provider: 'xai', model: 'grok-4' }, null);
        expect(result.map((message) => message.role)).toEqual([
            'assistant',
            'tool',
            'user',
            'assistant',
            'tool',
        ]);
        expect(JSON.stringify(result)).toContain('native result');
    });
    test('does not pull later imported turns ahead of their questions', () => {
        const formatter = new VercelMessageFormatter(mockLogger);
        const metadata = { [IMPORTED_TRANSCRIPT_METADATA_KEY]: true };
        const history: InternalMessage[] = [
            {
                role: 'assistant',
                metadata,
                content: [],
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'a', type: 'function', function: { name: 'first', arguments: '{}' } },
                ],
            },
            { role: 'user', metadata, content: [{ type: 'text', text: 'next question' }] },
            {
                role: 'assistant',
                metadata,
                content: [],
                assistantOutput: { status: 'complete' },
                toolCalls: [
                    { id: 'b', type: 'function', function: { name: 'second', arguments: '{}' } },
                ],
            },
            {
                role: 'tool',
                metadata,
                name: 'second',
                toolCallId: 'b',
                success: true,
                content: [{ type: 'text', text: 'imported-result-b' }],
            },
        ];
        const result = formatter.format(history, { provider: 'xai', model: 'grok-4' }, null);
        expect(result.map((message) => message.role)).toEqual([
            'assistant',
            'tool',
            'user',
            'assistant',
            'tool',
        ]);
        expect(JSON.stringify(result)).toContain('imported-result-b');
    });
    describe('URL string auto-detection', () => {
        test('should inline markdown file content as text for model messages', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const markdown = '# Project notes\n\n- keep this as markdown';
            const messages: InternalMessage[] = [
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: 'Summarize this file' },
                        {
                            type: 'file',
                            data: Buffer.from(markdown, 'utf8').toString('base64'),
                            mimeType: 'text/markdown',
                            filename: 'notes.md',
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-5.4-mini' },
                'You are helpful'
            );

            const userMessage = result.find((m) => m.role === 'user');
            expect(userMessage).toBeDefined();
            if (!userMessage) throw new Error('Expected user message');

            const content = userMessage.content as Array<{ type: string; text?: string }>;
            expect(content).toHaveLength(2);
            expect(content.some((p) => p.type === 'file')).toBe(false);
            expect(content[0]).toEqual({ type: 'text', text: 'Summarize this file' });
            expect(content[1]).toEqual({
                type: 'text',
                text: `Attached file "notes.md" (text/markdown):\n\n${markdown}`,
            });
        });

        test('should inline plain string markdown file content verbatim', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const markdown = '# Project notes\n\nTEST\n\nAAAA';
            const messages: InternalMessage[] = [
                {
                    role: 'user',
                    content: [
                        {
                            type: 'file',
                            data: markdown,
                            mimeType: 'text/markdown',
                            filename: 'notes.md',
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-5.4-mini' },
                'You are helpful'
            );

            const userMessage = result.find((m) => m.role === 'user');
            expect(userMessage).toBeDefined();
            if (!userMessage) throw new Error('Expected user message');

            expect(userMessage.content).toEqual([
                {
                    type: 'text',
                    text: `Attached file "notes.md" (text/markdown):\n\n${markdown}`,
                },
            ]);
        });

        test('should convert image URL string to URL object', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: 'Describe this image' },
                        {
                            type: 'image',
                            image: 'https://example.com/image.png',
                            mimeType: 'image/png',
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-4o' },
                'You are helpful'
            );

            // Find the user message
            const userMessage = result.find((m) => m.role === 'user');
            expect(userMessage).toBeDefined();

            const content = userMessage!.content as Array<{ type: string; image?: URL | string }>;
            const imagePart = content.find((p) => p.type === 'image');
            expect(imagePart).toBeDefined();
            expect(imagePart!.image).toBeInstanceOf(URL);
            expect((imagePart!.image as URL).href).toBe('https://example.com/image.png');
        });

        test('should convert file URL string to URL object', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: 'Summarize this document' },
                        {
                            type: 'file',
                            data: 'https://example.com/document.pdf',
                            mimeType: 'application/pdf',
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-4o' },
                'You are helpful'
            );

            const userMessage = result.find((m) => m.role === 'user');
            expect(userMessage).toBeDefined();

            const content = userMessage!.content as Array<{ type: string; data?: URL | string }>;
            const filePart = content.find((p) => p.type === 'file');
            expect(filePart).toBeDefined();
            expect(filePart!.data).toBeInstanceOf(URL);
            expect((filePart!.data as URL).href).toBe('https://example.com/document.pdf');
        });

        test('should preserve base64 strings as-is', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const base64Image =
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
            const messages: InternalMessage[] = [
                {
                    role: 'user',
                    content: [{ type: 'image', image: base64Image, mimeType: 'image/png' }],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-4o' },
                'You are helpful'
            );

            const userMessage = result.find((m) => m.role === 'user');
            const content = userMessage!.content as Array<{ type: string; image?: string }>;
            const imagePart = content.find((p) => p.type === 'image');
            expect(imagePart!.image).toBe(base64Image);
            expect(typeof imagePart!.image).toBe('string');
        });

        test('should preserve data URI strings as-is', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const dataUri =
                'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
            const messages: InternalMessage[] = [
                {
                    role: 'user',
                    content: [{ type: 'image', image: dataUri, mimeType: 'image/png' }],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-4o' },
                'You are helpful'
            );

            const userMessage = result.find((m) => m.role === 'user');
            const content = userMessage!.content as Array<{ type: string; image?: string }>;
            const imagePart = content.find((p) => p.type === 'image');
            expect(imagePart!.image).toBe(dataUri);
            expect(typeof imagePart!.image).toBe('string');
        });

        test('should handle http:// URLs (not just https://)', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'user',
                    content: [
                        {
                            type: 'image',
                            image: 'http://example.com/image.png',
                            mimeType: 'image/png',
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-4o' },
                'You are helpful'
            );

            const userMessage = result.find((m) => m.role === 'user');
            const content = userMessage!.content as Array<{ type: string; image?: URL }>;
            const imagePart = content.find((p) => p.type === 'image');
            expect(imagePart!.image).toBeInstanceOf(URL);
        });

        test('should preserve URL objects as-is', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const urlObj = new URL('https://example.com/image.png');
            const messages: InternalMessage[] = [
                {
                    role: 'user',
                    content: [
                        {
                            type: 'image',
                            image: urlObj as unknown as string,
                            mimeType: 'image/png',
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-4o' },
                'You are helpful'
            );

            const userMessage = result.find((m) => m.role === 'user');
            const content = userMessage!.content as Array<{ type: string; image?: URL }>;
            const imagePart = content.find((p) => p.type === 'image');
            // URL object should be preserved (or converted back to URL)
            expect(imagePart!.image).toBeInstanceOf(URL);
        });
    });

    describe('Tool call round-trip', () => {
        test('should pass through toolCall.providerOptions on tool-call parts', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const toolProviderOptions = { google: { thoughtSignature: 'sig_123' } };
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Calling tool' }],
                    toolCalls: [
                        {
                            id: 'call-1',
                            type: 'function',
                            function: { name: 'search', arguments: '{"q":"test"}' },
                            providerOptions: toolProviderOptions,
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'google', model: 'gemini-3-flash-preview' },
                null
            );

            const assistantMessage = result.find((m) => m.role === 'assistant');
            const content = assistantMessage!.content as Array<{
                type: string;
                providerOptions?: Record<string, unknown>;
            }>;
            const toolCallPart = content.find((p) => p.type === 'tool-call');

            expect(toolCallPart).toBeDefined();
            expect(toolCallPart!.providerOptions).toEqual(toolProviderOptions);
        });

        test("sends a stored step's gateway reasoning items once, not once per tool call", () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const first = { type: 'reasoning.encrypted', id: 'rs_1', data: 'enc-1' };
            const second = { type: 'reasoning.encrypted', id: 'rs_2', data: 'enc-2' };
            // History written before the stream processor stored each item once.
            const toolCall = (id: string, details: unknown[]) => ({
                id,
                type: 'function' as const,
                function: { name: 'search', arguments: '{}' },
                providerOptions: { openrouter: { reasoning_details: details } },
            });
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [],
                    toolCalls: [
                        toolCall('call-1', [first]),
                        toolCall('call-2', [first]),
                        toolCall('call-3', [first, second]),
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'dexto-nova', model: 'openai/gpt-6-sol' },
                null
            );

            const content = result.find((m) => m.role === 'assistant')!.content as Array<{
                type: string;
                providerOptions?: Record<string, unknown>;
            }>;
            // OpenRouter's client joins the parts' copies into the message's reasoning_details.
            expect(content.map((part) => part.providerOptions)).toEqual([
                { openrouter: { reasoning_details: [first] } },
                undefined,
                { openrouter: { reasoning_details: [second] } },
            ]);
        });

        test('sends every gateway reasoning item of history stored with each item once', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const first = { type: 'reasoning.encrypted', id: 'rs_1', data: 'enc-1' };
            const second = { type: 'reasoning.encrypted', id: 'rs_2', data: 'enc-2' };
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [],
                    toolCalls: [
                        {
                            id: 'call-1',
                            type: 'function',
                            function: { name: 'search', arguments: '{}' },
                            providerOptions: { openrouter: { reasoning_details: [first] } },
                        },
                        {
                            id: 'call-2',
                            type: 'function',
                            function: { name: 'search', arguments: '{}' },
                        },
                        {
                            id: 'call-3',
                            type: 'function',
                            function: { name: 'search', arguments: '{}' },
                            providerOptions: { openrouter: { reasoning_details: [second] } },
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'dexto-nova', model: 'openai/gpt-6-sol' },
                null
            );

            const content = result.find((m) => m.role === 'assistant')!.content as Array<{
                type: string;
                providerOptions?: Record<string, unknown>;
            }>;
            expect(content.map((part) => part.providerOptions)).toEqual([
                { openrouter: { reasoning_details: [first] } },
                undefined,
                { openrouter: { reasoning_details: [second] } },
            ]);
        });

        test('should preserve mixed text and media tool results as content parts', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Reading image' }],
                    toolCalls: [
                        {
                            id: 'call-1',
                            type: 'function',
                            function: { name: 'read_media_file', arguments: '{}' },
                        },
                    ],
                },
                {
                    role: 'tool',
                    toolCallId: 'call-1',
                    name: 'read_media_file',
                    success: true,
                    content: [
                        { type: 'text', text: 'Attached image: blob:abc123' },
                        { type: 'image', image: 'base64-image-data', mimeType: 'image/png' },
                        { type: 'text', text: '[Stored resource_ref:blob:abc123]' },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-5.4-mini' },
                null
            );

            const toolMessage = result.find((m) => m.role === 'tool');
            expect(toolMessage).toBeDefined();

            const content = toolMessage!.content as Array<{
                type: string;
                output: {
                    type: string;
                    value: Array<{ type: string; text?: string; data?: string }>;
                };
            }>;
            const output = content[0]?.output;

            expect(output?.type).toBe('content');
            expect(output?.value).toEqual([
                { type: 'text', text: 'Attached image: blob:abc123' },
                { type: 'media', data: 'base64-image-data', mediaType: 'image/png' },
                { type: 'text', text: '[Stored resource_ref:blob:abc123]' },
            ]);
        });

        test('should strip data URI prefixes from tool-result media data', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Reading image' }],
                    toolCalls: [
                        {
                            id: 'call-1',
                            type: 'function',
                            function: { name: 'read_media_file', arguments: '{}' },
                        },
                    ],
                },
                {
                    role: 'tool',
                    toolCallId: 'call-1',
                    name: 'read_media_file',
                    success: true,
                    content: [
                        {
                            type: 'image',
                            image: 'data:image/png;base64,base64-image-data',
                            mimeType: 'image/png',
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-5.4-mini' },
                null
            );
            const toolMessage = result.find((m) => m.role === 'tool');
            const content = toolMessage!.content as Array<{
                output: { type: string; value: Array<{ type: string; data?: string }> };
            }>;

            expect(content[0]?.output.value).toEqual([
                { type: 'media', data: 'base64-image-data', mediaType: 'image/png' },
            ]);
        });

        test('should send remote tool-result images as a following user message', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Reading image' }],
                    toolCalls: [
                        {
                            id: 'call-1',
                            type: 'function',
                            function: { name: 'read_media_file', arguments: '{}' },
                        },
                    ],
                },
                {
                    role: 'tool',
                    toolCallId: 'call-1',
                    name: 'read_media_file',
                    success: true,
                    content: [
                        { type: 'text', text: 'Read image' },
                        {
                            type: 'image',
                            image: 'https://example.test/api/artifact-exports/signed-token',
                            mimeType: 'image/png',
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-5.4-mini' },
                null
            );

            expect(result.slice(-2)).toEqual([
                {
                    role: 'tool',
                    content: [
                        {
                            type: 'tool-result',
                            toolCallId: 'call-1',
                            toolName: 'read_media_file',
                            output: {
                                type: 'text',
                                value: 'Read image\nAttached image: https://example.test/api/artifact-exports/signed-token',
                            },
                        },
                    ],
                },
                {
                    role: 'user',
                    content: [
                        {
                            type: 'image',
                            image: new URL(
                                'https://example.test/api/artifact-exports/signed-token'
                            ),
                            mediaType: 'image/png',
                        },
                    ],
                },
            ]);
        });

        test('should keep parallel tool results together before remote media', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [],
                    toolCalls: [
                        {
                            id: 'call-1',
                            type: 'function',
                            function: { name: 'read_media_file', arguments: '{}' },
                        },
                        {
                            id: 'call-2',
                            type: 'function',
                            function: { name: 'search', arguments: '{}' },
                        },
                    ],
                },
                {
                    role: 'tool',
                    toolCallId: 'call-1',
                    name: 'read_media_file',
                    success: true,
                    content: [
                        {
                            type: 'image',
                            image: 'https://example.test/image.png',
                            mimeType: 'image/png',
                        },
                    ],
                },
                {
                    role: 'tool',
                    toolCallId: 'call-2',
                    name: 'search',
                    success: true,
                    content: [{ type: 'text', text: 'Search result' }],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-5.4-mini' },
                null
            );

            expect(result.map((message) => message.role)).toEqual([
                'assistant',
                'tool',
                'tool',
                'user',
            ]);
        });

        test('should keep remote media with its turn when a parallel tool call is interrupted', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [],
                    toolCalls: [
                        {
                            id: 'call-media',
                            type: 'function',
                            function: { name: 'read_media_file', arguments: '{}' },
                        },
                        {
                            id: 'call-interrupted',
                            type: 'function',
                            function: { name: 'search', arguments: '{}' },
                        },
                    ],
                },
                {
                    role: 'tool',
                    toolCallId: 'call-media',
                    name: 'read_media_file',
                    success: true,
                    content: [
                        {
                            type: 'image',
                            image: 'https://example.test/image.png',
                            mimeType: 'image/png',
                        },
                    ],
                },
                {
                    role: 'user',
                    content: [{ type: 'text', text: 'Continue after the interrupted tool.' }],
                },
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Done' }],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-5.4-mini' },
                null
            );

            expect(result.map((message) => message.role)).toEqual([
                'assistant',
                'tool',
                'tool',
                'user',
                'user',
                'assistant',
            ]);
            expect(result[2]).toMatchObject({
                role: 'tool',
                content: [
                    {
                        toolCallId: 'call-interrupted',
                        isError: true,
                    },
                ],
            });
            expect(result[3]).toMatchObject({
                role: 'user',
                content: [{ type: 'image', mediaType: 'image/png' }],
            });
            expect(result[4]).toEqual({
                role: 'user',
                content: [{ type: 'text', text: 'Continue after the interrupted tool.' }],
            });
        });

        test('should keep tool-result URL media as text references', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Reading image' }],
                    toolCalls: [
                        {
                            id: 'call-1',
                            type: 'function',
                            function: { name: 'read_media_file', arguments: '{}' },
                        },
                    ],
                },
                {
                    role: 'tool',
                    toolCallId: 'call-1',
                    name: 'read_media_file',
                    success: true,
                    content: [
                        {
                            type: 'image',
                            image: 'https://example.com/image.png',
                            mimeType: 'image/png',
                        },
                    ],
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-5.4-mini' },
                null
            );
            const toolMessage = result.find((m) => m.role === 'tool');
            const content = toolMessage!.content as Array<{
                output: { type: string; value: string };
            }>;

            expect(content[0]?.output).toEqual({
                type: 'text',
                value: 'Attached image: https://example.com/image.png',
            });
        });
    });

    describe('Reasoning round-trip', () => {
        test('omits reasoning parts for OpenAI contexts', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Answer' }],
                    reasoning: 'Thinking...',
                    reasoningMetadata: { openai: { itemId: 'rs_123' } },
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-5.2' },
                null
            );

            const assistantMessage = result.find((m) => m.role === 'assistant');
            const content = assistantMessage!.content as Array<{ type: string }>;
            const reasoningPart = content.find((p) => p.type === 'reasoning');

            expect(reasoningPart).toBeUndefined();
        });

        test('includes reasoning parts for Anthropic contexts', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Answer' }],
                    reasoning: 'Thinking...',
                    reasoningMetadata: { anthropic: { cacheId: 'cache-123' } },
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'anthropic', model: 'claude-3-7-sonnet-20250219' },
                null
            );

            const assistantMessage = result.find((m) => m.role === 'assistant');
            const content = assistantMessage!.content as Array<{
                type: string;
                text?: string;
                providerOptions?: Record<string, unknown>;
            }>;
            const reasoningPart = content.find((p) => p.type === 'reasoning');

            expect(reasoningPart).toBeDefined();
            expect(reasoningPart?.text).toBe('Thinking...');
            expect(reasoningPart?.providerOptions).toEqual({ anthropic: { cacheId: 'cache-123' } });
        });

        test('should not include reasoning part when reasoning is not present', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const messages: InternalMessage[] = [
                {
                    role: 'assistant',
                    assistantOutput: { status: 'complete' },
                    content: [{ type: 'text', text: 'Simple answer' }],
                    // No reasoning field
                },
            ];

            const result = formatter.format(
                messages,
                { provider: 'openai', model: 'gpt-4o' },
                'You are helpful'
            );

            const assistantMessage = result.find((m) => m.role === 'assistant');
            const content = assistantMessage!.content as Array<{ type: string }>;
            const reasoningPart = content.find((p) => p.type === 'reasoning');

            expect(reasoningPart).toBeUndefined();
        });
    });

    describe('provider file support', () => {
        const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        const docxData = Buffer.from('PK\u0003\u0004 not really a docx').toString('base64');

        function formatUserFile(
            context: { provider: llm.LLMProvider; model: string },
            file: { mimeType: string; filename: string; data?: string }
        ) {
            const formatter = new VercelMessageFormatter(mockLogger);
            const result = formatter.format(
                [
                    {
                        role: 'user',
                        content: [
                            { type: 'text', text: 'Look at this' },
                            { type: 'file', data: file.data ?? docxData, ...file },
                        ],
                    },
                ],
                context,
                null
            );
            const user = result.find((m) => m.role === 'user');
            if (!user || typeof user.content === 'string') throw new Error('Expected user parts');
            return user.content as Array<{ type: string; text?: string; mediaType?: string }>;
        }

        test('does not build a file part for an Office file on OpenAI', () => {
            const content = formatUserFile(
                { provider: 'openai', model: 'gpt-5.4-mini' },
                { mimeType: DOCX, filename: 'report.docx' }
            );

            expect(content.some((part) => part.type === 'file')).toBe(false);
            const note = content.find((part) => part.text?.includes('report.docx'));
            expect(note?.type).toBe('text');
            expect(note?.text).toContain(DOCX);
        });

        test('keeps a PDF as a file part on OpenAI', () => {
            const content = formatUserFile(
                { provider: 'openai', model: 'gpt-5.4-mini' },
                { mimeType: 'application/pdf', filename: 'report.pdf' }
            );

            expect(content.find((part) => part.type === 'file')?.mediaType).toBe('application/pdf');
        });

        test('keeps a PDF as a file part on Anthropic', () => {
            const content = formatUserFile(
                { provider: 'anthropic', model: 'claude-sonnet-4-6' },
                { mimeType: 'application/pdf', filename: 'report.pdf' }
            );

            expect(content.find((part) => part.type === 'file')?.mediaType).toBe('application/pdf');
        });

        test('replaces an Office file with a note on Anthropic, which only sends images and PDFs', () => {
            const content = formatUserFile(
                { provider: 'anthropic', model: 'claude-sonnet-4-6' },
                { mimeType: DOCX, filename: 'report.docx' }
            );

            expect(content.some((part) => part.type === 'file')).toBe(false);
            expect(content.some((part) => part.text?.includes('report.docx'))).toBe(true);
        });

        test('keeps an Office file as a file part where the adapter sends it (Bedrock, Google)', () => {
            for (const context of [
                { provider: 'bedrock', model: 'anthropic.claude-sonnet-4-6' },
                { provider: 'google', model: 'gemini-3-flash-preview' },
            ] as const) {
                const content = formatUserFile(context, {
                    mimeType: DOCX,
                    filename: 'report.docx',
                });
                expect(content.find((part) => part.type === 'file')?.mediaType).toBe(DOCX);
            }
        });

        test('replaces a remote text file with a note when the adapter cannot send it', () => {
            const content = formatUserFile(
                { provider: 'openai', model: 'gpt-5.4-mini' },
                {
                    mimeType: 'text/plain',
                    filename: 'notes.txt',
                    data: 'https://example.com/notes.txt',
                }
            );

            expect(content.some((part) => part.type === 'file')).toBe(false);
            expect(content.some((part) => part.text?.includes('notes.txt'))).toBe(true);
        });

        test('does not send an Office file returned by a tool as media', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const result = formatter.format(
                [
                    { role: 'user', content: [{ type: 'text', text: 'Make a doc' }] },
                    {
                        role: 'assistant',
                        content: [],
                        assistantOutput: { status: 'complete' },
                        toolCalls: [
                            {
                                id: 'call-1',
                                type: 'function',
                                function: { name: 'make_doc', arguments: '{}' },
                            },
                        ],
                    },
                    {
                        role: 'tool',
                        name: 'make_doc',
                        toolCallId: 'call-1',
                        success: true,
                        content: [
                            { type: 'file', data: docxData, mimeType: DOCX, filename: 'out.docx' },
                        ],
                    },
                ],
                { provider: 'openai', model: 'gpt-5.4-mini' },
                null
            );

            const tool = result.find((m) => m.role === 'tool');
            expect(JSON.stringify(tool)).toContain('out.docx');
            expect(JSON.stringify(tool)).not.toContain('"type":"media"');
        });

        test('does not forward a remote Office file returned by a tool as a user file part', () => {
            const formatter = new VercelMessageFormatter(mockLogger);
            const result = formatter.format(
                [
                    {
                        role: 'assistant',
                        content: [],
                        assistantOutput: { status: 'complete' },
                        toolCalls: [
                            {
                                id: 'call-1',
                                type: 'function',
                                function: { name: 'make_doc', arguments: '{}' },
                            },
                        ],
                    },
                    {
                        role: 'tool',
                        name: 'make_doc',
                        toolCallId: 'call-1',
                        success: true,
                        content: [
                            {
                                type: 'file',
                                data: 'https://example.com/out.docx',
                                mimeType: DOCX,
                                filename: 'out.docx',
                            },
                        ],
                    },
                ],
                { provider: 'openai', model: 'gpt-5.4-mini' },
                null
            );

            expect(JSON.stringify(result)).not.toContain('"type":"file"');
        });
    });
});

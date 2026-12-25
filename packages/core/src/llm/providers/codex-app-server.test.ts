/* global ReadableStream */

import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
    JSONSchema7,
    LanguageModelV2CallOptions,
    LanguageModelV2StreamPart,
} from '@ai-sdk/provider';
import { DextoRuntimeError } from '../../errors/DextoRuntimeError.js';
import { LLMErrorCode } from '../error-codes.js';
import * as pathUtils from '../../utils/path.js';
import { CodexAppServerClient, createCodexLanguageModel } from './codex-app-server.js';

type TestNotification = {
    method: string;
    params?: unknown;
};

type TestServerRequest = {
    id: number | string;
    method: string;
    params?: unknown;
};

const TOOL_SCHEMA: JSONSchema7 = {
    type: 'object',
    properties: {
        query: { type: 'string' },
    },
    required: ['query'],
    additionalProperties: false,
};

function createCallOptions(
    overrides: Partial<LanguageModelV2CallOptions> = {}
): LanguageModelV2CallOptions {
    return {
        prompt: [
            {
                role: 'user',
                content: [{ type: 'text', text: 'Search the repo for Codex integration details.' }],
            },
        ],
        tools: [
            {
                type: 'function',
                name: 'lookup_repo',
                description: 'Search the repository for matching files.',
                inputSchema: TOOL_SCHEMA,
            },
        ],
        ...overrides,
    };
}

function createMockClient() {
    const notifications = new Set<(message: TestNotification) => void>();
    const requests = new Set<(message: TestServerRequest) => void>();
    let resolveRequestReady: (() => void) | null = null;
    const requestReady = new Promise<void>((resolve) => {
        resolveRequestReady = resolve;
    });

    const client = {
        readAccount: vi.fn().mockResolvedValue({
            account: {
                type: 'chatgpt',
                email: 'user@example.com',
                planType: 'plus',
            },
            requiresOpenaiAuth: false,
        }),
        readRateLimits: vi.fn().mockResolvedValue(null),
        startEphemeralThread: vi.fn().mockResolvedValue({
            thread: {
                id: 'thread-1',
            },
        }),
        startTurn: vi.fn().mockResolvedValue({
            turn: {
                id: 'turn-1',
            },
        }),
        onNotification: vi.fn((listener: (message: TestNotification) => void) => {
            notifications.add(listener);
            return () => {
                notifications.delete(listener);
            };
        }),
        onServerRequest: vi.fn((listener: (message: TestServerRequest) => void) => {
            requests.add(listener);
            resolveRequestReady?.();
            resolveRequestReady = null;
            return () => {
                requests.delete(listener);
            };
        }),
        rejectServerRequest: vi.fn(),
        close: vi.fn().mockResolvedValue(undefined),
    };

    return {
        client,
        requestReady,
        emitNotification(message: TestNotification) {
            for (const listener of notifications) {
                listener(message);
            }
        },
        emitServerRequest(message: TestServerRequest) {
            for (const listener of requests) {
                listener(message);
            }
        },
    };
}

async function readAllParts(
    stream: ReadableStream<LanguageModelV2StreamPart>
): Promise<LanguageModelV2StreamPart[]> {
    const reader = stream.getReader();
    const parts: LanguageModelV2StreamPart[] = [];

    while (true) {
        const { done, value } = await reader.read();
        if (done) {
            return parts;
        }

        parts.push(value);
    }
}

describe('createCodexLanguageModel', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('serializes circular tool payloads in the transcript without throwing', async () => {
        const mock = createMockClient();
        vi.spyOn(CodexAppServerClient, 'create').mockResolvedValue(
            mock.client as unknown as CodexAppServerClient
        );

        const circular: Record<string, unknown> = {};
        circular['self'] = circular;
        const prompt: LanguageModelV2CallOptions['prompt'] = [
            {
                role: 'tool',
                content: [
                    {
                        toolName: 'lookup_repo',
                        toolCallId: 'call-circular',
                        // @ts-expect-error intentionally invalid circular payload to verify safe transcript serialization
                        output: circular,
                    },
                ],
            },
        ];

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
        });

        const execution = await model.doStream(
            createCallOptions({
                prompt,
            })
        );

        await execution.stream.cancel();

        expect(mock.client.startTurn).toHaveBeenCalledWith(
            expect.objectContaining({
                transcript: expect.stringContaining('[REDACTED_CIRCULAR]'),
            })
        );
    });

    it('writes a tool result error without its stack in the transcript', async () => {
        const mock = createMockClient();
        vi.spyOn(CodexAppServerClient, 'create').mockResolvedValue(
            mock.client as unknown as CodexAppServerClient
        );
        const error = new Error('boom');
        error.stack = 'Error: boom\n    at runTool (/srv/app/tools/run.ts:12:3)';
        const prompt: LanguageModelV2CallOptions['prompt'] = [
            {
                role: 'tool',
                content: [
                    {
                        type: 'tool-result',
                        toolName: 'run_tool',
                        toolCallId: 'call-error',
                        // @ts-expect-error a tool can still return an Error, which is not JSON
                        output: { type: 'json', value: { error } },
                    },
                ],
            },
        ];

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
        });
        const execution = await model.doStream(createCallOptions({ prompt }));
        await execution.stream.cancel();

        const transcript: unknown = mock.client.startTurn.mock.calls[0]?.[0]?.transcript;
        expect(transcript).toContain('"error":{"name":"Error","message":"boom"}');
        expect(transcript).not.toContain('/srv/app/tools/run.ts');
    });

    it('bridges Codex dynamic tool requests into AI SDK tool-call stream parts', async () => {
        const mock = createMockClient();
        vi.spyOn(CodexAppServerClient, 'create').mockResolvedValue(
            mock.client as unknown as CodexAppServerClient
        );

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
        });

        const execution = await model.doStream(createCallOptions({ toolChoice: { type: 'auto' } }));
        await mock.requestReady;

        mock.emitServerRequest({
            id: 1,
            method: 'item/tool/call',
            params: {
                threadId: 'thread-1',
                turnId: 'turn-1',
                callId: 'call-1',
                tool: 'lookup_repo',
                arguments: {
                    query: 'codex app server',
                },
            },
        });

        const parts = await readAllParts(execution.stream);

        expect(mock.client.startEphemeralThread).toHaveBeenCalledWith(
            expect.objectContaining({
                dynamicTools: [
                    {
                        name: 'lookup_repo',
                        description: 'Search the repository for matching files.',
                        inputSchema: TOOL_SCHEMA,
                    },
                ],
                developerInstructions: expect.stringContaining(
                    'Host-provided dynamic tools are available'
                ),
            })
        );
        expect(parts.map((part) => part.type)).toEqual([
            'stream-start',
            'tool-input-start',
            'tool-input-delta',
            'tool-input-end',
            'tool-call',
            'finish',
        ]);
        expect(parts[1]).toEqual({
            type: 'tool-input-start',
            id: 'call-1',
            toolName: 'lookup_repo',
        });
        expect(parts[2]).toEqual({
            type: 'tool-input-delta',
            id: 'call-1',
            delta: '{"query":"codex app server"}',
        });
        expect(parts[4]).toEqual({
            type: 'tool-call',
            toolCallId: 'call-1',
            toolName: 'lookup_repo',
            input: '{"query":"codex app server"}',
        });
        expect(parts[5]).toEqual({
            type: 'finish',
            finishReason: 'tool-calls',
            usage: {
                inputTokens: undefined,
                outputTokens: undefined,
                totalTokens: undefined,
            },
        });
        expect(mock.client.rejectServerRequest).not.toHaveBeenCalled();
        expect(mock.client.close).toHaveBeenCalledTimes(1);
    });

    it('returns tool-call content from doGenerate so AI SDK loops can execute tools', async () => {
        const mock = createMockClient();
        vi.spyOn(CodexAppServerClient, 'create').mockResolvedValue(
            mock.client as unknown as CodexAppServerClient
        );

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
        });

        const resultPromise = model.doGenerate(
            createCallOptions({ toolChoice: { type: 'tool', toolName: 'lookup_repo' } })
        );
        await mock.requestReady;

        mock.emitServerRequest({
            id: 7,
            method: 'item/tool/call',
            params: {
                threadId: 'thread-1',
                turnId: 'turn-1',
                callId: 'call-7',
                tool: 'lookup_repo',
                arguments: {
                    query: 'where is the codex provider',
                },
            },
        });

        const result = await resultPromise;

        expect(result.finishReason).toBe('tool-calls');
        expect(result.content).toEqual([
            {
                type: 'tool-call',
                toolCallId: 'call-7',
                toolName: 'lookup_repo',
                input: '{"query":"where is the codex provider"}',
            },
        ]);
        expect(result.warnings).toEqual([]);
        expect(mock.client.startEphemeralThread).toHaveBeenCalledWith(
            expect.objectContaining({
                dynamicTools: [
                    {
                        name: 'lookup_repo',
                        description: 'Search the repository for matching files.',
                        inputSchema: TOOL_SCHEMA,
                    },
                ],
                developerInstructions: expect.stringContaining(
                    'You must call the host tool named "lookup_repo" before your final answer.'
                ),
            })
        );
    });

    it('passes the configured cwd through to the Codex client and thread start', async () => {
        const mock = createMockClient();
        const createSpy = vi
            .spyOn(CodexAppServerClient, 'create')
            .mockResolvedValue(mock.client as unknown as CodexAppServerClient);

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
            cwd: '/tmp/dexto-cloud',
        });

        const execution = await model.doStream(createCallOptions());
        await execution.stream.cancel();

        expect(createSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                cwd: '/tmp/dexto-cloud',
            })
        );
        expect(mock.client.startEphemeralThread).toHaveBeenCalledWith(
            expect.objectContaining({
                cwd: '/tmp/dexto-cloud',
            })
        );
    });

    it('removes the abort listener after the stream finishes', async () => {
        const mock = createMockClient();
        vi.spyOn(CodexAppServerClient, 'create').mockResolvedValue(
            mock.client as unknown as CodexAppServerClient
        );

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
        });
        const abortController = new AbortController();

        const execution = await model.doStream(
            createCallOptions({ abortSignal: abortController.signal })
        );
        await mock.requestReady;

        mock.emitServerRequest({
            id: 9,
            method: 'item/tool/call',
            params: {
                threadId: 'thread-1',
                turnId: 'turn-1',
                callId: 'call-9',
                tool: 'lookup_repo',
                arguments: {
                    query: 'cleanup',
                },
            },
        });

        const parts = await readAllParts(execution.stream);
        abortController.abort(new Error('late abort'));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(parts.at(-1)).toEqual({
            type: 'finish',
            finishReason: 'tool-calls',
            usage: {
                inputTokens: undefined,
                outputTokens: undefined,
                totalTokens: undefined,
            },
        });
    });

    it('emits best-effort ChatGPT rate-limit snapshots to the host callback', async () => {
        const mock = createMockClient();
        mock.client.readRateLimits.mockResolvedValue({
            source: 'chatgpt-login',
            usedPercent: 82,
            exceeded: false,
            limitName: '5-hour usage',
            resetsAt: '2026-03-13T08:40:00.000Z',
            windowMinutes: 300,
        });
        vi.spyOn(CodexAppServerClient, 'create').mockResolvedValue(
            mock.client as unknown as CodexAppServerClient
        );
        const onRateLimitStatus = vi.fn();

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
            onRateLimitStatus,
        });

        const execution = await model.doStream(createCallOptions());
        await Promise.resolve();

        mock.emitNotification({
            method: 'account/rateLimits/updated',
            params: {
                rateLimits: [
                    {
                        limitName: 'weekly usage',
                        usedPercent: 91,
                        resetsAt: '2026-03-15T00:00:00.000Z',
                        windowDurationMins: 10080,
                    },
                ],
            },
        });
        mock.emitNotification({
            method: 'turn/completed',
            params: {
                threadId: 'thread-1',
                turn: {
                    id: 'turn-1',
                    status: 'completed',
                },
            },
        });
        await readAllParts(execution.stream);

        expect(onRateLimitStatus).toHaveBeenCalledWith(
            expect.objectContaining({
                usedPercent: 82,
                exceeded: false,
                limitName: '5-hour usage',
            })
        );
        expect(onRateLimitStatus).toHaveBeenCalledWith(
            expect.objectContaining({
                usedPercent: 91,
                exceeded: false,
                limitName: 'weekly usage',
                windowMinutes: 10080,
            })
        );
    });

    it('maps ChatGPT usage-limit failures to a rate-limit runtime error', async () => {
        const mock = createMockClient();
        vi.spyOn(CodexAppServerClient, 'create').mockResolvedValue(
            mock.client as unknown as CodexAppServerClient
        );
        const onRateLimitStatus = vi.fn();

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
            onRateLimitStatus,
        });

        const execution = await model.doStream(createCallOptions());
        await mock.requestReady;

        mock.emitNotification({
            method: 'error',
            params: {
                threadId: 'thread-1',
                turnId: 'turn-1',
                willRetry: false,
                error: {
                    message: "You've hit your usage limit.",
                    additionalDetails: 'Visit ChatGPT settings to purchase more credits.',
                    codexErrorInfo: {
                        usageLimitExceeded: {},
                    },
                },
            },
        });

        const parts = await readAllParts(execution.stream);
        const errorPart = parts[0];

        expect(errorPart?.type).toBe('error');
        if (!errorPart || errorPart.type !== 'error') {
            expect.fail('Expected a stream error part');
        }

        expect(errorPart.error).toBeInstanceOf(DextoRuntimeError);
        expect((errorPart.error as DextoRuntimeError).code).toBe(LLMErrorCode.RATE_LIMIT_EXCEEDED);
        expect(onRateLimitStatus).toHaveBeenCalledWith(
            expect.objectContaining({
                exceeded: true,
                usedPercent: 100,
            })
        );
    });

    it('fails active streams when the Codex client exits unexpectedly', async () => {
        const mock = createMockClient();
        vi.spyOn(CodexAppServerClient, 'create').mockResolvedValue(
            mock.client as unknown as CodexAppServerClient
        );

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
        });

        const execution = await model.doStream(createCallOptions());

        mock.emitNotification({
            method: 'codex/client-exited',
            params: {
                code: 9,
            },
        });

        const parts = await readAllParts(execution.stream);
        const errorPart = parts[0];

        expect(errorPart?.type).toBe('error');
        if (!errorPart || errorPart.type !== 'error') {
            expect.fail('Expected a stream error part');
        }

        expect(errorPart.error).toBeInstanceOf(DextoRuntimeError);
        if (!(errorPart.error instanceof DextoRuntimeError)) {
            expect.fail('Expected a DextoRuntimeError');
        }

        expect(errorPart.error.message).toContain('Codex app-server exited unexpectedly');
        expect(errorPart.error.message).toContain('code 9');
    });

    it('maps Codex startup failures through the standard LLM error path', async () => {
        const error = new Error('spawn codex ENOENT') as NodeJS.ErrnoException;
        error.code = 'ENOENT';
        vi.spyOn(CodexAppServerClient, 'create').mockRejectedValue(error);

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
        });

        await expect(model.doStream(createCallOptions())).rejects.toMatchObject({
            code: LLMErrorCode.CONFIG_MISSING,
            message: expect.stringContaining('Codex CLI on PATH'),
        });
    });

    it('maps normalized custom-command startup failures through the missing-config path', async () => {
        const error = new Error(
            "Codex CLI command '/tmp/codex' not found on PATH. Install Codex to use ChatGPT Login in Dexto."
        ) as NodeJS.ErrnoException & { isMissingCodexError?: boolean };
        error.code = 'ENOENT';
        error.isMissingCodexError = true;
        vi.spyOn(CodexAppServerClient, 'create').mockRejectedValue(error);

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
        });

        await expect(model.doStream(createCallOptions())).rejects.toMatchObject({
            code: LLMErrorCode.CONFIG_MISSING,
            message: expect.stringContaining('Codex CLI on PATH'),
        });
    });

    it('does not misclassify generic ENOENT spawn failures as missing Codex', async () => {
        const error = new Error('spawn /tmp/invalid-cwd ENOENT') as NodeJS.ErrnoException;
        error.code = 'ENOENT';
        vi.spyOn(CodexAppServerClient, 'create').mockRejectedValue(error);

        const model = createCodexLanguageModel({
            modelId: 'gpt-5.4',
            baseURL: 'codex://chatgpt',
        });

        await expect(model.doStream(createCallOptions())).rejects.toMatchObject({
            code: LLMErrorCode.GENERATION_FAILED,
            message: expect.stringContaining('spawn /tmp/invalid-cwd ENOENT'),
        });
    });

    it('falls back to the default codex command when managed-path resolution throws', () => {
        vi.spyOn(pathUtils, 'getDextoGlobalPath').mockImplementation(() => {
            throw new Error('path resolution failed');
        });

        const ClientCtor = CodexAppServerClient as unknown as {
            new (options?: unknown): CodexAppServerClient;
        };
        const client = new ClientCtor();

        expect((client as unknown as Record<string, unknown>)['command']).toBe('codex');
    });

    it('fails fast when waiting on notifications after the client is closed', async () => {
        const ClientCtor = CodexAppServerClient as unknown as {
            new (options?: unknown): CodexAppServerClient;
        };
        const client = new ClientCtor();

        await client.close();

        await expect(client.waitForNotification('account/login/completed')).rejects.toMatchObject({
            message: 'Codex app-server client is closed',
        });
    });

    it('does not hang when the app-server child ignores close termination', async () => {
        vi.useFakeTimers();

        const ClientCtor = CodexAppServerClient as unknown as {
            new (options?: unknown): CodexAppServerClient;
        };
        const client = new ClientCtor();
        const stderr = new EventEmitter();
        const child = Object.assign(new EventEmitter(), {
            stdin: {
                writable: true,
                write: vi.fn(),
            },
            stdout: new EventEmitter(),
            stderr,
            killed: false,
            exitCode: null,
            signalCode: null,
            kill: vi.fn(() => true),
        });

        (client as unknown as Record<string, unknown>)['child'] = child;

        const closePromise = client.close();
        await vi.advanceTimersByTimeAsync(1_000);
        await closePromise;

        expect(child.kill).toHaveBeenCalledWith();
        expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    });
});

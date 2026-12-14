import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { CloudWaitTimeoutError, createCloudClient } from './index.js';

function mockedCloud(respond: (request: Request) => Response | Promise<Response>) {
    const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        return Promise.resolve(respond(request));
    });
    return { cloud: createCloudClient({ apiKey: 'key', fetch }), fetch };
}

function eventResponse(chunks: string[]) {
    const cancel = vi.fn();
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        },
        cancel,
    });
    return {
        response: new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
        cancel,
    };
}

describe('Cloud workflows', () => {
    afterEach(() => vi.useRealTimers());

    it('keeps named JSON completions separate from text streams', async () => {
        const { cloud } = mockedCloud(async (request) => {
            expect(await request.json()).toMatchObject({ stream: false });
            return Response.json({ choices: [{ message: { content: 'Hello' } }] });
        });
        expectTypeOf<Parameters<typeof cloud.models.complete>[0]>().not.toHaveProperty('stream');
        const { text } = await cloud.models.generateText({
            model: 'test-model',
            prompt: 'Greet me.',
        });
        expect(text).toBe('Hello');
    });

    it('validates and infers model output from the supplied schema', async () => {
        const schema = {
            toJSONSchema: () => ({ type: 'object', properties: { summary: { type: 'string' } } }),
            parse(value: unknown) {
                if (
                    typeof value !== 'object' ||
                    value === null ||
                    !('summary' in value) ||
                    typeof value.summary !== 'string'
                )
                    throw new TypeError('Missing summary.');
                return { summary: value.summary };
            },
        };
        const { cloud } = mockedCloud(async (request) => {
            expect(new URL(request.url).origin).toBe('https://api.dexto.ai');
            expect(await request.json()).toMatchObject({
                model: 'test-model',
                messages: [{ role: 'user', content: 'Summarize the report.' }],
                response_format: {
                    type: 'json_schema',
                    json_schema: { name: 'output', strict: true, schema: schema.toJSONSchema() },
                },
            });
            return Response.json({
                choices: [{ message: { content: '{"summary":"Revenue grew."}' } }],
            });
        });

        const { output } = await cloud.models.generateObject({
            model: 'test-model',
            prompt: 'Summarize the report.',
            schema,
        });
        expectTypeOf(output).toEqualTypeOf<{ summary: string }>();
        expect(output).toEqual({ summary: 'Revenue grew.' });
    });

    it('reads model deltas over chunk boundaries and stops on the stream sentinel', async () => {
        const { response, cancel } = eventResponse([
            ': keep-alive\r\n\r\ndata: {"choices":[{"delta":{"cont',
            'ent":"Hel"}}]}\r',
            '\n\r\ndata: {"choices":[{"delta":{"content":"lo"}}]}\r\n\r\n',
            'data: [DONE]\r\n\r\n',
        ]);
        const { cloud } = mockedCloud(async (request) => {
            expect(request.headers.get('accept')).toBe('text/event-stream');
            expect(await request.json()).toMatchObject({ stream: true });
            return response;
        });
        const text: string[] = [];
        for await (const delta of cloud.models.streamText({
            model: 'test-model',
            prompt: 'Greet me.',
        })) {
            text.push(delta);
        }
        expect(text).toEqual(['Hel', 'lo']);
        expect(cancel).toHaveBeenCalledOnce();
    });

    it('reconnects to a session using its cursor and cancels the transport when iteration stops', async () => {
        const { response, cancel } = eventResponse([
            'id: 43\nevent: run.status\ndata: {"status":\n',
            'data: "running"}\n\n',
        ]);
        const { cloud } = mockedCloud((request) => {
            expect(request.headers.get('Last-Event-ID')).toBe('42');
            expect(request.headers.get('accept')).toBe('text/event-stream');
            return response;
        });
        for await (const event of cloud.agents.sessions.events({
            agentId: 'a',
            sessionId: 's',
            after: '42',
        })) {
            expect(event).toEqual({ id: '43', event: 'run.status', data: { status: 'running' } });
            break;
        }
        expect(cancel).toHaveBeenCalledOnce();
    });

    it('uploads a Blob as bytes and returns downloads as Responses', async () => {
        const data = new Uint8Array([0, 255, 10]);
        const { cloud } = mockedCloud(async (request) => {
            const url = new URL(request.url);
            if (request.method === 'GET') return new Response(data);
            expect(url.searchParams.get('path')).toBe('a/report.bin');
            expect(url.searchParams.get('overwrite')).toBe('true');
            expect(request.headers.get('Content-Type')).toBe('application/octet-stream');
            expect(request.headers.get('Content-Length')).toBe('3');
            expect(new Uint8Array(await request.arrayBuffer())).toEqual(data);
            return Response.json({ id: 'f' }, { status: 201 });
        });
        const file = await cloud.files.upload(new Blob([data]), {
            path: 'a/report.bin',
            overwrite: true,
        });
        const download = await cloud.files.download({ fileId: file.id });
        expect(new Uint8Array(await download.arrayBuffer())).toEqual(data);
    });

    it('honors Retry-After and returns when an agent needs an approval', async () => {
        vi.useFakeTimers();
        const start = Date.now();
        const calls: number[] = [];
        const { cloud } = mockedCloud((request) => {
            expect(request.method).toBe('GET');
            calls.push(Date.now() - start);
            if (calls.length === 1) {
                return Response.json(
                    { error: { code: 'limit', message: 'Wait', retryable: true } },
                    {
                        status: 429,
                        headers: { 'retry-after': '2' },
                    }
                );
            }
            return Response.json({ status: 'waiting_approval' });
        });
        const result = cloud.agents.runs.wait({ agentId: 'a', sessionId: 's', runId: 'r' });
        await vi.advanceTimersByTimeAsync(2_000);
        await expect(result).resolves.toMatchObject({ status: 'waiting_approval' });
        expect(calls).toEqual([0, 2_000]);
    });

    it('times out even when an access token supplier is stalled', async () => {
        const cloud = createCloudClient({
            apiBaseUrl: 'https://api.dexto.test',
            cloudProject: 'project',
            token: () => new Promise<string>(() => {}),
        });
        await expect(
            cloud.agents.runs.wait({ agentId: 'a', sessionId: 's', runId: 'r' }, { timeoutMs: 20 })
        ).rejects.toBeInstanceOf(CloudWaitTimeoutError);
    });

    it('forwards a caller abort while a wait is in progress', async () => {
        const { cloud, fetch } = mockedCloud(() => Response.json({ status: 'running' }));
        const controller = new AbortController();
        const reason = new Error('Caller stopped waiting');
        const result = cloud.agents.runs.wait(
            { agentId: 'a', sessionId: 's', runId: 'r' },
            { signal: controller.signal }
        );
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
        controller.abort(reason);
        await expect(result).rejects.toBe(reason);
    });

    it('bounds waiting and respects caller cancellation', async () => {
        const { cloud, fetch } = mockedCloud(() => Response.json({ status: 'running' }));
        const resource = { agentId: 'a', sessionId: 's', runId: 'r' };
        await expect(cloud.agents.runs.wait(resource, { timeoutMs: 20 })).rejects.toBeInstanceOf(
            CloudWaitTimeoutError
        );
        expect(fetch).toHaveBeenCalledOnce();

        const cancellation = new Error('Caller cancelled');
        const signal = AbortSignal.abort(cancellation);
        await expect(cloud.agents.runs.wait(resource, { signal })).rejects.toBe(cancellation);
        expect(fetch).toHaveBeenCalledOnce();
    });
});

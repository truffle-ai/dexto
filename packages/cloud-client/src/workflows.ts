import type { Client } from 'openapi-fetch';
import { unwrap } from './errors.js';
import { readEvents } from './events.js';
import type { JsonValue, paths } from './generated/v1.js';
import type { V1Body, V1Response } from './index.js';
import type { resourceRoutes } from './resource-routes.js';
import { readResponse, type CloudRequestOptions, type CloudResources } from './resources.js';
import { waitFor, type CloudWaitOptions } from './wait.js';

type Resources = CloudResources<typeof resourceRoutes>;
type CompletionBody = V1Body<'/v1/chat/completions', 'post'>;
type JsonCompletionBody = Omit<CompletionBody, 'stream'>;
type ModelInput = Omit<JsonCompletionBody, 'messages' | 'response_format'> &
    (
        | { prompt: string; messages?: never }
        | { messages: CompletionBody['messages']; prompt?: never }
    );

/** Zod 4 schemas and other validators that can describe their JSON input fit this interface. */
export interface CloudOutputSchema<T> {
    toJSONSchema(): Record<string, unknown>;
    parse(value: unknown): T;
}

function completionBody(input: ModelInput): JsonCompletionBody {
    const { prompt, messages, ...options } = input;
    return { ...options, messages: messages ?? [{ role: 'user', content: prompt }] };
}

export function workflows(http: Client<paths>, resources: Resources) {
    const complete = (input: JsonCompletionBody, options?: CloudRequestOptions) =>
        resources.models.complete({ ...input, stream: false }, options);
    const models = {
        ...resources.models,
        complete,
        async generateText(input: ModelInput, options?: CloudRequestOptions) {
            const response = await complete(completionBody(input), options);
            return { text: response.choices[0]?.message.content ?? null, response };
        },
        async generateObject<T>(
            input: ModelInput & { schema: CloudOutputSchema<T>; schemaName?: string },
            options?: CloudRequestOptions
        ) {
            const { schema, schemaName = 'output', ...model } = input;
            const response = await complete(
                {
                    ...completionBody(model),
                    response_format: {
                        type: 'json_schema',
                        json_schema: {
                            name: schemaName,
                            schema: schema.toJSONSchema() as Record<string, JsonValue>,
                            strict: true,
                        },
                    },
                },
                options
            );
            const text = response.choices[0]?.message.content;
            if (typeof text !== 'string')
                throw new TypeError('The model did not return structured text to validate.');
            return { output: schema.parse(JSON.parse(text) as unknown), response };
        },
        async *streamText(input: ModelInput, options?: CloudRequestOptions) {
            const headers = new Headers(options?.headers);
            headers.set('accept', 'text/event-stream');
            if (options?.idempotencyKey !== undefined)
                headers.set('Idempotency-Key', options.idempotencyKey);
            const { response } = await readResponse(
                http.POST('/v1/chat/completions', {
                    body: { ...completionBody(input), stream: true },
                    headers,
                    parseAs: 'stream',
                    ...(options?.signal === undefined ? {} : { signal: options.signal }),
                })
            );
            for await (const { data } of readEvents(response)) {
                if (typeof data !== 'object' || data === null) continue;
                if ('error' in data) throw new Error('The model stream returned an error.');
                if (!('choices' in data) || !Array.isArray(data.choices)) continue;
                const choice: unknown = data.choices[0];
                if (typeof choice !== 'object' || choice === null || !('delta' in choice)) continue;
                const delta = choice.delta;
                if (
                    typeof delta === 'object' &&
                    delta !== null &&
                    'content' in delta &&
                    typeof delta.content === 'string'
                )
                    yield delta.content;
            }
        },
    };

    const agents = {
        ...resources.agents,
        sessions: {
            ...resources.agents.sessions,
            async *events(
                input: { agentId: string; sessionId: string; after?: string },
                options?: CloudRequestOptions
            ) {
                const { after, ...resource } = input;
                const headers = new Headers(options?.headers);
                headers.set('accept', 'text/event-stream');
                if (after !== undefined) headers.set('Last-Event-ID', after);
                const response = await resources.agents.sessions.events(resource, {
                    ...options,
                    headers,
                });
                yield* readEvents(response);
            },
        },
        runs: {
            ...resources.agents.runs,
            wait(
                input: { agentId: string; sessionId: string; runId: string },
                options?: CloudWaitOptions
            ) {
                return waitFor(
                    (signal) => resources.agents.runs.get(input, { signal }),
                    (run) => run.status !== 'queued' && run.status !== 'running',
                    options
                );
            },
        },
    };

    return {
        models,
        agents,
        media: {
            ...resources.media,
            generations: {
                ...resources.media.generations,
                wait(input: { generationId: string }, options?: CloudWaitOptions) {
                    return waitFor(
                        (signal) => resources.media.generations.get(input, { signal }),
                        (generation) => generation.completed || generation.status === 'failed',
                        options
                    );
                },
            },
        },
        environments: {
            ...resources.environments,
            builds: {
                ...resources.environments.builds,
                wait(
                    input: { environmentId: string; buildId: string },
                    options?: CloudWaitOptions
                ) {
                    return waitFor(
                        (signal) => resources.environments.builds.get(input, { signal }),
                        (build) => build.status !== 'queued' && build.status !== 'building',
                        options
                    );
                },
            },
        },
        files: {
            ...resources.files,
            async upload(
                content: Blob,
                options: CloudRequestOptions & {
                    path: string;
                    overwrite?: boolean;
                    expiresAt?: string;
                }
            ): Promise<V1Response<'/v1/files', 'post'>> {
                const headers = new Headers(options.headers);
                headers.set('content-type', content.type || 'application/octet-stream');
                if (options.idempotencyKey !== undefined)
                    headers.set('Idempotency-Key', options.idempotencyKey);
                const query = {
                    path: options.path,
                    ...(options.overwrite === undefined
                        ? {}
                        : {
                              overwrite: options.overwrite ? ('true' as const) : ('false' as const),
                          }),
                    ...(options.expiresAt === undefined ? {} : { expires_at: options.expiresAt }),
                };
                // The generated octet-stream type is a string placeholder; the wire body is a Blob.
                return unwrap(
                    await http.POST('/v1/files', {
                        params: { query, header: { 'Content-Length': String(content.size) } },
                        body: '',
                        bodySerializer: () => content,
                        headers,
                        ...(options.signal === undefined ? {} : { signal: options.signal }),
                    })
                );
            },
        },
    };
}

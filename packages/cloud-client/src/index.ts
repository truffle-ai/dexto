// A typed client for Dexto's public /v1 API, from the OpenAPI document it serves (DEXTO-2033).

import createClient, { type Client } from 'openapi-fetch';
import type { paths } from './generated/v1.js';
import { resourceRoutes } from './resource-routes.js';
import { bindResources, type CloudResources } from './resources.js';
import { workflows } from './workflows.js';

export { CloudApiError, unwrap } from './errors.js';
export { CloudWaitTimeoutError, type CloudWaitOptions } from './wait.js';
export type { CloudOutputSchema } from './workflows.js';
export type { CloudStreamEvent } from './events.js';
export type { CloudRequestOptions } from './resources.js';

export type { paths } from './generated/v1.js';

const DEXTO_CLOUD_PROJECT_HEADER = 'Dexto-Cloud-Project';

export interface CloudClientOptions {
    /** Such as `https://api.dexto.ai`. */
    readonly apiBaseUrl: string;
    /** An API key, or a function asked before every request for a person's fresh access token. */
    readonly token: string | (() => Promise<string>);
    /** The Cloud project a person's token acts in; null for a key, which acts in its own. */
    readonly cloudProject: string | null;
    readonly fetch?: typeof globalThis.fetch;
}

export interface CloudApiKeyOptions {
    readonly apiKey: string;
    readonly apiBaseUrl?: string;
    readonly fetch?: typeof globalThis.fetch;
}

type Workflows = ReturnType<typeof workflows>;
export type CloudClient = Client<paths> &
    Omit<CloudResources<typeof resourceRoutes>, keyof Workflows> &
    Workflows;

/** `url` without trailing slashes; a loop, not /\/+$/, which is slow on long runs of '/'. */
function withoutTrailingSlashes(url: string): string {
    let end = url.length;
    while (end > 0 && url[end - 1] === '/') end -= 1;
    return url.slice(0, end);
}

export function createCloudClient(options: CloudClientOptions | CloudApiKeyOptions): CloudClient {
    const apiKeyOptions = 'apiKey' in options;
    const credential = apiKeyOptions ? options.apiKey : options.token;
    const project = apiKeyOptions ? null : options.cloudProject;
    const client = createClient<paths>({
        baseUrl: withoutTrailingSlashes(options.apiBaseUrl ?? 'https://api.dexto.ai'),
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
    client.use({
        async onRequest({ request }) {
            const token = typeof credential === 'string' ? credential : await credential();
            request.headers.set('authorization', `Bearer ${token}`);
            if (project !== null) request.headers.set(DEXTO_CLOUD_PROJECT_HEADER, project);
            return request;
        },
    });
    const resources = bindResources(client, resourceRoutes);
    return Object.assign(client, { ...resources, ...workflows(client, resources) });
}

type Method = 'get' | 'put' | 'post' | 'patch' | 'delete';

type JsonOf<Response> = Response extends { content: { 'application/json': infer Json } }
    ? Json
    : never;

/** The JSON a /v1 operation answers with when it succeeds, such as `V1Response<'/v1/secrets', 'get'>`. */
export type V1Response<
    Path extends keyof paths,
    M extends Method & keyof paths[Path],
> = paths[Path][M] extends { responses: infer Responses }
    ? JsonOf<Responses[Extract<keyof Responses, 200 | 201 | 202>]>
    : never;

/** The JSON body a /v1 operation takes, such as `V1Body<'/v1/secrets', 'post'>`. */
export type V1Body<
    Path extends keyof paths,
    M extends Method & keyof paths[Path],
> = paths[Path][M] extends { requestBody?: { content: { 'application/json': infer Body } } }
    ? Body
    : never;

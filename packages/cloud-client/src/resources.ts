import type { Client } from 'openapi-fetch';
import { errorFor } from './errors.js';
import type { paths } from './generated/v1.js';

export interface CloudRequestOptions {
    readonly signal?: AbortSignal;
    readonly headers?: HeadersInit;
    readonly idempotencyKey?: string;
}

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type RequestKind = 'query' | 'body' | 'mixed';
type ResponseKind = 'data' | 'page' | 'raw';
type Route = {
    [Path in keyof paths]: {
        [Verb in Method]: NonNullable<paths[Path][Verb]> extends never
            ? never
            : readonly [Verb, Path, RequestKind, ResponseKind];
    }[Method];
}[keyof paths];

export interface ResourceCatalog {
    readonly [name: string]: Route | ResourceCatalog;
}

type CamelCase<S extends string> = S extends `${infer A}_${infer B}`
    ? `${A}${Capitalize<CamelCase<B>>}`
    : S;
type NamedPath<T> = { [K in keyof T as CamelCase<K & string>]: T[K] };
type Operation<R extends Route> = paths[R[1]][R[0]];
type Parameter<Op, K extends string> = Op extends { parameters: infer P }
    ? K extends keyof P
        ? NonNullable<P[K]> extends never
            ? object
            : NonNullable<P[K]>
        : object
    : object;
type JsonBody<Op> = Op extends { requestBody?: infer B }
    ? NonNullable<B> extends { content: { 'application/json': infer J } }
        ? J
        : object
    : object;
type Input<R extends Route> = NamedPath<Parameter<Operation<R>, 'path'>> &
    (R[2] extends 'mixed'
        ? Parameter<Operation<R>, 'query'> & { body: JsonBody<Operation<R>> }
        : R[2] extends 'body'
          ? JsonBody<Operation<R>>
          : Parameter<Operation<R>, 'query'>);
type Content<T> = T extends { content: { 'application/json': infer J } } ? J : void;
type Data<R extends Route> =
    Operation<R> extends { responses: infer V }
        ? Content<V[Extract<keyof V, 200 | 201 | 202 | 204>]>
        : never;
type Args<R extends Route> =
    Parameter<Operation<R>, 'header'> extends { 'Idempotency-Key': string }
        ? [input: Input<R>, options: CloudRequestOptions & { idempotencyKey: string }]
        : object extends Input<R>
          ? [input?: Input<R>, options?: CloudRequestOptions]
          : [input: Input<R>, options?: CloudRequestOptions];
type PageItem<T> = T extends { data: (infer Item)[] } ? Item : never;
type ResourceMethod<R extends Route> = ((
    ...args: Args<R>
) => Promise<R[3] extends 'raw' ? Response : Data<R>>) &
    (R[3] extends 'page'
        ? { iterate(...args: Args<R>): AsyncIterable<PageItem<Data<R>>> }
        : object);
export type CloudResources<C extends ResourceCatalog> = {
    readonly [K in keyof C]: C[K] extends Route
        ? ResourceMethod<C[K]>
        : C[K] extends ResourceCatalog
          ? CloudResources<C[K]>
          : never;
};

type RequestFields = {
    params: { path: Record<string, unknown>; query?: Record<string, unknown> };
    body?: unknown;
    headers: Headers;
    signal?: AbortSignal;
    parseAs?: 'stream';
};
type RawRequest = (
    method: Method,
    path: keyof paths,
    init: RequestFields
) => Promise<{ response: Response; data?: unknown; error?: unknown }>;

export async function readResponse(
    operation: Promise<{ response: Response; data?: unknown; error?: unknown }>
) {
    const result = await operation;
    if (!result.response.ok) throw errorFor(result.response, result.error);
    return result;
}

function bindOperation(request: RawRequest, route: Route) {
    const [method, path, kind, resultKind] = route;
    const pathFields = Array.from(path.matchAll(/\{([^}]+)\}/g), ([, field]) => field ?? '');

    async function call(fields: Record<string, unknown> = {}, options?: CloudRequestOptions) {
        const remaining = { ...fields };
        const pathParams = Object.fromEntries(
            pathFields.map((field) => {
                const name = field.replace(/_([a-z])/g, (_, character: string) =>
                    character.toUpperCase()
                );
                const value = remaining[name];
                if (typeof value !== 'string' && typeof value !== 'number')
                    throw new TypeError(`Missing Cloud resource identifier ${name}.`);
                // openapi-fetch uses RFC6570 path parameter encoding.
                delete remaining[name];
                return [field, value];
            })
        );
        const headers = new Headers(options?.headers);
        if (options?.idempotencyKey !== undefined)
            headers.set('Idempotency-Key', options.idempotencyKey);
        const body = kind === 'mixed' ? remaining.body : kind === 'body' ? remaining : undefined;
        if (kind === 'mixed') delete remaining.body;

        const result = await readResponse(
            request(method, path, {
                params: {
                    path: pathParams,
                    ...(kind === 'body' ? {} : { query: remaining }),
                },
                ...(body === undefined ? {} : { body }),
                headers,
                ...(options?.signal === undefined ? {} : { signal: options.signal }),
                ...(resultKind === 'raw' ? { parseAs: 'stream' } : {}),
            })
        );

        return resultKind === 'raw' ? result.response : result.data;
    }

    if (resultKind !== 'page') return call;
    return Object.assign(call, {
        async *iterate(fields: Record<string, unknown> = {}, options?: CloudRequestOptions) {
            const seen = new Set<unknown>([fields.after]);
            let query = fields;
            for (;;) {
                const page = await call(query, options);
                if (
                    typeof page !== 'object' ||
                    page === null ||
                    !('data' in page) ||
                    !Array.isArray(page.data)
                )
                    throw new TypeError('Dexto returned an invalid Cloud page.');
                yield* page.data;
                if (!('has_more' in page) || page.has_more !== true) return;
                const cursor = 'next_after' in page ? page.next_after : undefined;
                if ((typeof cursor !== 'string' && typeof cursor !== 'number') || seen.has(cursor))
                    throw new TypeError('Dexto returned an invalid or repeated Cloud page cursor.');
                seen.add(cursor);
                query = { ...fields, after: cursor };
            }
        },
    });
}

function isRoute(value: Route | ResourceCatalog): value is Route {
    return Array.isArray(value);
}

export function bindResources<C extends ResourceCatalog>(
    client: Client<paths>,
    catalog: C
): CloudResources<C> {
    // The catalog checks each method and path against OpenAPI. This is the dynamic dispatch boundary.
    const request = client.request.bind(client) as RawRequest;
    const bind = (tree: ResourceCatalog): Record<string, unknown> =>
        Object.fromEntries(
            Object.entries(tree).map(([name, value]) => [
                name,
                isRoute(value) ? bindOperation(request, value) : bind(value),
            ])
        );
    return bind(catalog) as CloudResources<C>;
}

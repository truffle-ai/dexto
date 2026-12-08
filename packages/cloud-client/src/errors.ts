/** A refusal from Dexto, from its `{ error: { code, message, requestId, retryable } }` envelope. */
export class CloudApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly requestId: string | null;
    readonly retryable: boolean;
    readonly details: unknown;
    /** How long the response's `Retry-After` asks to wait; null when it names no wait. */
    readonly retryAfterSeconds: number | null;

    constructor(input: {
        status: number;
        code: string;
        message: string;
        requestId: string | null;
        retryable: boolean;
        details: unknown;
        retryAfterSeconds: number | null;
    }) {
        super(input.message);
        this.name = 'CloudApiError';
        this.status = input.status;
        this.code = input.code;
        this.requestId = input.requestId;
        this.retryable = input.retryable;
        this.details = input.details;
        this.retryAfterSeconds = input.retryAfterSeconds;
    }
}

/** The response's data, or a CloudApiError for Dexto's error envelope. */
export async function unwrap<Data>(result: {
    data?: Data;
    error?: unknown;
    response: Response;
}): Promise<Data> {
    if (result.error === undefined) {
        if (result.data === undefined) throw errorFor(result.response, null);
        return result.data;
    }
    throw errorFor(result.response, result.error);
}

export function errorFor(response: Response, body: unknown): CloudApiError {
    const status = response.status;
    const envelope = readEnvelope(body);
    return new CloudApiError({
        status,
        code: envelope?.code ?? `http_${status}`,
        message: envelope?.message ?? `Dexto answered HTTP ${status}.`,
        requestId: envelope?.requestId ?? null,
        retryable: envelope?.retryable ?? status >= 500,
        details: envelope?.details,
        retryAfterSeconds: retryAfterSeconds(response.headers.get('retry-after')),
    });
}

/** `Retry-After` as delay-seconds or an HTTP date, in whole seconds from now. */
function retryAfterSeconds(header: string | null): number | null {
    if (header === null) return null;
    const value = header.trim();
    if (/^\d+$/u.test(value)) return Number(value);
    // An HTTP date, such as `Wed, 21 Oct 2026 07:28:00 GMT`.
    if (!/^[A-Za-z]{3}, /u.test(value)) return null;
    const at = Date.parse(value);
    if (Number.isNaN(at)) return null;
    return Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

function readEnvelope(body: unknown): {
    code: string;
    message: string;
    requestId: string | null;
    retryable: boolean;
    details: unknown;
} | null {
    if (typeof body !== 'object' || body === null || !('error' in body)) return null;
    const error: unknown = body.error;
    if (typeof error !== 'object' || error === null) return null;
    const field = (name: string): unknown => (name in error ? Reflect.get(error, name) : undefined);
    const code = field('code');
    const message = field('message');
    if (typeof code !== 'string' || typeof message !== 'string') return null;
    const requestId = field('requestId');
    const retryable = field('retryable');
    return {
        code,
        message,
        requestId: typeof requestId === 'string' ? requestId : null,
        retryable: retryable === true,
        details: field('details'),
    };
}

import { CloudApiError } from './errors.js';

export interface CloudWaitOptions {
    readonly timeoutMs?: number;
    readonly intervalMs?: number;
    readonly signal?: AbortSignal;
}

export class CloudWaitTimeoutError extends Error {
    constructor(readonly timeoutMs: number) {
        super(`Dexto operation did not finish within ${timeoutMs} ms.`);
        this.name = 'CloudWaitTimeoutError';
    }
}

export async function waitFor<T>(
    read: (signal: AbortSignal) => Promise<T>,
    finished: (value: T) => boolean,
    options: CloudWaitOptions = {}
): Promise<T> {
    const { timeoutMs = 60_000, intervalMs = 1_000 } = options;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647)
        throw new RangeError('timeoutMs must be a positive timer duration.');
    if (!Number.isSafeInteger(intervalMs) || intervalMs < 1 || intervalMs > 2_147_483_647)
        throw new RangeError('intervalMs must be a positive timer duration.');

    const caller = options.signal;
    caller?.throwIfAborted();
    const controller = new AbortController();
    const onCallerAbort = () => controller.abort(caller?.reason);
    caller?.addEventListener('abort', onCallerAbort, { once: true });
    const timer = setTimeout(
        () => controller.abort(new CloudWaitTimeoutError(timeoutMs)),
        timeoutMs
    );
    const { signal } = controller;

    async function poll(): Promise<T> {
        for (;;) {
            signal.throwIfAborted();
            let delay = intervalMs;
            try {
                const value = await read(signal);
                signal.throwIfAborted();
                if (finished(value)) return value;
            } catch (error) {
                if (!(error instanceof CloudApiError) || !error.retryable) throw error;
                delay = Math.max(delay, (error.retryAfterSeconds ?? 0) * 1_000);
            }
            await pause(Math.min(delay, timeoutMs), signal);
        }
    }

    let rejectOnAbort: (() => void) | undefined;
    try {
        signal.throwIfAborted();
        const aborted = new Promise<never>((_, reject) => {
            rejectOnAbort = () => reject(signal.reason);
            signal.addEventListener('abort', rejectOnAbort, { once: true });
        });
        return await Promise.race([poll(), aborted]);
    } finally {
        clearTimeout(timer);
        caller?.removeEventListener('abort', onCallerAbort);
        if (rejectOnAbort !== undefined) signal.removeEventListener('abort', rejectOnAbort);
    }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal.reason);
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal.addEventListener('abort', onAbort, { once: true });
    });
}

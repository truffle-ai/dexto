export interface CloudStreamEvent {
    readonly id: string | null;
    readonly event: string;
    readonly data: unknown;
}

/** Decode the SSE framing used by the public Cloud event and completion endpoints. */
export async function* readEvents(response: Response): AsyncGenerator<CloudStreamEvent> {
    if (response.body === null) throw new TypeError('Dexto returned an empty event stream.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let id: string | null = null;
    let event = 'message';
    let data: string[] = [];

    try {
        for (;;) {
            const chunk = await reader.read();
            buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });

            for (;;) {
                const newline = buffer.search(/[\r\n]/u);
                if (newline === -1) break;
                // A CRLF delimiter can be split across network reads.
                if (!chunk.done && newline === buffer.length - 1 && buffer[newline] === '\r') break;
                const line = buffer.slice(0, newline);
                buffer = buffer.slice(newline + (buffer.startsWith('\r\n', newline) ? 2 : 1));
                if (line === '') {
                    if (data.length > 0) {
                        const contents = data.join('\n');
                        if (contents === '[DONE]') return;
                        yield { id, event, data: JSON.parse(contents) as unknown };
                    }
                    data = [];
                    event = 'message';
                    continue;
                }
                const colon = line.indexOf(':');
                const field = colon < 0 ? line : line.slice(0, colon);
                const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /u, '');
                if (field === 'data') data.push(value);
                if (field === 'event') event = value || 'message';
                if (field === 'id' && !value.includes('\u0000')) id = value;
            }
            if (chunk.done) break;
        }
    } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
}

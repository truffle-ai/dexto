import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandFailure } from '../../failure.js';
import { UsageError, type CommandContext, type CommandInput } from '../command.js';
import { createOutput } from '../output.js';
import type { CloudRuntime } from '../runtime.js';
import { chatCommands } from './chats.js';

const query = vi.hoisted(() => vi.fn());
const scopes = vi.hoisted(() => vi.fn());
vi.mock('./workspace.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./workspace.js')>()),
    queryWorkspaceTool: query,
}));
vi.mock('./deploys.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./deploys.js')>()),
    requireLoginScopes: scopes,
}));

const SIGNED_URL = 'https://uploads.dexto.ai/put/secret-signed-token';
const UPLOAD_TOKEN = 'upload-token-value';

function command(verb: string) {
    const found = chatCommands.find((each) => each.path.join(' ') === `chat ${verb}`);
    if (found === undefined) throw new Error(`Missing chat ${verb}`);
    return found;
}

function harness(fetch: CloudRuntime['fetch']) {
    let stdout = '';
    let stderr = '';
    const runtime = {
        color: false,
        environment: {},
        fetch,
        prompt: null,
        signal: new AbortController().signal,
        sleep: async () => undefined,
        stdoutIsTerminal: false,
        writeError: (text: string) => {
            stderr += text;
        },
        writeOutput: (text: string) => {
            stdout += text;
        },
    } as unknown as CloudRuntime;
    const context = {
        runtime,
        output: createOutput(runtime, 'json'),
        invocation: ['dexto', 'chat'],
    } as unknown as CommandContext;
    return { context, output: () => stdout + stderr };
}

function input(positionals: string[], values: CommandInput['values'] = {}): CommandInput {
    return { positionals, values };
}

const session = {
    id: 'chat-1',
    status: 'running',
    title: 'Look at this',
    url: 'https://app.dexto.ai/chat/chat-1',
};

/** Answers dexto_upload_prepare with a signed target and every other tool with `result`. */
function workspace(result: unknown) {
    let next = 0;
    query.mockImplementation(async (_context, tool: string, args: Record<string, unknown>) => {
        if (tool !== 'dexto_upload_prepare') return result;
        next += 1;
        return {
            curl: `curl -X PUT ${SIGNED_URL}`,
            expiresAt: '2026-12-08T02:00:00.000Z',
            headers: {
                'Content-Type': String(args.mimeType),
                'x-dexto-upload-token': UPLOAD_TOKEN,
            },
            method: 'PUT',
            path: `/uploads/upload-${next}/${String(args.filename)}`,
            url: `${SIGNED_URL}/${next}`,
        };
    });
}

function okFetch() {
    return vi.fn(
        async (_url: RequestInfo | URL, _init?: RequestInit) => new Response('{}', { status: 200 })
    );
}

/** Writes the files into a new folder and returns that folder. */
async function files(entries: Record<string, string>): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'dexto-chat-attach-'));
    for (const [name, content] of Object.entries(entries))
        await writeFile(path.join(dir, name), content);
    return dir;
}

function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function toolCalls() {
    return query.mock.calls.map((call) => [call[1], call[2]]);
}

beforeEach(() => {
    query.mockReset();
    scopes.mockReset();
});

describe('chat start --attach', () => {
    it('uploads one file and starts the chat with it attached', async () => {
        const png = path.join(await files({ png: 'png-bytes' }), 'png');
        const fetch = okFetch();
        const { context, output } = harness(fetch);
        workspace({ session });

        const code = await command('start').run(
            context,
            input(['What is in this picture?'], { attach: [png] })
        );

        expect(code).toBe(0);
        expect(toolCalls()).toEqual([
            [
                'dexto_upload_prepare',
                {
                    filename: 'png',
                    mimeType: 'application/octet-stream',
                    purpose: 'chat',
                    sha256: createHash('sha256').update('png-bytes').digest('hex'),
                    sizeBytes: 9,
                },
            ],
            [
                'dexto_chat_start',
                { message: 'What is in this picture?', uploads: ['/uploads/upload-1/png'] },
            ],
        ]);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls[0]?.[0]).toBe(`${SIGNED_URL}/1`);
        expect(JSON.parse(output())).toEqual({ session });
    });

    it('uploads several files in order with their media types', async () => {
        const dir = await files({ 'shot.png': 'a', 'spec.pdf': 'bb' });
        const fetch = okFetch();
        const { context } = harness(fetch);
        workspace({ session });

        await command('start').run(
            context,
            input(['Compare these'], {
                attach: [path.join(dir, 'shot.png'), path.join(dir, 'spec.pdf')],
            })
        );

        expect(toolCalls().map(([tool, args]) => [tool, args.mimeType ?? args.uploads])).toEqual([
            ['dexto_upload_prepare', 'image/png'],
            ['dexto_upload_prepare', 'application/pdf'],
            ['dexto_chat_start', ['/uploads/upload-1/shot.png', '/uploads/upload-2/spec.pdf']],
        ]);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('starts nothing when a file is missing, before any upload', async () => {
        const png = path.join(await files({ png: 'x' }), 'png');
        const fetch = okFetch();
        const { context } = harness(fetch);
        workspace({ session });

        const missing = path.join(path.dirname(png), 'missing.pdf');
        const run = command('start').run(context, input(['Hi'], { attach: [png, missing] }));

        await expect(run).rejects.toMatchObject({
            kind: 'not_found',
            message: `No file at ${missing}.`,
        });
        expect(query).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
    });

    it('refuses a folder or an empty file', async () => {
        const dir = await files({ empty: '' });
        const empty = path.join(dir, 'empty');
        const folder = path.join(dir, 'folder');
        await mkdir(folder);
        const { context } = harness(okFetch());
        workspace({ session });

        await expect(
            command('start').run(context, input(['Hi'], { attach: [folder] }))
        ).rejects.toBeInstanceOf(UsageError);
        await expect(
            command('start').run(context, input(['Hi'], { attach: [empty] }))
        ).rejects.toBeInstanceOf(UsageError);
        expect(query).not.toHaveBeenCalled();
    });

    it('starts no chat when an upload is refused, and prints no signed details', async () => {
        const png = path.join(await files({ png: 'x' }), 'png');
        const fetch = vi.fn(
            async () =>
                new Response(JSON.stringify({ error_description: 'Upload token expired.' }), {
                    status: 403,
                })
        );
        const { context, output } = harness(fetch);
        workspace({ session });

        const failure = await command('start')
            .run(context, input(['Hi'], { attach: [png] }))
            .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(CommandFailure);
        expect(message(failure)).toBe(
            'Could not upload png: The upload was refused (HTTP 403): Upload token expired.'
        );
        expect(toolCalls().map(([tool]) => tool)).toEqual(['dexto_upload_prepare']);
        const shown = `${output()}${message(failure)}`;
        expect(shown).not.toContain(SIGNED_URL);
        expect(shown).not.toContain(UPLOAD_TOKEN);
    });
});

describe('chat send --attach', () => {
    it('uploads the files and sends them with the message', async () => {
        const dir = await files({ 'report.pdf': 'pdf' });
        const fetch = okFetch();
        const { context, output } = harness(fetch);
        const accepted = { status: 'accepted', session };
        workspace(accepted);

        const code = await command('send').run(
            context,
            input(['chat-1', 'Summarize this'], {
                attach: [path.join(dir, 'report.pdf')],
                yes: true,
            })
        );

        expect(code).toBe(0);
        expect(scopes).toHaveBeenCalledWith(context, ['sessions:write']);
        expect(toolCalls()).toEqual([
            [
                'dexto_upload_prepare',
                {
                    filename: 'report.pdf',
                    mimeType: 'application/pdf',
                    purpose: 'chat',
                    sha256: createHash('sha256').update('pdf').digest('hex'),
                    sizeBytes: 3,
                },
            ],
            [
                'dexto_chat_send',
                {
                    sessionId: 'chat-1',
                    message: 'Summarize this',
                    queue: 'steer',
                    uploads: ['/uploads/upload-1/report.pdf'],
                },
            ],
        ]);
        expect(JSON.parse(output())).toEqual(accepted);
        expect(output()).not.toContain(SIGNED_URL);
    });

    it('sends nothing when a file is missing', async () => {
        const { context } = harness(okFetch());
        workspace({});

        await expect(
            command('send').run(
                context,
                input(['chat-1', 'Hi'], { attach: ['/nowhere/at/all.png'], yes: true })
            )
        ).rejects.toMatchObject({ kind: 'not_found' });
        expect(query).not.toHaveBeenCalled();
    });
});

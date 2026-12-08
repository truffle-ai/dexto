import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dextoAccounts } from '@dexto/agent-management';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveConnection } from '../connection.js';
import { cloudCommands, CLOUD_GROUPS } from '../host.js';
import { runCloud, type CloudHost } from '../run.js';
import type { CloudRuntime } from '../runtime.js';

const MCP = 'https://app.dexto.ai/mcp';

const unusedSignIn = async (): Promise<never> => {
    throw new Error('These tests sign in with a saved login.');
};

type Call = { name: string; arguments: Record<string, unknown> };

/** A well-formed chat id the server doesn't find. */
const MISSING = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';

const refusal = (id: number, code: number, message: string, kind: string) => ({
    jsonrpc: '2.0',
    id,
    error: { code, message, data: { kind } },
});

const ok = (id: number, structuredContent: unknown) => ({
    jsonrpc: '2.0',
    id,
    result: { content: [{ type: 'text', text: 'ok' }], structuredContent },
});

/** The queue tools as the server answers them: `taken` is a follow-up a turn already took. */
function reply(id: number, { name, arguments: args }: Call) {
    if (args.sessionId === MISSING)
        return refusal(id, -32004, 'Dexto session was not found.', 'not_found');
    if (args.inputId === 'taken')
        return refusal(
            id,
            -32009,
            'That follow-up has already started: a turn took it from the queue, so it can no longer be edited or cancelled.',
            'invalid_state'
        );
    if (name === 'dexto_chat_queue_list')
        return ok(id, {
            followUps: [
                { id: 'in-1', message: 'Then run the tests', queuedAt: 1, position: 1 },
                { id: 'in-2', message: 'And open a PR', queuedAt: 2, position: 2 },
            ],
            paused: false,
            sessionId: args.sessionId,
        });
    if (name === 'dexto_chat_queue_edit')
        return ok(id, {
            followUp: { id: args.inputId, message: args.message, queuedAt: 1 },
            sessionId: args.sessionId,
        });
    return ok(id, { cancelled: true, id: args.inputId, sessionId: args.sessionId });
}

describe('dexto chat queue', () => {
    let dir: string;
    let stdout: string;
    let stderr: string;
    let answer: string | null;
    let calls: Call[];
    let host: CloudHost;

    const signIn = (scopes: string[]) =>
        dextoAccounts.writeLogin(dir, 'default', {
            kind: 'oauth',
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            clientId: 'dexto-cli',
            appUrl: 'https://app.dexto.ai',
            apiBaseUrl: 'https://api.dexto.ai',
            resource: MCP,
            tokenEndpoint: 'https://app.dexto.ai/api/oauth/token',
            scopes,
            savedAt: '2026-11-01T00:00:00.000Z',
            signedInAs: null,
            cloudProject: null,
        });

    beforeEach(async () => {
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-chat-queue-')), 'accounts');
        stdout = '';
        stderr = '';
        answer = null;
        calls = [];
        await signIn(['sessions:read', 'sessions:write']);
        const environment: Record<string, string> = {};
        const runtime: CloudRuntime = {
            color: false,
            environment,
            homeDirectory: os.tmpdir(),
            fetch: async (input, init) => {
                const request = new globalThis.Request(input, init);
                if (request.url.endsWith('/.well-known/oauth-protected-resource/mcp'))
                    return Response.json({ resource: MCP, dexto_app_scopes: {} });
                if (request.url !== MCP) return Response.json({}, { status: 404 });
                const message = JSON.parse(await request.text());
                if (message.method !== 'tools/call')
                    throw new Error(`Unexpected MCP call ${message.method}.`);
                calls.push(message.params);
                return Response.json(reply(message.id, message.params));
            },
            get prompt() {
                if (answer === null) return null;
                const given = answer;
                return async () => given;
            },
            readStdin: async () => '',
            runProcess: async () => ({ exitCode: 0, output: '' }),
            signal: new AbortController().signal,
            sleep: async () => undefined,
            stdoutIsTerminal: false,
            writeBytes: async () => undefined,
            writeError: (text) => {
                stderr += text;
            },
            writeOutput: (text) => {
                stdout += text;
            },
        };
        host = {
            commands: cloudCommands(dir, unusedSignIn),
            signIn: unusedSignIn,
            groups: CLOUD_GROUPS,
            runtime,
            resolveConnection: (overrides) =>
                resolveConnection({
                    dir,
                    environment,
                    overrides,
                    refresh: async (login: dextoAccounts.OAuthLogin) => login,
                }),
            signInForScopes: async () => false,
        };
    });

    afterEach(async () => {
        await rm(path.dirname(dir), { recursive: true, force: true });
    });

    it('lists the queue in run order, forwarding the chat id', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'queue',
                'list',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                '--json',
            ])
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_chat_queue_list',
                arguments: { sessionId: '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11' },
            },
        ]);
        expect(JSON.parse(stdout)).toEqual({
            data: [
                { id: 'in-1', message: 'Then run the tests', queued_at: 1, position: 1 },
                { id: 'in-2', message: 'And open a PR', queued_at: 2, position: 2 },
            ],
            has_more: false,
            next_after: null,
            paused: false,
            session_id: '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
        });
    });

    it('lists the queue as text at a terminal', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'queue',
                'list',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                '--table',
            ])
        ).toBe(0);
        expect(stdout).toContain('1. in-1  Then run the tests');
        expect(stdout).toContain('2. in-2  And open a PR');
    });

    it('edits a waiting follow-up, forwarding chat, follow-up and words', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'queue',
                'edit',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'in-1',
                'New words',
                '--json',
            ])
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_chat_queue_edit',
                arguments: {
                    sessionId: '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                    inputId: 'in-1',
                    message: 'New words',
                },
            },
        ]);
        expect(JSON.parse(stdout)).toEqual({
            follow_up: { id: 'in-1', message: 'New words', queued_at: 1 },
            session_id: '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
        });
    });

    it('cancels a waiting follow-up once agreed with --yes', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'queue',
                'cancel',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'in-2',
                '--yes',
                '--json',
            ])
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_chat_queue_cancel',
                arguments: { sessionId: '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11', inputId: 'in-2' },
            },
        ]);
        expect(JSON.parse(stdout)).toEqual({
            cancelled: true,
            id: 'in-2',
            session_id: '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
        });
    });

    it('asks before cancelling without --yes and cancels nothing', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'queue',
                'cancel',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'in-2',
                '--json',
            ])
        ).toBe(4);
        const { error } = JSON.parse(stderr);
        expect(error.code).toBe('needs_confirmation');
        expect(error.fix).toContain('--yes');
        expect(calls).toEqual([]);
    });

    it('cancels at a terminal once the person agrees', async () => {
        answer = 'y';
        expect(
            await runCloud(host, [
                'chat',
                'queue',
                'cancel',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'in-2',
                '--table',
            ])
        ).toBe(0);
        expect(calls).toHaveLength(1);
        expect(stdout).toContain(
            'Cancelled follow-up in-2 in 0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11.'
        );
    });

    it.each([
        [
            'edit',
            [
                'chat',
                'queue',
                'edit',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'taken',
                'New words',
                '--json',
            ],
        ],
        [
            'cancel',
            [
                'chat',
                'queue',
                'cancel',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'taken',
                '--yes',
                '--json',
            ],
        ],
    ])('refuses to %s a follow-up a turn already took, in CLI terms', async (_, argv) => {
        expect(await runCloud(host, argv)).toBe(1);
        const { error } = JSON.parse(stderr);
        expect(error.code).toBe('conflict');
        expect(error.message).toBe(
            'Follow-up taken has already started: a turn took it from the queue, so it can no longer be edited or cancelled.'
        );
        expect(error.fix).toBe('dexto chat queue list 0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11');
        expect(stdout).toBe('');
    });

    it.each([
        [
            [
                'chat',
                'queue',
                'edit',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'in-1',
                'New words',
                '--dry-run',
            ],
            'dexto_chat_queue_edit',
            {
                sessionId: '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                inputId: 'in-1',
                message: 'New words',
            },
        ],
        [
            [
                'chat',
                'queue',
                'cancel',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'in-1',
                '--dry-run',
            ],
            'dexto_chat_queue_cancel',
            { sessionId: '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11', inputId: 'in-1' },
        ],
    ])('shows the call with --dry-run, without asking or making it', async (argv, tool, args) => {
        expect(await runCloud(host, argv)).toBe(0);
        expect(JSON.parse(stdout)).toEqual({ dry_run: true, tool, arguments: args });
        expect(calls).toEqual([]);
    });

    it('fails as not found for a chat Dexto does not find', async () => {
        expect(await runCloud(host, ['chat', 'queue', 'list', MISSING, '--json'])).toBe(5);
        expect(JSON.parse(stderr).error.code).toBe('not_found');
    });

    it.each([[[]], [['--dry-run']], [['--dry-run', '--json']]])(
        'refuses a blank edit message %j before showing or making the call',
        async (flags) => {
            expect(
                await runCloud(host, [
                    'chat',
                    'queue',
                    'edit',
                    '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                    'in-1',
                    '  ',
                    ...flags,
                ])
            ).toBe(2);
            expect(stdout).toBe('');
            expect(stderr).toContain('must not be blank');
            expect(calls).toEqual([]);
        }
    );

    it.each([
        [['list', 'nope']],
        [['edit', 'nope', 'in-1', 'New words']],
        [['cancel', 'nope', 'in-1', '--yes']],
    ])('refuses a malformed chat id before calling Dexto: %j', async (args) => {
        expect(await runCloud(host, ['chat', 'queue', ...args, '--json'])).toBe(2);
        expect(JSON.parse(stderr).error.code).toBe('invalid_input');
        expect(calls).toEqual([]);
    });

    it('refuses missing arguments without calling Dexto', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'queue',
                'edit',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'in-1',
            ])
        ).toBe(2);
        expect(
            await runCloud(host, [
                'chat',
                'queue',
                'cancel',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                '--yes',
            ])
        ).toBe(2);
        expect(calls).toEqual([]);
    });

    it('needs sessions:write to edit or cancel, and sessions:read to list', async () => {
        await signIn(['sessions:read']);
        expect(
            await runCloud(host, [
                'chat',
                'queue',
                'edit',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'in-1',
                'x',
            ])
        ).toBe(3);
        expect(JSON.parse(stderr).error.fix).toContain('sessions:write');
        stderr = '';
        expect(
            await runCloud(host, [
                'chat',
                'queue',
                'cancel',
                '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11',
                'in-1',
                '--yes',
            ])
        ).toBe(3);
        expect(JSON.parse(stderr).error.fix).toContain('sessions:write');
        expect(calls).toEqual([]);

        await signIn(['sessions:write']);
        stderr = '';
        expect(
            await runCloud(host, ['chat', 'queue', 'list', '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11'])
        ).toBe(3);
        expect(JSON.parse(stderr).error.fix).toContain('sessions:read');
        expect(calls).toEqual([]);
    });
});

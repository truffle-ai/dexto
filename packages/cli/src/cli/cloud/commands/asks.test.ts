import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dextoAccounts } from '@dexto/agent-management';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveConnection } from '../connection.js';
import { cloudCommands, CLOUD_GROUPS } from '../host.js';
import { runCloud, type CloudHost } from '../run.js';
import type { CloudRuntime } from '../runtime.js';
import { jsonKeys } from '../output.js';

const MCP = 'https://app.dexto.ai/mcp';
/** A reply the stubbed MCP sends as a JSON-RPC error instead of a result. */
class RpcError {
    constructor(readonly error: { code: number; message: string; data?: unknown }) {}
}

const unusedSignIn = async (): Promise<never> => {
    throw new Error('No sign-ins in tests');
};

describe('asks answer over the Dexto MCP', () => {
    let dir: string;
    let stdout: string;
    let stderr: string;
    let calls: { name: string; arguments: unknown }[];
    let replies: unknown[];
    let host: CloudHost;

    async function signIn(scopes: string[]) {
        await dextoAccounts.writeLogin(dir, 'default', {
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
    }

    async function cli(...args: string[]): Promise<number> {
        return await runCloud(host, [...args, '--json']);
    }

    const output = () => JSON.parse(stdout);

    beforeEach(async () => {
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-asks-')), 'accounts');
        stdout = '';
        stderr = '';
        calls = [];
        replies = [];
        await signIn(['sessions:write']);
        const runtime: CloudRuntime = {
            color: false,
            environment: {},
            homeDirectory: os.tmpdir(),
            fetch: async (input, init) => {
                const request = new globalThis.Request(input, init);
                if (request.url !== MCP)
                    return Response.json({ resource: MCP, dexto_app_scopes: {} });
                const message = await request.json();
                calls.push(message.params);
                const value = replies.shift();
                if (value === undefined) throw new Error('Unexpected MCP call');
                if (value instanceof RpcError)
                    return Response.json({ jsonrpc: '2.0', id: message.id, error: value.error });
                return Response.json({
                    jsonrpc: '2.0',
                    id: message.id,
                    result: { content: [], structuredContent: value },
                });
            },
            prompt: null,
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
                    environment: runtime.environment,
                    overrides,
                    refresh: async (login: dextoAccounts.OAuthLogin) => login,
                }),
            signInForScopes: async () => false,
        };
    });

    afterEach(async () => {
        await rm(path.dirname(dir), { recursive: true, force: true });
    });

    const ASK_ID = '5d2c8f10-3a4b-4c6d-8e9f-0a1b2c3d4e5f';

    it('sends the picks in order with the note, and prints the answer', async () => {
        replies = [{ answered: true, delivery: 'sent_to_asking_chat' }];
        expect(
            await cli(
                'asks',
                'answer',
                ASK_ID,
                '--pick',
                'Postgres',
                '--pick',
                'Weekly',
                '--note',
                'Keep the old table a week.'
            ),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_ask_answer',
                arguments: {
                    askId: ASK_ID,
                    picks: ['Postgres', 'Weekly'],
                    note: 'Keep the old table a week.',
                },
            },
        ]);
        expect(output()).toEqual(jsonKeys({ answered: true, delivery: 'sent_to_asking_chat' }));
    });

    it('answers with a note alone, sending no picks', async () => {
        replies = [{ answered: true, delivery: 'saved_on_task' }];
        expect(
            await cli('asks', 'answer', ASK_ID.toUpperCase(), '--note', 'Wait until Monday.'),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_ask_answer',
                arguments: { askId: ASK_ID, note: 'Wait until Monday.' },
            },
        ]);
        expect(output()).toEqual(jsonKeys({ answered: true, delivery: 'saved_on_task' }));
    });

    it('previews the call with --dry-run without calling the server', async () => {
        await signIn([]);
        expect(
            await cli('asks', 'answer', ASK_ID, '--pick', 'Merge now', '--dry-run'),
            stderr
        ).toBe(0);
        expect(output()).toEqual({
            dry_run: true,
            tool: 'dexto_ask_answer',
            arguments: { askId: ASK_ID, picks: ['Merge now'] },
        });
        expect(calls).toEqual([]);
    });

    it("passes the server's refusals through as tool errors", async () => {
        replies = [
            new RpcError({
                code: -32602,
                message: "Pick one of each question's option labels, or say the answer in `note`.",
                data: { kind: 'invalid_arguments' },
            }),
            new RpcError({
                code: -32004,
                message: 'No such ask waits on the person.',
                data: { kind: 'not_found' },
            }),
        ];
        expect(await cli('asks', 'answer', ASK_ID, '--pick', 'Maybe')).toBe(2);
        expect(stderr + stdout).toContain("Pick one of each question's option labels");
        expect(await cli('asks', 'answer', ASK_ID, '--pick', 'Merge now')).toBe(5);
        expect(stderr + stdout).toContain('No such ask waits on the person.');
        expect(calls).toHaveLength(2);
    });

    it('refuses a bad ask id, a missing answer or a missing permission before calling the server', async () => {
        expect(await cli('asks', 'answer', 'ask-1', '--pick', 'Merge now')).toBe(2);
        expect(await cli('asks', 'answer', ASK_ID)).toBe(2);
        expect(stderr).toContain('--pick, --note or both');
        await signIn(['sessions:read']);
        expect(await cli('asks', 'answer', ASK_ID, '--pick', 'Merge now')).toBe(3);
        expect(stderr).toContain('sessions:write');
        expect(calls).toEqual([]);
    });
});

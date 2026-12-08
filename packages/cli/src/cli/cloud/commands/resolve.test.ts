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
const unusedSignIn = async (): Promise<never> => {
    throw new Error('No sign-ins in tests');
};

/** A reply the fake MCP sends: a tool's structured result, or a JSON-RPC refusal. */
type Reply = { value: unknown } | { error: { code: number; message: string; data?: unknown } };

describe('dexto resolve over the Dexto MCP', () => {
    let dir: string;
    let stdout: string;
    let stderr: string;
    let calls: { name: string; arguments: Record<string, unknown> }[];
    let replies: Reply[];
    let terminal: boolean;
    let stdin: string;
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
        return await runCloud(host, terminal ? args : [...args, '--json']);
    }

    const output = () => JSON.parse(stdout);

    beforeEach(async () => {
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-resolve-')), 'accounts');
        stdout = '';
        stderr = '';
        terminal = false;
        stdin = '';
        calls = [];
        replies = [];
        await signIn(['projects:read']);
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
                const reply = replies.shift();
                if (reply === undefined) throw new Error('Unexpected MCP call');
                return Response.json(
                    'error' in reply
                        ? { jsonrpc: '2.0', id: message.id, error: reply.error }
                        : {
                              jsonrpc: '2.0',
                              id: message.id,
                              result: { content: [], structuredContent: reply.value },
                          }
                );
            },
            prompt: null,
            readStdin: async () => stdin,
            runProcess: async () => ({ exitCode: 0, output: '' }),
            signal: new AbortController().signal,
            sleep: async () => undefined,
            get stdoutIsTerminal() {
                return terminal;
            },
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

    it('opens an address as the tool names it', async () => {
        const value = {
            kind: 'project',
            id: 'p1',
            address: 'truffle/billing',
            title: 'Billing',
            link: 'https://app.dexto.ai/truffle/billing',
            acceptsIssues: true,
            readable: true,
            untrustedContent: true,
        };
        replies = [{ value }];
        expect(await cli('resolve', 'billing', '--yes'), stderr).toBe(0);
        expect(calls).toEqual([{ name: 'dexto_resolve', arguments: { address: 'billing' } }]);
        expect(output()).toEqual(jsonKeys(value));
    });

    it('names the item and its link at a terminal', async () => {
        terminal = true;
        replies = [
            {
                value: {
                    kind: 'issue',
                    id: 'i1',
                    address: 'truffle/billing#13',
                    title: 'Refund stuck',
                    link: 'https://app.dexto.ai/truffle/billing/issues/13',
                    untrustedContent: true,
                },
            },
        ];
        expect(await cli('resolve', 'billing#13'), stderr).toBe(0);
        expect(stdout).toContain('issue truffle/billing#13 · Refund stuck');
        expect(stdout).toContain('https://app.dexto.ai/truffle/billing/issues/13');
    });

    it('pages a directory with --after and --limit', async () => {
        const page = {
            children: [{ id: 'a', name: 'Billing' }],
            pagination: { limit: 1, nextCursor: 'c2' },
        };
        replies = [{ value: page }];
        expect(await cli('resolve', 'truffle', '--after', 'c1', '--limit', '1'), stderr).toBe(0);
        expect(calls).toEqual([
            { name: 'dexto_resolve', arguments: { address: 'truffle', cursor: 'c1', limit: 1 } },
        ]);
        expect(output()).toEqual(jsonKeys(page));
    });

    it('says how to read the next directory page at a terminal', async () => {
        terminal = true;
        replies = [
            {
                value: {
                    children: [{ id: 'a', name: 'Billing' }],
                    pagination: { limit: 1, nextCursor: 'c2' },
                },
            },
        ];
        expect(await cli('resolve', 'truffle', '--limit', '1'), stderr).toBe(0);
        expect(stdout).toContain('Billing');
        expect(stderr).toContain('--after c2');
    });

    it('names an App and lists what it holds at a terminal', async () => {
        terminal = true;
        replies = [
            {
                value: {
                    kind: 'app',
                    address: 'truffle/apps/crm',
                    title: 'CRM',
                    link: 'https://app.dexto.ai/truffle/apps/crm',
                    children: [
                        {
                            id: 'data',
                            title: 'Data collections',
                            address: '/truffle/apps/crm/data',
                        },
                    ],
                },
            },
        ];
        expect(await cli('resolve', 'truffle/apps/crm'), stderr).toBe(0);
        expect(stdout).toContain('app truffle/apps/crm · CRM');
        expect(stdout).toContain('Data collections');
        expect(stderr).not.toContain('--after');
    });

    it('rejects an out-of-range limit before calling', async () => {
        expect(await cli('resolve', 'truffle', '--limit', '101')).toBe(2);
        expect(await cli('resolve', 'truffle', '--limit', '0')).toBe(2);
        expect(calls).toEqual([]);
    });

    it('reports what the person cannot reach as not found', async () => {
        replies = [{ error: { code: -32602, message: 'Not found.', data: { kind: 'not_found' } } }];
        expect(await cli('resolve', 'truffle/secret')).toBe(5);
        expect(JSON.parse(stderr).error).toMatchObject({ code: 'not_found' });
    });

    it('names a read permission when the sign-in has none of them', async () => {
        replies = [
            {
                error: {
                    code: -32003,
                    message: 'This needs a read permission.',
                    data: { kind: 'insufficient_scope', scopes: ['apps:read', 'projects:read'] },
                },
            },
        ];
        expect(await cli('resolve', 'truffle/billing')).toBe(3);
        expect(stderr).toContain('apps:read');
    });
});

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
const REF = '/acme/apps/install-1/data/tasks/task-1/rec-1';
const REQUEST = '33333333-3333-4333-8333-333333333333';

const TOOLS = [
    {
        name: 'dexto_app_record_update',
        inputSchema: {
            type: 'object',
            properties: {
                confirm: {},
                expectedVersion: {},
                ref: {},
                requestId: {},
                value: {},
            },
        },
        _meta: { 'dexto/level': 'approve' },
    },
];

const unusedSignIn = async (): Promise<never> => {
    throw new Error('These tests sign in with a saved login.');
};

/** A refusal as the Dexto MCP sends it: a JSON-RPC error whose data names the kind. */
const refusal = (id: number, kind: string, message: string) => ({
    jsonrpc: '2.0',
    id,
    error: { code: -32000, message, data: { kind, retryable: false, resume: null } },
});

describe('dexto apps records update', () => {
    let dir: string;
    let stdout: string;
    let stderr: string;
    let stdin: string;
    let calls: Record<string, unknown>[];
    let answer: (id: number, args: Record<string, unknown>) => unknown;
    let host: CloudHost;

    const signInWith = async (scopes: string[]) =>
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

    beforeEach(async () => {
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-app-records-')), 'accounts');
        stdout = '';
        stderr = '';
        stdin = '';
        calls = [];
        answer = (id) => {
            const structuredContent = { version: 'v2' };
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
                    structuredContent,
                },
            };
        };
        await signInWith(['apps:read', 'apps:write']);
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
                if (message.method === 'tools/list')
                    return Response.json({
                        jsonrpc: '2.0',
                        id: message.id,
                        result: { tools: TOOLS },
                    });
                expect(message.params.name).toBe('dexto_app_record_update');
                calls.push(message.params.arguments);
                return Response.json(answer(message.id, message.params.arguments));
            },
            prompt: null,
            readStdin: async () => stdin,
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

    const update = (...args: string[]) => runCloud(host, ['apps', 'records', 'update', ...args]);

    it('replaces the record only with --yes, sending confirm and the given request id', async () => {
        const args = [
            REF,
            '--data',
            '{"title":"Ship it"}',
            '--expected-version',
            'v1',
            '--request-id',
            REQUEST,
            '--json',
        ];

        expect(await update(...args)).toBe(4);
        expect(JSON.parse(stderr).error.fix).toContain('--yes');
        expect(calls).toHaveLength(0);

        expect(await update(...args, '--yes')).toBe(0);
        expect(calls).toEqual([
            {
                ref: REF,
                value: { title: 'Ship it' },
                expectedVersion: 'v1',
                requestId: REQUEST,
                confirm: true,
            },
        ]);
        expect(JSON.parse(stdout)).toEqual({ ref: REF, version: 'v2', request_id: REQUEST });
    });

    it('picks a request id when none is given and prints it with the new version', async () => {
        stdin = '{"title":"From stdin"}';
        expect(
            await update(REF, '--file', '-', '--expected-version', 'v1', '--yes', '--table')
        ).toBe(0);
        const requestId = calls[0]?.requestId;
        expect(requestId).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/u
        );
        expect(calls[0]?.value).toEqual({ title: 'From stdin' });
        expect(stdout).toContain(`Updated ${REF}. New version: v2`);
        expect(stdout).toContain(`Request id: ${String(requestId)}`);
    });

    it('fails a stale version as a conflict', async () => {
        answer = (id) =>
            refusal(id, 'conflict', 'The app record changed. Open it again before editing.');
        expect(
            await update(REF, '--data', '{}', '--expected-version', 'v0', '--yes', '--json')
        ).toBe(1);
        expect(JSON.parse(stderr).error).toMatchObject({
            code: 'conflict',
            message: 'The app record changed. Open it again before editing.',
        });
    });

    it("passes the tool's other refusals through", async () => {
        answer = (id) => refusal(id, 'not_found', 'No editable app record matches that address.');
        expect(
            await update(REF, '--data', '{}', '--expected-version', 'v1', '--yes', '--json')
        ).toBe(5);
        expect(JSON.parse(stderr).error.code).toBe('not_found');

        stderr = '';
        answer = (id) =>
            refusal(id, 'invalid_arguments', 'Only the owner can change sharing relationships.');
        expect(
            await update(REF, '--data', '{}', '--expected-version', 'v1', '--yes', '--json')
        ).toBe(2);
        expect(JSON.parse(stderr).error.message).toBe(
            'Only the owner can change sharing relationships.'
        );
    });

    it('needs a ref, a value, a version and a UUID request id before any call', async () => {
        expect(await update('--data', '{}', '--expected-version', 'v1', '--yes')).toBe(2);
        expect(await update(REF, '--expected-version', 'v1', '--yes')).toBe(2);
        expect(await update(REF, '--data', '{nope', '--expected-version', 'v1', '--yes')).toBe(2);
        expect(await update(REF, '--data', '{}', '--yes')).toBe(2);
        expect(
            await update(
                REF,
                '--data',
                '{}',
                '--expected-version',
                'v1',
                '--request-id',
                'nope',
                '--yes'
            )
        ).toBe(2);
        expect(calls).toHaveLength(0);
    });

    it('asks for apps:write before any call', async () => {
        await signInWith(['apps:read']);
        expect(
            await update(REF, '--data', '{}', '--expected-version', 'v1', '--yes', '--json')
        ).toBe(3);
        expect(JSON.parse(stderr).error.fix).toContain('apps:write');
        expect(calls).toHaveLength(0);
    });
});

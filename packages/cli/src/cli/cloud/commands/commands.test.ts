import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dextoAccounts } from '@dexto/agent-management';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveConnection } from '../connection.js';
import { cloudCommands, CLOUD_GROUPS } from '../host.js';
import { runCloud, type CloudHost } from '../run.js';
import type { CloudRuntime } from '../runtime.js';
import type { SignInContext } from '../../commands/auth/sign-in-commands.js';

const unusedSignIn = async (): Promise<never> => {
    throw new Error('These tests sign in with a key or a saved login.');
};

describe('cloud secrets, web and data-deletions', () => {
    let dir: string;
    let stdout: string;
    let stderr: string;
    let stdin: string;
    let bytes: Uint8Array[];
    let requests: { method: string; url: string; body: unknown; headers: globalThis.Headers }[];
    let reply: (url: string) => Response;
    let host: CloudHost;

    beforeEach(async () => {
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-cloud-cmd-')), 'accounts');
        stdout = '';
        stderr = '';
        stdin = '';
        bytes = [];
        requests = [];
        reply = () => Response.json({});
        const runtime: CloudRuntime = {
            color: false,
            environment: { DEXTO_API_KEY: 'dxt_key' },
            homeDirectory: os.tmpdir(),
            fetch: async (input, init) => {
                const request = new globalThis.Request(input, init);
                const text = await request.text();
                const isJson =
                    request.headers.get('content-type')?.includes('json') ?? text.startsWith('{');
                requests.push({
                    method: request.method,
                    url: request.url,
                    body: text.length === 0 ? null : isJson ? JSON.parse(text) : text,
                    headers: request.headers,
                });
                return reply(request.url);
            },
            prompt: null,
            readStdin: async () => stdin,
            runProcess: async () => ({ exitCode: 0, output: '' }),
            signal: new AbortController().signal,
            sleep: async () => undefined,
            stdoutIsTerminal: false,
            writeBytes: async (chunk) => {
                bytes.push(chunk);
            },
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

    it('uses a separate operator login for dry runs, grants, retries and history', async () => {
        await dextoAccounts.writeLogin(path.join(dir, 'operator'), 'default', {
            kind: 'oauth',
            accessToken: 'operator-access',
            refreshToken: 'operator-refresh',
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            clientId: 'dexto-cli',
            appUrl: 'https://app.dexto.ai',
            apiBaseUrl: 'https://api.dexto.ai',
            resource: 'https://app.dexto.ai/api/internal/admin/mcp',
            tokenEndpoint: 'https://app.dexto.ai/api/oauth/token',
            scopes: ['admin:credits'],
            savedAt: '2026-11-01T00:00:00.000Z',
            signedInAs: null,
            cloudProject: null,
        });
        reply = () =>
            Response.json(
                {
                    balance_usd: 25,
                    credits_usd: 25,
                    dry_run: false,
                    grant_id: '123e4567-e89b-42d3-a456-426614174000',
                    organization_id: '123e4567-e89b-42d3-a456-426614174001',
                    recipient_id: '123e4567-e89b-42d3-a456-426614174002',
                },
                { status: 201 }
            );
        const command = [
            'admin',
            'credits',
            'grant',
            'test@example.com',
            '25',
            '--reason',
            'test support',
            '--idempotency-key',
            'request-1',
            '--json',
        ];
        expect(await runCloud(host, command)).toBe(0);
        expect(requests[0]).toMatchObject({
            method: 'POST',
            url: 'https://api.dexto.ai/v1/admin/credit_grants',
            body: {
                email: 'test@example.com',
                credits_usd: 25,
                reason: 'test support',
                idempotency_key: 'request-1',
            },
        });
        expect(requests[0]?.headers.get('authorization')).toBe('Bearer operator-access');
        expect(await runCloud(host, command)).toBe(0);
        expect(requests[1]?.body).toEqual(requests[0]?.body);
        expect(await runCloud(host, [...command, '--dry-run'])).toBe(0);
        expect(requests[2]?.body).toMatchObject({ dry_run: true });
        reply = () =>
            Response.json({ data: [], has_more: false, next_after: null, object: 'list' });
        expect(await runCloud(host, ['admin', 'credits', 'list', '--json'])).toBe(0);
        expect(requests[3]?.method).toBe('GET');
        expect(await runCloud(host, [...command, '--api-key', 'wrong-key'])).not.toBe(0);
        expect(requests).toHaveLength(4);
        stderr = '';
        expect(
            await runCloud(host, [
                'admin',
                'credits',
                'grant',
                'test@example.com',
                '25',
                '--reason',
                'test support',
                '--json',
            ])
        ).toBe(2);
        expect(JSON.parse(stderr).error.message).toContain('--idempotency-key');
        expect(requests).toHaveLength(4);
        stderr = '';
        reply = () => {
            throw new TypeError('connection dropped');
        };
        expect(await runCloud(host, command)).toBe(1);
        const attempted = requests[4]?.body as { idempotency_key: string };
        expect(attempted.idempotency_key).toBe('request-1');
        expect(JSON.parse(stderr).error.fix).toContain(
            `--idempotency-key ${attempted.idempotency_key}`
        );
        stderr = '';
        reply = () =>
            Response.json(
                {
                    error: {
                        code: 'unauthorized',
                        message: 'Expired',
                        retryable: false,
                        requestId: 'test',
                    },
                },
                { status: 401 }
            );
        expect(await runCloud(host, command)).toBe(3);
        expect(JSON.parse(stderr).error.fix).toBe('dexto admin login --credits');
    });

    it('runs early-access and people commands as admin MCP tool calls', async () => {
        const operator: dextoAccounts.OAuthLogin = {
            kind: 'oauth',
            accessToken: 'operator-access',
            refreshToken: 'operator-refresh',
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            clientId: 'dexto-cli',
            appUrl: 'https://app.dexto.ai',
            apiBaseUrl: 'https://api.dexto.ai',
            resource: 'https://app.dexto.ai/api/internal/admin/mcp',
            tokenEndpoint: 'https://app.dexto.ai/api/oauth/token',
            scopes: ['admin:access'],
            savedAt: '2026-11-01T00:00:00.000Z',
            signedInAs: null,
            cloudProject: null,
        };
        await dextoAccounts.writeLogin(path.join(dir, 'operator'), 'default', operator);
        const granted = {
            dryRun: true,
            feature: 'project_overview_stack',
            grant: { expiresAt: null, granted: false },
            user: { email: 'test@example.com', id: 'user-1', name: 'Test' },
        };
        reply = () =>
            Response.json({
                id: 1,
                jsonrpc: '2.0',
                result: { content: [], structuredContent: granted },
            });
        const grant = [
            'admin',
            'access',
            'grant',
            'project_overview_stack',
            '--user',
            'test@example.com',
            '--idempotency-key',
            'grant-1',
            '--dry-run',
            '--json',
        ];
        expect(await runCloud(host, grant)).toBe(0);
        expect(requests[0]).toMatchObject({
            method: 'POST',
            url: 'https://app.dexto.ai/api/internal/admin/mcp',
            body: {
                method: 'tools/call',
                params: {
                    name: 'early_access_grant',
                    arguments: {
                        dryRun: true,
                        expiresAt: null,
                        feature: 'project_overview_stack',
                        idempotencyKey: 'grant-1',
                        replace: false,
                        user: 'test@example.com',
                    },
                },
            },
        });
        expect(requests[0]?.headers.get('authorization')).toBe('Bearer operator-access');
        expect(JSON.parse(stdout)).toEqual(granted);

        // A JSON write without a retry key is a usage error, before any call.
        stderr = '';
        expect(
            await runCloud(host, [
                'admin',
                'access',
                'revoke',
                'project_overview_stack',
                '--user',
                'nobody@example.com',
                '--json',
            ])
        ).toBe(2);
        expect(JSON.parse(stderr).error.message).toContain('--idempotency-key is required');
        expect(requests).toHaveLength(1);

        // A refusal from the tool is a failure carrying its message.
        stderr = '';
        reply = () =>
            Response.json({
                id: 2,
                jsonrpc: '2.0',
                result: {
                    content: [{ text: 'No person has that id or email.', type: 'text' }],
                    isError: true,
                },
            });
        expect(
            await runCloud(host, [
                'admin',
                'access',
                'revoke',
                'project_overview_stack',
                '--user',
                'nobody@example.com',
                '--idempotency-key',
                'revoke-1',
                '--json',
            ])
        ).toBe(1);
        expect(requests[1]?.body).toMatchObject({ params: { name: 'early_access_revoke' } });
        expect(JSON.parse(stderr).error.message).toBe('No person has that id or email.');

        // A feature Admin grants per organization is refused before any call.
        expect(
            await runCloud(host, ['admin', 'access', 'get', 'paid_plans', '--user', 'x', '--json'])
        ).toBe(2);
        expect(requests).toHaveLength(2);

        // Reads need admin:analytics, which this sign-in lacks: each names the fix, no call.
        for (const read of [
            ['admin', 'users', 'find', 'test', '--json'],
            ['admin', 'access', 'list', 'project_overview_stack', '--json'],
        ]) {
            stderr = '';
            expect(await runCloud(host, read)).toBe(3);
            expect(JSON.parse(stderr).error.fix).toBe('dexto admin login');
        }
        expect(requests).toHaveLength(2);

        await dextoAccounts.writeLogin(path.join(dir, 'operator'), 'default', {
            ...operator,
            scopes: ['admin:access', 'admin:analytics'],
        });
        reply = () =>
            Response.json({
                id: 3,
                jsonrpc: '2.0',
                result: {
                    content: [],
                    structuredContent: {
                        hasMore: false,
                        users: [{ email: 'test@example.com', id: 'user-1', name: 'Test' }],
                    },
                },
            });
        expect(
            await runCloud(host, ['admin', 'users', 'find', 'test', '--limit', '5', '--json'])
        ).toBe(0);
        expect(requests[2]?.body).toMatchObject({
            params: { name: 'users_list', arguments: { limit: 5, owners: 'people', q: 'test' } },
        });
        // Arguments the tool rejects are a usage error, not a failure.
        stderr = '';
        reply = () =>
            Response.json({
                id: 4,
                jsonrpc: '2.0',
                error: { code: -32602, message: 'Invalid arguments for early_access_list.' },
            });
        expect(await runCloud(host, ['admin', 'access', 'list', 'unknown', '--json'])).toBe(2);
        expect(requests[3]?.body).toMatchObject({ params: { name: 'early_access_list' } });
        // Credit commands still need their own consent.
        stderr = '';
        expect(await runCloud(host, ['admin', 'credits', 'list', '--json'])).toBe(3);
        expect(JSON.parse(stderr).error.fix).toBe('dexto admin login --credits');
    });

    it('signs in for operator credits without replacing the workspace profile', async () => {
        const workspace: dextoAccounts.OAuthLogin = {
            kind: 'oauth',
            accessToken: 'workspace-access',
            refreshToken: 'workspace-refresh',
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            clientId: 'dexto-cli',
            appUrl: 'https://app.dexto.ai',
            apiBaseUrl: 'https://api.dexto.ai',
            resource: 'https://app.dexto.ai/mcp',
            tokenEndpoint: 'https://app.dexto.ai/api/oauth/token',
            scopes: ['cloud:read'],
            savedAt: '2026-11-01T00:00:00.000Z',
            signedInAs: null,
            cloudProject: null,
        };
        await dextoAccounts.writeLogin(dir, 'default', workspace);
        const operator = {
            ...workspace,
            accessToken: 'operator-access',
            resource: 'https://app.dexto.ai/api/internal/admin/mcp',
            scopes: ['admin:access', 'admin:analytics', 'admin:credits'],
        };
        const signInWithDevice = vi.fn(async () => operator);
        const auth: SignInContext = {
            dir,
            environment: {},
            appUrl: workspace.appUrl,
            apiBaseUrl: workspace.apiBaseUrl,
            result: () => {},
            note: () => {},
            confirm: async () => false,
            canOpenBrowser: false,
            interactive: false,
            chatSyncOn: async () => false,
            screen: { look: 'plain', show: () => {}, settle: () => {}, signedInText: () => '' },
            dexto: {
                signInWithDevice,
                signInWithBrowser: async () => operator,
                endSignIn: async () => ({ status: 'ended' }),
                refreshSignIn: async (login) => login,
                listProjects: async () => [],
                acceptsApiKey: async () => false,
            },
        };
        // Dexto grants credit access only through a device code, even when a browser could open.
        const signInWithBrowser = vi.fn(async () => operator);
        const signIn = async () => ({
            ...auth,
            canOpenBrowser: true,
            interactive: true,
            dexto: { ...auth.dexto, signInWithBrowser },
        });
        host = { ...host, commands: cloudCommands(dir, signIn), signIn };
        expect(await runCloud(host, ['admin', 'login', '--credits', '--json'])).toBe(0);
        expect(signInWithBrowser).not.toHaveBeenCalled();
        expect(signInWithDevice).toHaveBeenCalledWith(
            expect.objectContaining({
                purpose: 'operator',
                scopes: ['admin:access', 'admin:analytics', 'admin:credits'],
            })
        );
        expect(await dextoAccounts.readLogin(dir, 'default')).toEqual(workspace);
        expect(await dextoAccounts.readLogin(path.join(dir, 'operator'), 'default')).toEqual(
            operator
        );
        await dextoAccounts.writeLogin(path.join(dir, 'operator'), 'default', {
            ...operator,
            expiresAt: '2000-01-01T00:00:00.000Z',
        });
        const expiredSignIn = async () => ({
            ...auth,
            dexto: {
                ...auth.dexto,
                refreshSignIn: async () => {
                    throw new dextoAccounts.SignInExpired(null);
                },
            },
        });
        host = { ...host, commands: cloudCommands(dir, expiredSignIn), signIn: expiredSignIn };
        stderr = '';
        expect(await runCloud(host, ['admin', 'credits', 'list', '--json'])).toBe(3);
        expect(JSON.parse(stderr).error.fix).toBe('dexto admin login --credits');
        const transientSignIn = async () => ({
            ...auth,
            dexto: {
                ...auth.dexto,
                refreshSignIn: async () => {
                    throw new TypeError('network unavailable');
                },
            },
        });
        host = { ...host, commands: cloudCommands(dir, transientSignIn), signIn: transientSignIn };
        stderr = '';
        expect(await runCloud(host, ['admin', 'credits', 'list', '--json'])).toBe(1);
        expect(JSON.parse(stderr).error.fix).toBeUndefined();
        host = { ...host, commands: cloudCommands(dir, signIn), signIn };
        expect(await runCloud(host, ['admin', 'logout', '--json'])).toBe(0);
        expect(await dextoAccounts.readLogin(path.join(dir, 'operator'), 'default')).toBeNull();
        expect(await dextoAccounts.readLogin(dir, 'default')).toEqual(workspace);
    });

    it('publishes an HTML file as an organization Artifact', async () => {
        const file = path.join(path.dirname(dir), 'report.html');
        await writeFile(file, '<h1>Report</h1>');
        reply = () =>
            Response.json(
                {
                    id: 'art_1',
                    object: 'artifact',
                    title: 'Report',
                    url: 'https://app.dexto.ai/a/1',
                },
                { status: 201 }
            );
        expect(
            await runCloud(host, ['artifacts', 'publish', file, '--title', 'Report', '--json'])
        ).toBe(0);
        expect(requests[0]).toMatchObject({
            method: 'POST',
            url: 'https://api.dexto.ai/v1/artifacts',
            body: { title: 'Report', html: '<h1>Report</h1>' },
        });
        expect(JSON.parse(stdout)).toMatchObject({ id: 'art_1', url: 'https://app.dexto.ai/a/1' });
    });

    it('uses a stable key for identical titles and file bytes', async () => {
        const file = path.join(path.dirname(dir), 'report.html');
        await writeFile(file, '<p>First</p>');
        reply = () =>
            Response.json(
                {
                    id: 'art_1',
                    object: 'artifact',
                    title: 'Report',
                    url: 'https://app.dexto.ai/a/1',
                },
                { status: 201 }
            );
        const args = ['artifacts', 'publish', file, '--title', 'Report', '--json'];
        expect(await runCloud(host, args)).toBe(0);
        expect(await runCloud(host, args)).toBe(0);
        const first = requests[0]?.body as { idempotency_key: string };
        const second = requests[1]?.body as { idempotency_key: string };
        expect(first.idempotency_key).toBeTruthy();
        expect(second.idempotency_key).toBe(first.idempotency_key);
        expect(await runCloud(host, [...args, '--kind', 'document'])).toBe(0);
        expect((requests[2]?.body as { idempotency_key: string }).idempotency_key).toBe(
            first.idempotency_key
        );
        expect(await runCloud(host, [...args, '--kind', 'plan'])).toBe(0);
        expect((requests[3]?.body as { idempotency_key: string }).idempotency_key).not.toBe(
            first.idempotency_key
        );
        await writeFile(file, '<p>Second</p>');
        expect(await runCloud(host, args)).toBe(0);
        expect((requests[4]?.body as { idempotency_key: string }).idempotency_key).not.toBe(
            first.idempotency_key
        );
        expect(
            await runCloud(host, ['artifacts', 'publish', file, '--title', 'Different', '--json'])
        ).toBe(0);
        expect((requests[5]?.body as { idempotency_key: string }).idempotency_key).not.toBe(
            (requests[4]?.body as { idempotency_key: string }).idempotency_key
        );
    });

    it('lists and opens Artifact links through the public API', async () => {
        const artifact = {
            id: 'art_1',
            object: 'artifact',
            title: 'Report',
            url: 'https://app.dexto.ai/a/1',
        };
        reply = (url) =>
            Response.json(
                url.includes('?')
                    ? { object: 'list', data: [artifact], has_more: false, next_after: null }
                    : artifact
            );
        expect(await runCloud(host, ['artifacts', 'list', '--limit', '5', '--json'])).toBe(0);
        expect(requests[0]?.url).toBe('https://api.dexto.ai/v1/artifacts?limit=5');
        expect(JSON.parse(stdout).data).toEqual([artifact]);
        stdout = '';
        expect(await runCloud(host, ['artifacts', 'open', 'art_1', '--json'])).toBe(0);
        expect(requests[1]?.url).toBe('https://api.dexto.ai/v1/artifacts/art_1');
        expect(JSON.parse(stdout)).toEqual(artifact);
    });

    it('validates Artifact input and previews without publishing', async () => {
        const file = path.join(path.dirname(dir), 'report.html');
        await writeFile(file, '<p>Report</p>');
        expect(await runCloud(host, ['artifacts', 'publish', file])).toBe(2);
        expect(
            await runCloud(host, [
                'artifacts',
                'publish',
                file,
                '--title',
                'Report',
                '--kind',
                'bad',
            ])
        ).toBe(2);
        expect(
            await runCloud(host, [
                'artifacts',
                'publish',
                file,
                '--title',
                'Report',
                '--kind',
                'plan',
                '--dry-run',
                '--json',
            ])
        ).toBe(0);
        expect(requests).toHaveLength(0);
        expect(JSON.parse(stdout)).toMatchObject({ dryRun: true, title: 'Report', kind: 'plan' });
    });

    it('rejects oversized Artifact HTML during dry run', async () => {
        const file = path.join(path.dirname(dir), 'large.html');
        await writeFile(file, 'x'.repeat(524289));
        expect(
            await runCloud(host, [
                'artifacts',
                'publish',
                file,
                '--title',
                'Report',
                '--dry-run',
                '--json',
            ])
        ).toBe(2);
        expect(requests).toHaveLength(0);
    });

    it('creates a secret from stdin, never from an argument, sent as a bearer by default', async () => {
        stdin = 'ghp_value\n';
        reply = () => Response.json({ id: 'sec_1', name: 'GITHUB' }, { status: 201 });

        const code = await runCloud(host, [
            'cloud',
            'secrets',
            'create',
            'GITHUB',
            '--host',
            'api.github.com',
        ]);

        expect(code).toBe(0);
        expect(requests[0]).toMatchObject({
            method: 'POST',
            url: 'https://api.dexto.ai/v1/secrets',
            body: {
                hosts: ['api.github.com'],
                name: 'GITHUB',
                placement: { type: 'bearer' },
                value: 'ghp_value',
            },
        });
    });

    it('sends a secret in a named header with --header and --prefix', async () => {
        stdin = 'v';
        reply = () => Response.json({ id: 'sec_2', name: 'X' }, { status: 201 });

        await runCloud(host, [
            'cloud',
            'secrets',
            'create',
            'X',
            '--header',
            'Authorization',
            '--prefix',
            'Token ',
        ]);

        expect(requests[0]?.body).toMatchObject({
            placement: { type: 'header', name: 'Authorization', prefix: 'Token ' },
        });
    });

    it('asks before deleting: without --yes and no one to ask, exit 4 and nothing sent', async () => {
        const code = await runCloud(host, ['cloud', 'secrets', 'delete', 'sec_1']);

        expect(code).toBe(4);
        expect(requests).toHaveLength(0);
        expect(JSON.parse(stderr).error).toMatchObject({
            code: 'needs_confirmation',
            fix: 'dexto cloud secrets delete sec_1 --yes',
        });

        reply = () => Response.json({ id: 'sec_1', object: 'secret', deleted: true });
        expect(await runCloud(host, ['cloud', 'secrets', 'delete', 'sec_1', '--yes'])).toBe(0);
        expect(requests[0]).toMatchObject({
            method: 'DELETE',
            url: 'https://api.dexto.ai/v1/secrets/sec_1',
        });
    });

    it('searches the web with the wire names', async () => {
        reply = () => Response.json({ id: 's', object: 'search', results: [], usage: {} });

        await runCloud(host, ['cloud', 'search', 'dexto', 'cli', '--num', '3']);

        expect(requests[0]?.body).toEqual({ query: 'dexto cli', num_results: 3 });
    });

    it('fails a fetch when a page failed, after printing the rest', async () => {
        reply = () =>
            Response.json({
                id: 'f',
                object: 'fetch',
                usage: {},
                results: [
                    { url: 'https://a.example', status: 'ok', title: 'A', text: 'hello' },
                    { url: 'https://b.example', status: 'error', error: { code: 'timeout' } },
                ],
            });

        const code = await runCloud(host, [
            'cloud',
            'fetch',
            'https://a.example',
            'https://b.example',
            '--max-chars',
            '500',
        ]);

        expect(code).toBe(1);
        expect(requests[0]?.body).toEqual({
            urls: ['https://a.example', 'https://b.example'],
            max_characters: 500,
        });
        expect(stdout).toContain('# A\nhttps://a.example\n\nhello');
        expect(stdout).toContain('Failed: timeout');
    });

    it('syncs Skills only for a signed-in person, pointing a developer key to dexto login', async () => {
        const code = await runCloud(host, ['skills', 'sync']);

        expect(code).toBe(3);
        expect(stderr).toContain('dexto login');
        expect(requests).toHaveLength(0);
    });

    it('needs --user or --agent to delete data', async () => {
        expect(await runCloud(host, ['cloud', 'data-deletions', 'create', '--yes'])).toBe(2);
        expect(requests).toHaveLength(0);
    });

    describe('models', () => {
        const textModel = {
            id: 'openai/gpt-5',
            name: 'GPT-5',
            object: 'model',
            capabilities: {
                input: ['text'],
                output: ['text'],
                maxInputTokens: 400000,
                reasoning: true,
                supportsToolCall: true,
            },
            pricing: { inputPerM: 1.25, outputPerM: 10, contextOver200kPerM: null },
        };
        const mediaModel = {
            id: 'fal/flux',
            title: 'Flux',
            description: 'Images',
            media_kind: 'image',
            input: {
                fields: [{ name: 'prompt', type: 'string', description: '' }],
                required: ['prompt'],
            },
            pricing: {
                currency: 'usd',
                estimate_mode: 'fixed',
                unit: 'image',
                unit_price_usd: 0.04,
            },
        };
        const run = (completed: boolean) => ({
            id: 'gen_1',
            model: 'fal/flux',
            media_kind: 'image',
            status: completed ? 'succeeded' : 'running',
            completed,
            error: null,
            created_at: '2026-11-01T00:00:00.000Z',
            resources: completed
                ? [
                      {
                          id: 'r1',
                          file_path: null,
                          filename: 'flux.png',
                          url: 'https://cdn.example/flux.png',
                      },
                  ]
                : [],
        });
        let polls: number;

        beforeEach(() => {
            polls = 0;
            reply = (url) => {
                if (url.endsWith('/v1/models'))
                    return Response.json({ object: 'list', data: [textModel] });
                if (url.endsWith('/v1/media/models'))
                    return Response.json({ object: 'list', data: [mediaModel] });
                if (url.endsWith('/v1/media/estimates'))
                    return Response.json({
                        id: 'est_1',
                        amount_usd: 0.04,
                        confidence: 'exact',
                        explanation: '1 image',
                    });
                if (url.endsWith('/v1/media/generations'))
                    return Response.json(run(false), { status: 201 });
                if (url.endsWith('/v1/media/generations/gen_1'))
                    return Response.json(run(++polls > 1));
                if (url.endsWith('/v1/chat/completions'))
                    return Response.json({
                        id: 'c',
                        object: 'chat.completion',
                        choices: [
                            {
                                index: 0,
                                finish_reason: 'stop',
                                message: { role: 'assistant', content: 'Hi there' },
                            },
                        ],
                    });
                return Response.json({}, { status: 404 });
            };
        });

        it('lists text and media models together, and filters by kind', async () => {
            await runCloud(host, ['cloud', 'models', 'list']);
            expect(JSON.parse(stdout).data.map((model: { id: string }) => model.id)).toEqual([
                'openai/gpt-5',
                'fal/flux',
            ]);

            stdout = '';
            await runCloud(host, ['cloud', 'models', 'list', '--type', 'image']);
            expect(JSON.parse(stdout).data.map((model: { id: string }) => model.id)).toEqual([
                'fal/flux',
            ]);
        });

        it('runs a text model with a system prompt and prints its reply', async () => {
            const code = await runCloud(host, [
                'cloud',
                'models',
                'run',
                'openai/gpt-5',
                'say',
                'hi',
                '--system',
                'Be brief',
            ]);

            expect(code).toBe(0);
            expect(requests.at(-1)?.body).toEqual({
                model: 'openai/gpt-5',
                messages: [
                    { role: 'system', content: 'Be brief' },
                    { role: 'user', content: 'say hi' },
                ],
            });
            expect(stdout).toBe('Hi there\n');
        });

        it('prices a media run and asks first: without --yes, exit 4 and nothing generated', async () => {
            const code = await runCloud(host, ['cloud', 'models', 'run', 'fal/flux', 'a cat']);

            expect(code).toBe(4);
            expect(requests.some((request) => request.url.endsWith('/v1/media/generations'))).toBe(
                false
            );
            expect(stderr).toContain('Estimated $0.04 (exact): 1 image');
        });

        it('offers a download command for a saved media file', async () => {
            reply = (url) => {
                if (url.endsWith('/v1/models'))
                    return Response.json({ object: 'list', data: [textModel] });
                if (url.endsWith('/v1/media/models'))
                    return Response.json({ object: 'list', data: [mediaModel] });
                if (url.endsWith('/v1/media/estimates'))
                    return Response.json({
                        id: 'est_1',
                        amount_usd: 0.04,
                        confidence: 'exact',
                        explanation: '1 image',
                    });
                if (url.endsWith('/v1/media/generations'))
                    return Response.json({
                        ...run(true),
                        resources: [
                            {
                                id: 'r1',
                                file_id: 'file_1',
                                file_path: 'media/flux.png',
                                filename: 'flux.png',
                                url: null,
                            },
                        ],
                    });
                return Response.json({}, { status: 404 });
            };
            expect(
                await runCloud(host, [
                    'cloud',
                    'models',
                    'run',
                    'fal/flux',
                    'cat',
                    '--save-to',
                    'media/',
                    '--yes',
                    '--json',
                ])
            ).toBe(0);
            expect(JSON.parse(stdout).next_step).toContain('dexto cloud files download file_1');
        });

        it('accepts a leading dot segment in a Cloud files destination', async () => {
            expect(
                await runCloud(host, [
                    'cloud',
                    'models',
                    'run',
                    'fal/flux',
                    'cat',
                    '--save-to',
                    './media/',
                    '--yes',
                    '--json',
                ])
            ).toBe(0);
            expect(
                requests.find((request) => request.url.endsWith('/v1/media/generations'))?.body
            ).toMatchObject({ save_to: 'media/' });
        });

        it('starts a media run once agreed, idempotently, and waits for it', async () => {
            const code = await runCloud(host, [
                'cloud',
                'models',
                'run',
                'fal/flux',
                'a cat',
                '--yes',
                '--table',
            ]);

            expect(code).toBe(0);
            const start = requests.find((request) => request.url.endsWith('/v1/media/generations'));
            expect(start?.body).toEqual({ estimate_id: 'est_1' });
            expect(start?.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/u);
            expect(stdout).toBe('Run gen_1 succeeded.\nflux.png  https://cdn.example/flux.png\n');
        });
    });

    describe('sandboxes and files', () => {
        it('runs a command, passing its output and exit code through', async () => {
            reply = () =>
                Response.json({
                    exit_code: 3,
                    stdout: 'out\n',
                    stderr: 'err\n',
                    stdout_truncated: false,
                    stderr_truncated: false,
                });

            const code = await runCloud(host, [
                'cloud',
                'sandboxes',
                'exec',
                'sbx_1',
                '--',
                'ls',
                '-la',
            ]);

            expect(code).toBe(3);
            expect(requests[0]).toMatchObject({
                url: 'https://api.dexto.ai/v1/sandboxes/sbx_1/processes',
                body: { command: 'ls -la' },
            });
            expect(stdout).toBe('out\n');
            expect(stderr).toBe('err\n');
        });

        it('creates a sandbox idempotently', async () => {
            reply = () =>
                Response.json({ id: 'sbx_1', name: 'dev', status: 'not_started' }, { status: 201 });

            await runCloud(host, ['cloud', 'sandboxes', 'create', 'dev']);

            expect(requests[0]?.body).toEqual({ name: 'dev', size: 'large' });
            expect(requests[0]?.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/u);
        });

        it('uploads a small file in one request with its hash, type and length', async () => {
            const local = path.join(path.dirname(dir), 'notes.md');
            await writeFile(local, '# hi\n');
            reply = () => Response.json({ id: 'f1', path: 'docs/notes.md', size_bytes: 5 });

            const code = await runCloud(host, [
                'cloud',
                'files',
                'upload',
                local,
                'docs/notes.md',
                '--overwrite',
            ]);

            expect(code).toBe(0);
            expect(requests[0]?.url).toBe(
                'https://api.dexto.ai/v1/files?path=docs%2Fnotes.md&overwrite=true'
            );
            expect(requests[0]?.body).toBe('# hi\n');
            expect(requests[0]?.headers.get('content-type')).toBe('text/markdown');
            expect(requests[0]?.headers.get('content-length')).toBe('5');
            expect(requests[0]?.headers.get('x-content-sha256')).toBe(
                createHash('sha256').update('# hi\n').digest('hex')
            );
        });

        it('finds a file by path and downloads it to stdout', async () => {
            reply = (url) => {
                if (url.includes('/v1/files?'))
                    return Response.json({
                        object: 'list',
                        has_more: false,
                        next_after: null,
                        data: [{ id: 'f1', path: 'docs/notes.md' }],
                    });
                if (url.endsWith('/v1/files/f1'))
                    return Response.json({ id: 'f1', path: 'docs/notes.md' });
                if (url.endsWith('/v1/files/f1/content'))
                    return new Response('# hi\n', {
                        headers: { 'content-type': 'application/octet-stream' },
                    });
                return Response.json({}, { status: 404 });
            };

            const code = await runCloud(host, ['cloud', 'files', 'download', 'docs/notes.md', '-']);

            expect(code).toBe(0);
            expect(requests[0]?.url).toBe(
                'https://api.dexto.ai/v1/files?limit=1000&prefix=docs%2Fnotes.md'
            );
            expect(Buffer.concat(bytes).toString('utf8')).toBe('# hi\n');
        });
    });

    describe('agents and automations', () => {
        function sse(events: readonly object[]): Response {
            return new Response(
                events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
                {
                    headers: { 'content-type': 'text/event-stream' },
                }
            );
        }

        it('chats: starts a session, sends the message and streams the reply', async () => {
            reply = (url) => {
                if (url.endsWith('/v1/agents/agt_1/sessions'))
                    return Response.json({ id: 'ses_1' }, { status: 201 });
                if (url.endsWith('/sessions/ses_1/events'))
                    return sse([
                        { type: 'run.started', run_id: 'run_1', trigger: null },
                        { type: 'message.delta', run_id: 'run_1', text: 'Hel' },
                        { type: 'message.delta', run_id: 'run_1', text: 'lo' },
                        {
                            type: 'message.completed',
                            run_id: 'run_1',
                            message_id: 'm1',
                            text: 'Hello',
                        },
                        {
                            type: 'run.completed',
                            run_id: 'run_1',
                            stop_reason: 'completed',
                            usage: { credits: 0.01, input_tokens: 10, output_tokens: 2 },
                        },
                    ]);
                if (url.endsWith('/sessions/ses_1/messages'))
                    return Response.json({ id: 'run_1', status: 'queued' }, { status: 201 });
                return Response.json({}, { status: 404 });
            };

            const code = await runCloud(host, ['cloud', 'agents', 'chat', 'agt_1', 'hi', 'there']);

            expect(code).toBe(0);
            expect(stdout).toBe('Hello\n');
            expect(requests.find((request) => request.url.endsWith('/messages'))?.body).toEqual({
                content: 'hi there',
            });
            expect(requests[0]?.body).toEqual({ user: 'cli' });
            expect(stderr).toContain('Session ses_1');
        });

        it('stops at an approval no one here can decide: exit 6, waiting on a person, and how to decide it', async () => {
            reply = (url) => {
                if (url.endsWith('/sessions/ses_1/events'))
                    return sse([
                        {
                            type: 'approval.requested',
                            run_id: 'run_1',
                            approval_id: 'apr_1',
                            tool_name: 'send_email',
                            input: { to: 'a@b.c' },
                            tool_call_id: 't1',
                        },
                    ]);
                if (url.endsWith('/sessions/ses_1/messages'))
                    return Response.json({ id: 'run_1' }, { status: 201 });
                return Response.json({}, { status: 404 });
            };

            const code = await runCloud(host, [
                'cloud',
                'agents',
                'chat',
                'agt_1',
                'send it',
                '--session',
                'ses_1',
            ]);

            expect(code).toBe(6);
            expect(stderr).toContain('dexto cloud agents approve agt_1 ses_1 apr_1');
            expect(requests.some((request) => request.url.includes('/approvals/'))).toBe(false);
        });

        it('creates a recurring automation from flags', async () => {
            reply = () =>
                Response.json(
                    {
                        id: 'aut_1',
                        name: 'Daily',
                        trigger: { type: 'schedule', next_run_at: '2026-11-02T09:00:00Z' },
                    },
                    { status: 201 }
                );

            await runCloud(host, [
                'cloud',
                'automations',
                'create',
                '--name',
                'Daily',
                '--agent',
                'agt_1',
                '--message',
                'Summarize',
                '--cron',
                '0 9 * * *',
                '--timezone',
                'Europe/London',
            ]);

            expect(requests[0]?.body).toEqual({
                name: 'Daily',
                target: { agent_id: 'agt_1', message: 'Summarize', type: 'agent' },
                trigger: {
                    type: 'schedule',
                    schedule: { cron: '0 9 * * *', timezone: 'Europe/London', type: 'recurring' },
                },
            });
        });

        it('needs exactly one trigger', async () => {
            const code = await runCloud(host, [
                'cloud',
                'automations',
                'create',
                '--name',
                'X',
                '--agent',
                'a',
                '--message',
                'm',
                '--cron',
                '* * * * *',
                '--webhook',
            ]);

            expect(code).toBe(2);
            expect(requests).toHaveLength(0);
        });
    });

    describe('sites and functions', () => {
        let packed: object;
        let ran: { command: string; args: readonly string[]; cwd: string }[];

        beforeEach(() => {
            packed = { assets: [{ path: 'index.html' }] };
            ran = [];
            host = {
                ...host,
                runtime: {
                    ...host.runtime,
                    runProcess: async (command, args, options) => {
                        ran.push({ command, args, cwd: options.cwd });
                        const out = args[args.indexOf('--out') + 1] ?? '';
                        await writeFile(out, JSON.stringify(packed));
                        return { exitCode: 0, output: '' };
                    },
                },
            };
        });

        it('pulls the live Site files by slug into the requested directory', async () => {
            const dest = path.join(path.dirname(dir), 'download');
            reply = (url) =>
                url.endsWith('/v1/sites')
                    ? Response.json({
                          data: [
                              {
                                  id: 'site_1',
                                  slug: 'hello',
                                  url: 'https://hello.dexto.site',
                                  visibility: 'public',
                              },
                          ],
                      })
                    : Response.json({
                          site_id: 'site_1',
                          deployment_id: 'dep_1',
                          entrypoint: 'index.html',
                          files: [
                              {
                                  path: 'nested/index.html',
                                  size_bytes: 5,
                                  content_type: 'text/html',
                                  content_base64: 'aGVsbG8=',
                              },
                          ],
                      });

            const code = await runCloud(host, ['cloud', 'sites', 'pull', 'hello', dest, '--json']);

            expect(code).toBe(0);
            expect(requests.map((request) => request.url)).toEqual([
                'https://api.dexto.ai/v1/sites',
                'https://api.dexto.ai/v1/sites/site_1/files',
            ]);
            expect(await readFile(path.join(dest, 'nested/index.html'), 'utf8')).toBe('hello');
            expect(JSON.parse(stdout)).toEqual({
                id: 'site_1',
                slug: 'hello',
                deployment_id: 'dep_1',
                dir: dest,
                dry_run: false,
                files: [{ path: 'nested/index.html', size_bytes: 5, replaces: false }],
            });
        });

        it('refuses a path outside the destination before writing any files', async () => {
            const dest = path.join(path.dirname(dir), 'download');
            reply = (url) =>
                url.endsWith('/v1/sites')
                    ? Response.json({
                          data: [
                              {
                                  id: 'site_1',
                                  slug: 'hello',
                                  url: 'https://hello.dexto.site',
                                  visibility: 'public',
                              },
                          ],
                      })
                    : Response.json({
                          deployment_id: 'dep_1',
                          files: [
                              { path: 'good.txt', size_bytes: 5, content_base64: 'aGVsbG8=' },
                              { path: '../outside.txt', size_bytes: 5, content_base64: 'aGVsbG8=' },
                          ],
                      });

            expect(
                await runCloud(host, ['cloud', 'sites', 'pull', 'site_1', dest, '--json'])
            ).not.toBe(0);
            await expect(readFile(path.join(dest, 'good.txt'))).rejects.toMatchObject({
                code: 'ENOENT',
            });
            await expect(
                readFile(path.join(path.dirname(dest), 'outside.txt'))
            ).rejects.toMatchObject({ code: 'ENOENT' });
        });

        it('refuses a link inside the destination before writing any files', async () => {
            const dest = path.join(path.dirname(dir), 'download');
            const outside = path.join(path.dirname(dir), 'outside');
            await mkdir(dest);
            await mkdir(outside);
            await symlink(outside, path.join(dest, 'link'), 'dir');
            reply = (url) =>
                url.endsWith('/v1/sites')
                    ? Response.json({
                          data: [
                              {
                                  id: 'site_1',
                                  slug: 'hello',
                                  url: 'https://hello.dexto.site',
                                  visibility: 'public',
                              },
                          ],
                      })
                    : Response.json({
                          deployment_id: 'dep_1',
                          files: [
                              { path: 'good.txt', size_bytes: 5, content_base64: 'aGVsbG8=' },
                              {
                                  path: 'link/outside.txt',
                                  size_bytes: 5,
                                  content_base64: 'aGVsbG8=',
                              },
                          ],
                      });

            expect(
                await runCloud(host, ['cloud', 'sites', 'pull', 'site_1', dest, '--json'])
            ).not.toBe(0);
            await expect(readFile(path.join(dest, 'good.txt'))).rejects.toMatchObject({
                code: 'ENOENT',
            });
            await expect(readFile(path.join(outside, 'outside.txt'))).rejects.toMatchObject({
                code: 'ENOENT',
            });
        });

        it('previews replacements without writing files', async () => {
            const dest = path.join(path.dirname(dir), 'download');
            await mkdir(dest);
            await writeFile(path.join(dest, 'index.html'), 'original');
            reply = (url) =>
                url.endsWith('/v1/sites')
                    ? Response.json({
                          data: [
                              {
                                  id: 'site_1',
                                  slug: 'hello',
                                  url: 'https://hello.dexto.site',
                                  visibility: 'public',
                              },
                          ],
                      })
                    : Response.json({
                          deployment_id: 'dep_1',
                          files: [
                              { path: 'index.html', size_bytes: 5, content_base64: 'aGVsbG8=' },
                              { path: 'new/file.txt', size_bytes: 5, content_base64: 'aGVsbG8=' },
                          ],
                      });

            expect(
                await runCloud(host, [
                    'cloud',
                    'sites',
                    'pull',
                    'site_1',
                    dest,
                    '--dry-run',
                    '--json',
                ])
            ).toBe(0);
            expect(JSON.parse(stdout)).toMatchObject({
                dry_run: true,
                files: [
                    { path: 'index.html', size_bytes: 5, replaces: true },
                    { path: 'new/file.txt', size_bytes: 5, replaces: false },
                ],
            });
            expect(await readFile(path.join(dest, 'index.html'), 'utf8')).toBe('original');
            await expect(readFile(path.join(dest, 'new/file.txt'))).rejects.toMatchObject({
                code: 'ENOENT',
            });
            stdout = '';
            expect(
                await runCloud(host, [
                    'cloud',
                    'sites',
                    'pull',
                    'site_1',
                    dest,
                    '--dry-run',
                    '--table',
                ])
            ).toBe(0);
            expect(stdout).toContain('index.html (replaces existing file)');
            expect(stdout).toContain('new/file.txt (new file)');
        });

        it('reports API failures and does not write files when no release is live', async () => {
            const dest = path.join(path.dirname(dir), 'download');
            reply = (url) =>
                url.endsWith('/v1/sites')
                    ? Response.json({
                          data: [
                              {
                                  id: 'site_1',
                                  slug: 'hello',
                                  url: 'https://hello.dexto.site',
                                  visibility: 'public',
                              },
                          ],
                      })
                    : Response.json(
                          { error: { code: 'no_live_release', message: 'No live release' } },
                          { status: 409 }
                      );

            expect(
                await runCloud(host, ['cloud', 'sites', 'pull', 'hello', dest, '--json'])
            ).not.toBe(0);
            expect(JSON.parse(stderr).error).toMatchObject({ message: 'No live release' });
            await expect(readFile(path.join(dest, 'index.html'))).rejects.toMatchObject({
                code: 'ENOENT',
            });
        });

        it('rejects conflicting file and directory paths before writing', async () => {
            const dest = path.join(path.dirname(dir), 'download');
            reply = (url) =>
                url.endsWith('/v1/sites')
                    ? Response.json({
                          data: [
                              {
                                  id: 'site_1',
                                  slug: 'hello',
                                  url: 'https://hello.dexto.site',
                                  visibility: 'public',
                              },
                          ],
                      })
                    : Response.json({
                          deployment_id: 'dep_1',
                          files: [
                              { path: 'page', size_bytes: 5, content_base64: 'aGVsbG8=' },
                              { path: 'page-other', size_bytes: 5, content_base64: 'aGVsbG8=' },
                              {
                                  path: 'page/index.html',
                                  size_bytes: 5,
                                  content_base64: 'aGVsbG8=',
                              },
                          ],
                      });

            expect(
                await runCloud(host, ['cloud', 'sites', 'pull', 'hello', dest, '--json'])
            ).not.toBe(0);
            await expect(readFile(path.join(dest, 'page'))).rejects.toMatchObject({
                code: 'ENOENT',
            });
        });

        it("deploys a Site packed with the project's own packer, live by default", async () => {
            const project = path.join(path.dirname(dir), 'site');
            await mkdir(path.join(project, '.dexto'), { recursive: true });
            await writeFile(path.join(project, '.dexto', 'pack.mjs'), '');
            reply = () =>
                Response.json({
                    deployment: { id: 'dep_1' },
                    promoted: true,
                    site: { id: 'site_1', slug: 'hello' },
                    url: 'https://hello.dexto.site',
                });

            const code = await runCloud(host, ['cloud', 'sites', 'deploy', project, '--table']);

            expect(code).toBe(0);
            expect(ran[0]).toMatchObject({ command: 'node', cwd: project });
            expect(ran[0]?.args.slice(0, 2)).toEqual([path.join('.dexto', 'pack.mjs'), '.']);
            expect(requests[0]).toMatchObject({
                method: 'POST',
                url: 'https://api.dexto.ai/v1/sites/deployments?promote=true',
                body: packed,
            });
            expect(stdout).toBe('Deployed hello to https://hello.dexto.site (deployment dep_1).\n');
        });

        it('refuses to deploy a Function as a Site', async () => {
            const project = path.join(path.dirname(dir), 'fn');
            await mkdir(project, { recursive: true });
            await writeFile(
                path.join(project, 'package.json'),
                JSON.stringify({ scripts: { pack: 'node pack.mjs' } })
            );
            packed = { entry: 'index.js' };

            expect(await runCloud(host, ['cloud', 'sites', 'deploy', project])).toBe(2);
            expect(ran[0]?.command).toBe('pnpm');
            expect(requests).toHaveLength(0);
        });

        it('packs a plain static folder itself when the project has no packer', async () => {
            const project = path.join(path.dirname(dir), 'plain');
            await mkdir(path.join(project, 'dist', 'css'), { recursive: true });
            await writeFile(
                path.join(project, 'dexto.json'),
                JSON.stringify({ assets: 'dist', slug: 'plain-page', title: 'Plain page' })
            );
            await writeFile(path.join(project, 'dist', 'index.html'), '<link href="css/a.css">');
            await writeFile(path.join(project, 'dist', 'css', 'a.css'), 'body{}');
            reply = () =>
                Response.json({
                    deployment: { id: 'dep_1' },
                    promoted: true,
                    site: { id: 'site_1', slug: 'plain-page' },
                    url: 'https://plain-page.dexto.site',
                });

            const code = await runCloud(host, ['cloud', 'sites', 'deploy', project, '--table']);

            expect(code).toBe(0);
            expect(ran).toHaveLength(0);
            expect(requests[0]?.body).toEqual({
                assets: [
                    { contentBase64: Buffer.from('body{}').toString('base64'), path: 'css/a.css' },
                    {
                        contentBase64: Buffer.from('<link href="css/a.css">').toString('base64'),
                        path: 'index.html',
                    },
                ],
                entrypoint: 'index.html',
                runtime: { kind: 'static' },
                schemaVersion: 1,
                slug: 'plain-page',
                spaFallback: true,
                title: 'Plain page',
                visibility: 'unlisted',
            });
        });

        it('names the packer a project needs beyond static pages', async () => {
            const project = path.join(path.dirname(dir), 'with-function');
            await mkdir(path.join(project, 'dist'), { recursive: true });
            await writeFile(
                path.join(project, 'dexto.json'),
                JSON.stringify({
                    assets: 'dist',
                    function: { main: 'api.ts' },
                    slug: 'with-function',
                    title: 'With function',
                })
            );
            await writeFile(path.join(project, 'dist', 'index.html'), '<p>hi</p>');

            expect(await runCloud(host, ['cloud', 'sites', 'deploy', project])).toBe(2);
            expect(stderr).toContain('.dexto/pack.mjs');
            expect(ran).toHaveLength(0);
            expect(requests).toHaveLength(0);
        });

        it('refuses root-absolute asset URLs, which break previews', async () => {
            const project = path.join(path.dirname(dir), 'absolute');
            await mkdir(path.join(project, 'dist'), { recursive: true });
            await writeFile(
                path.join(project, 'dexto.json'),
                JSON.stringify({ assets: 'dist', slug: 'absolute', title: 'Absolute' })
            );
            await writeFile(
                path.join(project, 'dist', 'index.html'),
                '<script src="/app.js"></script>'
            );

            expect(await runCloud(host, ['cloud', 'sites', 'deploy', project])).toBe(2);
            expect(stderr).toContain('relative asset URLs');
            expect(requests).toHaveLength(0);
        });

        it("names the permissions a person's sign-in lacks before packing anything", async () => {
            host = {
                ...host,
                runtime: { ...host.runtime, environment: {} },
                resolveConnection: (overrides) =>
                    resolveConnection({
                        dir,
                        environment: {},
                        overrides,
                        refresh: async (login: dextoAccounts.OAuthLogin) => login,
                    }),
            };
            await dextoAccounts.writeLogin(dir, 'default', {
                kind: 'oauth',
                accessToken: 'a',
                refreshToken: 'r',
                expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
                clientId: 'dexto-cli',
                appUrl: 'https://app.dexto.ai',
                apiBaseUrl: 'https://api.dexto.ai',
                resource: 'https://app.dexto.ai/mcp',
                tokenEndpoint: 'https://app.dexto.ai/api/oauth/token',
                scopes: ['cloud:read'],
                savedAt: '2026-11-01T00:00:00.000Z',
                signedInAs: null,
                cloudProject: { id: 'prj_main', name: 'Main' },
            });

            const code = await runCloud(host, ['cloud', 'sites', 'deploy']);

            expect(code).toBe(3);
            expect(JSON.parse(stderr).error.fix).toBe(
                'dexto login --device --scope sites:write --scope cloud:write'
            );
            expect(ran).toHaveLength(0);
        });
    });
});

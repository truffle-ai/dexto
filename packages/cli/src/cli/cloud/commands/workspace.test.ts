import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dextoAccounts } from '@dexto/agent-management';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveConnection } from '../connection.js';
import { cloudCommands, CLOUD_GROUPS } from '../host.js';
import { runCloud, type CloudHost } from '../run.js';
import type { CloudRuntime } from '../runtime.js';
import { jsonKeys } from '../output.js';

const MCP = 'https://app.dexto.ai/mcp';

const TOOLS = [
    {
        name: 'dexto_search',
        title: 'Search your workspace',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
        _meta: { 'dexto/app': 'search', 'dexto/level': 'read' },
    },
    {
        name: 'dexto_site_publish',
        title: 'Publish a link',
        inputSchema: {
            type: 'object',
            properties: { name: { type: 'string' }, confirm: { type: 'boolean' } },
        },
        _meta: { 'dexto/app': 'sites', 'dexto/level': 'act' },
    },
    {
        name: 'dexto_chat_get',
        title: 'Get a chat',
        inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } } },
        _meta: { 'dexto/app': 'chat', 'dexto/level': 'read' },
    },
    {
        name: 'dexto_chat_list',
        title: 'List chats',
        inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } },
        _meta: { 'dexto/app': 'chat', 'dexto/level': 'read' },
    },
    {
        name: 'dexto_email_send',
        title: 'Send an email',
        inputSchema: {
            type: 'object',
            properties: { to: { type: 'string' }, confirm: { type: 'boolean' } },
        },
        _meta: { 'dexto/app': 'email', 'dexto/level': 'act' },
    },
];

const unusedSignIn = async (): Promise<never> => {
    throw new Error('These tests sign in with a key or a saved login.');
};

describe('dexto workspace', () => {
    let dir: string;
    let stdout: string;
    let stderr: string;
    let calls: { method: string; params: { name?: string; arguments?: unknown } }[];
    let authorization: (string | null)[];
    let environment: Record<string, string>;
    let uploads: { url: string; method: string; bytes: Uint8Array }[];
    let host: CloudHost;
    let publishResponse: unknown;
    let publishProject: string | null;
    let publishStatus: number;
    let previewStatus: number;
    let previewResponse: unknown;
    let chatResponse: unknown;
    let computersResponse: unknown;
    let profilesResponse: unknown;
    let agentsResponse: { agents: unknown[] };
    let followResponses: unknown[];
    let creditResponses: unknown[];
    let chatInspection: unknown;
    let appScopes: Record<string, Record<string, string[]>>;

    beforeEach(async () => {
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-ws-')), 'accounts');
        stdout = '';
        stderr = '';
        calls = [];
        authorization = [];
        environment = {};
        uploads = [];
        publishResponse = undefined;
        previewResponse = undefined;
        previewStatus = 200;
        chatResponse = {
            session: {
                id: 'chat-1',
                title: 'A task',
                url: 'https://app.dexto.ai/chat/chat-1',
                status: 'running',
            },
        };
        computersResponse = {
            computers: [
                {
                    id: 'computer-1',
                    name: 'Desk',
                    platform: 'macos',
                    presence: 'online',
                    compatible: true,
                    feature: { enabled: true, variant: 'standard' },
                },
            ],
        };
        followResponses = [];
        creditResponses = [];
        chatInspection = {};
        appScopes = {};
        profilesResponse = { profiles: [{ id: 'profile-1', name: 'Work', available: true }] };
        agentsResponse = {
            agents: [
                {
                    id: 'agent-1',
                    name: 'Researcher',
                    description: 'Finds sources',
                    isSystem: false,
                    createdAt: '2026-11-01T00:00:00.000Z',
                    updatedAt: '2026-11-02T00:00:00.000Z',
                },
            ],
        };
        publishStatus = 200;
        publishProject = null;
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
            scopes: ['cloud:read', 'cloud:write', 'email:send', 'sessions:read', 'sites:write'],
            savedAt: '2026-11-01T00:00:00.000Z',
            signedInAs: null,
            cloudProject: { id: 'project-1', name: 'Main' },
        });
        const runtime: CloudRuntime = {
            color: false,
            environment,
            homeDirectory: os.tmpdir(),
            fetch: async (input, init) => {
                const request = new globalThis.Request(input, init);
                if (request.url.endsWith('/.well-known/oauth-protected-resource/mcp'))
                    return Response.json({ resource: MCP, dexto_app_scopes: appScopes });
                if (request.url.startsWith('https://upload.example/')) {
                    uploads.push({
                        url: request.url,
                        method: request.method,
                        bytes: new Uint8Array(await request.arrayBuffer()),
                    });
                    return new Response(null, { status: 200 });
                }
                if (request.url === 'https://api.dexto.ai/v1/sites/publish/preview') {
                    const body: unknown = await request.json();
                    calls.push({
                        method: 'POST',
                        params: { name: 'POST /v1/sites/publish/preview', arguments: body },
                    });
                    const visibility =
                        typeof body === 'object' && body !== null && 'visibility' in body
                            ? body.visibility
                            : 'unlisted';
                    return Response.json(
                        previewResponse ?? {
                            action: 'create',
                            siteId: null,
                            slug: 'server-slug',
                            title: 'Server title',
                            url: 'https://server-chosen.dexto.dev',
                            visibility,
                        },
                        { status: previewStatus }
                    );
                }
                if (request.url === 'https://api.dexto.ai/v1/sites/publish') {
                    const body: unknown = await request.json();
                    publishProject = request.headers.get('dexto-cloud-project');
                    calls.push({
                        method: 'POST',
                        params: { name: 'POST /v1/sites/publish', arguments: body },
                    });
                    const visibility =
                        typeof body === 'object' && body !== null && 'visibility' in body
                            ? body.visibility
                            : 'unlisted';
                    return Response.json(
                        publishResponse ?? {
                            created: true,
                            files: 2,
                            homepage: 'index.html',
                            site: { id: 'site-1', slug: 'hello', title: 'Hello' },
                            url: 'https://hello.dexto.page',
                            visibility,
                        },
                        { status: publishStatus }
                    );
                }
                if (request.url !== MCP) return Response.json({}, { status: 404 });
                authorization.push(request.headers.get('authorization'));
                const message = JSON.parse(await request.text());
                calls.push({ method: message.method, params: message.params });
                const tool = message.params?.name;
                const structured =
                    tool === 'dexto_credits_topup' ||
                    tool === 'dexto_credits_topup_status' ||
                    tool === 'dexto_credits_balance'
                        ? creditResponses.shift()
                        : tool === 'dexto_upload_prepare'
                          ? {
                                url: 'https://upload.example/u1',
                                method: 'PUT',
                                headers: {},
                                path: 'uploads/u1.zip',
                            }
                          : tool === 'dexto_chat_follow' || tool === 'dexto_chat_wait'
                            ? followResponses.shift()
                            : tool === 'dexto_chat_get' || tool === 'dexto_chat_list'
                              ? chatInspection
                              : tool === 'dexto_chat_start'
                                ? chatResponse
                                : tool === 'dexto_chat_computers_list'
                                  ? computersResponse
                                  : tool === 'dexto_chat_browser_profiles_list'
                                    ? profilesResponse
                                    : tool === 'dexto_agents_list'
                                      ? agentsResponse
                                      : { status: 'sent' };
                const result =
                    message.method === 'tools/list'
                        ? { tools: TOOLS }
                        : {
                              content: [{ type: 'text', text: 'ok' }],
                              structuredContent: structured,
                          };
                return Response.json({ jsonrpc: '2.0', id: message.id, result });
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
                    environment,
                    overrides,
                    refresh: async (login: dextoAccounts.OAuthLogin) => login,
                }),
            signInForScopes: async () => false,
        };
    });

    it('reports missing permissions for a hidden workspace tool', async () => {
        appScopes = { projects: { dexto_project_create: ['projects:write'] } };
        expect(
            await runCloud(host, ['workspace', 'describe', 'dexto_project_create', '--json'])
        ).toBe(3);
        expect(stderr).toContain('needs_permission');
        expect(stderr).toContain('projects:write');
    });

    it('asks for each missing permission of a hidden tool as its own scope', async () => {
        appScopes = { projects: { dexto_project_chat_move: ['projects:write', 'sessions:write'] } };
        expect(
            await runCloud(host, ['workspace', 'describe', 'dexto_project_chat_move', '--json'])
        ).toBe(3);
        const error = JSON.parse(stderr).error;
        expect(error.fix).toContain('--scope projects:write --scope sessions:write');
        expect(error.fix).not.toContain('projects:write,sessions:write');
    });

    it('grants each missing permission of a hidden tool when the person agrees', async () => {
        appScopes = { projects: { dexto_project_chat_move: ['projects:write', 'sessions:write'] } };
        const grant = vi.fn(async () => false);
        host = {
            ...host,
            runtime: { ...host.runtime, prompt: vi.fn(async () => 'yes'), stdoutIsTerminal: true },
            signInForScopes: grant,
        };
        expect(await runCloud(host, ['workspace', 'describe', 'dexto_project_chat_move'])).toBe(3);
        expect(grant).toHaveBeenCalledWith(
            expect.anything(),
            ['projects:write', 'sessions:write'],
            expect.any(Function)
        );
    });

    it('shows a concise workspace app help list and leaves schemas to operation help', async () => {
        expect(await runCloud(host, ['workspace', 'chat', '--help', '--json'])).toBe(0);
        const result = JSON.parse(stdout);
        expect(result.data.map((operation: { name: string }) => operation.name)).toContain('list');
        expect(stdout).not.toContain('inputSchema');
    });

    const page = (outcome = 'done', cursor = 'chat-1:1') => ({
        outcome,
        running: outcome === 'running',
        cursor,
        hasMore: false,
        session: { id: 'chat-1' },
        events: [{ id: cursor }],
        answer: 'Finished answer',
        artifacts: [{ name: 'report.txt' }],
        usage: { totalChargeUsd: 0.01 },
    });

    it('starts one credit checkout and waits for the paid balance as NDJSON', async () => {
        const open = {
            topupId: 'topup-1',
            checkoutUrl: 'https://pay.example/1',
            expiresAt: '2030-01-01T00:00:00Z',
            status: 'open',
        };
        creditResponses = [open, { ...open, status: 'paid', balanceUsd: 25.42 }];
        expect(await runCloud(host, ['credits', 'topup', '25', '--yes', '--json'])).toBe(0);
        const lines = stdout
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line));
        expect(lines).toMatchObject([
            { status: 'open', checkoutUrl: 'https://pay.example/1' },
            { status: 'paid', balanceUsd: 25.42 },
        ]);
        expect(calls.filter((call) => call.params.name === 'dexto_credits_topup')).toHaveLength(1);
        expect(
            calls.find((call) => call.params.name === 'dexto_credits_topup')?.params.arguments
        ).toEqual({ creditsUsd: 25, surface: 'cli', confirm: true });
    });
    it('requires consent before starting and supports no-wait and balance', async () => {
        expect(await runCloud(host, ['credits', 'topup', '25', '--json'])).toBe(4);
        expect(calls).toHaveLength(0);
        creditResponses = [
            {
                topupId: 'topup-1',
                checkoutUrl: 'https://pay.example/1',
                expiresAt: '2030-01-01T00:00:00Z',
                status: 'open',
            },
        ];
        expect(
            await runCloud(host, ['credits', 'topup', '25', '--yes', '--no-wait', '--json'])
        ).toBe(0);
        expect(
            calls.filter((call) => call.params.name === 'dexto_credits_topup_status')
        ).toHaveLength(0);
        stdout = '';
        creditResponses = [{ creditsUsd: 12.5 }];
        expect(await runCloud(host, ['credits', 'balance', '--json'])).toBe(0);
        expect(JSON.parse(stdout)).toEqual({ balance_usd: 12.5 });
    });
    it('reports an expired top-up and allows a later attempt', async () => {
        creditResponses = [
            {
                topupId: 'topup-1',
                expiresAt: '2020-01-01T00:00:00Z',
                status: 'expired',
            },
        ];
        expect(
            await runCloud(host, ['credits', 'topup', 'status', 'topup-1', '--wait', '--json'])
        ).toBe(1);
        expect(JSON.parse(stdout)).toMatchObject({ status: 'expired' });
        expect(JSON.parse(stderr).error).toMatchObject({
            code: 'failed',
            message: expect.stringContaining('topup_expired'),
        });
        expect(JSON.parse(stderr).error).not.toHaveProperty('fix');
    });
    it('does not suggest resuming a failed top-up while waiting', async () => {
        creditResponses = [
            {
                topupId: 'topup-1',
                expiresAt: '2020-01-01T00:00:00Z',
                status: 'failed',
            },
        ];
        expect(
            await runCloud(host, ['credits', 'topup', 'status', 'topup-1', '--wait', '--json'])
        ).toBe(1);
        expect(JSON.parse(stderr).error).toMatchObject({ code: 'failed' });
        expect(JSON.parse(stderr).error).not.toHaveProperty('fix');
    });
    it('ends the wait on a failed payment and points to a new top-up, not the used link', async () => {
        const open = {
            topupId: 'topup-1',
            checkoutUrl: 'https://pay.example/1',
            expiresAt: '2030-01-01T00:00:00Z',
            status: 'open',
        };
        creditResponses = [
            open,
            {
                topupId: 'topup-1',
                expiresAt: '2030-01-01T00:00:00Z',
                status: 'failed',
                lastFailureReason: 'Card declined',
            },
        ];
        expect(await runCloud(host, ['credits', 'topup', '25', '--yes', '--json'])).toBe(1);
        const lines = stdout
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line));
        expect(lines.at(-1)).toEqual({
            topupId: 'topup-1',
            expiresAt: '2030-01-01T00:00:00Z',
            status: 'failed',
            lastFailureReason: 'Card declined',
        });
        const error = JSON.parse(stderr).error;
        expect(error.message).toContain('Card declined');
        expect(error.message).toContain('start a new top-up');
        expect(error.message).not.toContain('still open');
        expect(calls.filter((call) => call.params.name === 'dexto_credits_topup')).toHaveLength(1);
    });
    it.each(['expired', 'failed'])(
        'does not suggest resuming a terminal %s top-up without waiting',
        async (status) => {
            creditResponses = [
                {
                    topupId: 'topup-1',
                    expiresAt: '2020-01-01T00:00:00Z',
                    status,
                },
            ];
            expect(await runCloud(host, ['credits', 'topup', 'status', 'topup-1', '--json'])).toBe(
                1
            );
            expect(JSON.parse(stdout)).toMatchObject({ status });
            expect(JSON.parse(stderr).error).toMatchObject({ code: 'failed' });
            expect(JSON.parse(stderr).error).not.toHaveProperty('fix');
        }
    );

    it('returns a resumable top-up when waiting times out', async () => {
        creditResponses = [
            {
                topupId: 'topup-1',
                checkoutUrl: 'https://pay.example/1',
                expiresAt: '2030-01-01T00:00:00Z',
                status: 'open',
            },
        ];
        expect(
            await runCloud(host, ['credits', 'topup', '25', '--yes', '--timeout', '0', '--json'])
        ).toBe(6);
        expect(JSON.parse(stdout)).toMatchObject({ topupId: 'topup-1', status: 'open' });
        expect(JSON.parse(stderr).error).toMatchObject({
            code: 'waiting_on_person',
            fix: 'dexto credits topup status topup-1 --wait',
        });
    });

    it.each([
        [401, 'needs_sign_in', 3],
        [403, 'needs_permission', 3],
        [404, 'not_found', 5],
    ])(
        'reports HTTP %s from checkout polling without repeating the start',
        async (status, code, exit) => {
            creditResponses = [
                {
                    topupId: 'topup-1',
                    checkoutUrl: 'https://pay.example/1',
                    expiresAt: '2030-01-01T00:00:00Z',
                    status: 'open',
                },
            ];
            const failingHost: CloudHost = {
                ...host,
                runtime: {
                    ...host.runtime,
                    fetch: async (input, init) => {
                        const request = new globalThis.Request(input, init);
                        const message = JSON.parse(await request.clone().text());
                        if (message.params?.name === 'dexto_credits_topup_status')
                            return Response.json(
                                { error: { code: 'poll_error', message: 'Poll refused' } },
                                { status }
                            );
                        return host.runtime.fetch(request);
                    },
                },
            };
            expect(await runCloud(failingHost, ['credits', 'topup', '25', '--yes', '--json'])).toBe(
                exit
            );
            expect(JSON.parse(stderr).error).toMatchObject({
                code,
                fix: 'dexto credits topup status topup-1 --wait',
            });
            expect(calls.filter((call) => call.params.name === 'dexto_credits_topup')).toHaveLength(
                1
            );
        }
    );
    it('reports a polling network failure as JSON with a resume command', async () => {
        creditResponses = [
            {
                topupId: 'topup-1',
                checkoutUrl: 'https://pay.example/1',
                expiresAt: '2030-01-01T00:00:00Z',
                status: 'open',
            },
        ];
        const failingHost: CloudHost = {
            ...host,
            runtime: {
                ...host.runtime,
                fetch: async (input, init) => {
                    const request = new globalThis.Request(input, init);
                    const message = JSON.parse(await request.clone().text());
                    if (message.params?.name === 'dexto_credits_topup_status')
                        throw new Error('network unavailable');
                    return host.runtime.fetch(request);
                },
            },
        };
        expect(await runCloud(failingHost, ['credits', 'topup', '25', '--yes', '--json'])).toBe(1);
        expect(JSON.parse(stderr).error).toMatchObject({
            code: 'failed',
            fix: 'dexto credits topup status topup-1 --wait',
        });
        expect(calls.filter((call) => call.params.name === 'dexto_credits_topup')).toHaveLength(1);
    });
    it('describes checkout schemas and examples in JSON help', async () => {
        expect(await runCloud(host, ['credits', 'topup', '--help', '--json'])).toBe(0);
        expect(JSON.parse(stdout)).toMatchObject({
            examples: expect.arrayContaining(['dexto credits topup 25 --yes']),
            json_output: {
                schema: {
                    properties: {
                        topup_id: { type: 'string' },
                        status: { enum: ['open', 'paid', 'failed', 'expired'] },
                    },
                },
            },
        });
    });

    it.each(['balance', 'topup', 'topup status'])(
        'returns the same JSON help schema envelope for credits %s',
        async (command) => {
            expect(
                await runCloud(host, ['credits', ...command.split(' '), '--help', '--json'])
            ).toBe(0);
            expect(JSON.parse(stdout)).toMatchObject({
                json_output: {
                    description: expect.any(String),
                    schema: { type: 'object', properties: expect.any(Object) },
                },
            });
        }
    );

    it.each(['balance', 'topup', 'topup status'])(
        'documents examples and JSON output in credits %s help',
        async (subcommand) => {
            expect(
                await runCloud(host, ['credits', ...subcommand.split(' '), '--help', '--table'])
            ).toBe(0);
            expect(stdout).toContain('Examples:');
            expect(stdout).toContain(`dexto credits ${subcommand}`);
            expect(stdout).toContain('JSON output:');
            if (subcommand === 'topup') expect(stdout).toContain('$5–$500');
        }
    );

    it('resumes a top-up status by id', async () => {
        creditResponses = [
            {
                topupId: 'topup-1',
                expiresAt: '2030-01-01T00:00:00Z',
                status: 'paid',
                balanceUsd: 25,
            },
        ];
        expect(
            await runCloud(host, ['credits', 'topup', 'status', 'topup-1', '--wait', '--json'])
        ).toBe(0);
        expect(JSON.parse(stdout)).toMatchObject({ status: 'paid', balanceUsd: 25 });
    });

    it('start --wait starts once and prints events and a final NDJSON answer', async () => {
        followResponses = [page('running'), page('done', 'chat-1:2')];
        expect(await runCloud(host, ['chat', 'start', 'Hello', '--wait', '--json'])).toBe(0);
        const lines = stdout
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line));
        expect(lines.map((line) => line.type)).toEqual(['event', 'event', 'final']);
        expect(lines.at(-1)).toMatchObject({
            answer: 'Finished answer',
            artifacts: [{ name: 'report.txt' }],
            usage: { totalChargeUsd: 0.01 },
        });
        expect(calls.filter((call) => call.params.name === 'dexto_chat_start')).toHaveLength(1);
        expect(
            calls.find((call) => call.params.name === 'dexto_chat_follow')?.params.arguments
        ).toMatchObject({ cursor: 'chat-1:1' });
    });
    it('ends an unbounded follow with a resumable needs_input final record', async () => {
        followResponses = [
            {
                ...page('running'),
                outcome: 'needs_input',
                session: { id: 'chat-1', status: 'waiting_approval' },
                usage: null,
                nextAction: {
                    tool: 'dexto_chat_get',
                    arguments: { sessionId: 'chat-1' },
                    instruction: 'Resolve the pending approval in Dexto.',
                },
            },
        ];
        expect(await runCloud(host, ['chat', 'follow', 'chat-1', '--json'])).toBe(6);
        expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')).toMatchObject({
            type: 'final',
            outcome: 'needs_input',
            nextAction: { instruction: 'Resolve the pending approval in Dexto.' },
        });
    });
    it('follow resumes at a cursor and exits 6 after timeout without cancelling', async () => {
        followResponses = [page('running')];
        expect(
            await runCloud(host, [
                'chat',
                'follow',
                'chat-1',
                '--cursor',
                'chat-1:0',
                '--timeout',
                '0',
                '--json',
            ])
        ).toBe(6);
        expect(
            calls.find((call) => call.params.name === 'dexto_chat_follow')?.params.arguments
        ).toMatchObject({ cursor: 'chat-1:0', waitSeconds: 0 });
        expect(calls.some((call) => call.params.name === 'dexto_chat_cancel')).toBe(false);
    });
    it.each(['follow', 'start'])(
        'Ctrl-C during %s ends NDJSON with a resumable final record',
        async (command) => {
            followResponses = [page('running')];
            const controller = new AbortController();
            const interruptedHost: CloudHost = {
                ...host,
                runtime: {
                    ...host.runtime,
                    signal: controller.signal,
                    fetch: async (input, init) => {
                        const request = new globalThis.Request(input, init);
                        const name = JSON.parse(await request.clone().text()).params?.name;
                        const response = await host.runtime.fetch(request);
                        if (name === 'dexto_chat_wait' || name === 'dexto_chat_follow')
                            controller.abort();
                        return response;
                    },
                },
            };
            const args =
                command === 'start'
                    ? ['chat', 'start', 'Hello', '--wait', '--json']
                    : ['chat', 'follow', 'chat-1', '--json'];
            expect(await runCloud(interruptedHost, args)).toBe(130);
            const lines = stdout
                .trim()
                .split('\n')
                .map((line) => JSON.parse(line));
            expect(lines.at(-1)).toMatchObject({
                type: 'final',
                interrupted: true,
                cursor: 'chat-1:1',
                nextAction: {
                    tool: 'dexto_chat_follow',
                    arguments: { sessionId: 'chat-1', cursor: 'chat-1:1' },
                },
            });
            expect(calls.some((call) => call.params.name === 'dexto_chat_cancel')).toBe(false);
        }
    );

    it('a wait permission failure never grants and replays a billable start', async () => {
        let grants = 0;
        const waitingHost: CloudHost = {
            ...host,
            signInForScopes: async () => {
                grants++;
                return true;
            },
            runtime: {
                ...host.runtime,
                stdoutIsTerminal: true,
                prompt: async () => 'yes',
                fetch: async (input, init) => {
                    const request = new globalThis.Request(input, init);
                    const message = JSON.parse(await request.clone().text());
                    if (message.params?.name === 'dexto_chat_wait')
                        return Response.json({
                            jsonrpc: '2.0',
                            id: message.id,
                            error: {
                                code: -32602,
                                message: 'Missing required scope: sessions:read',
                                data: { kind: 'forbidden', scope: 'sessions:read' },
                            },
                        });
                    return host.runtime.fetch(request);
                },
            },
        };
        expect(await runCloud(waitingHost, ['chat', 'start', 'Hello', '--wait'])).toBe(3);
        expect(calls.filter((call) => call.params.name === 'dexto_chat_start')).toHaveLength(1);
        expect(grants).toBe(0);
        expect(stdout).toContain('dexto chat follow');
    });
    it('a follow transport error ends NDJSON with the last cursor', async () => {
        followResponses = [page('running')];
        let reads = 0;
        const failingHost: CloudHost = {
            ...host,
            runtime: {
                ...host.runtime,
                fetch: async (input, init) => {
                    const request = new globalThis.Request(input, init);
                    const message = JSON.parse(await request.clone().text());
                    if (message.params?.name === 'dexto_chat_follow' && reads++ > 0)
                        throw new Error('Connection closed');
                    return host.runtime.fetch(request);
                },
            },
        };
        expect(await runCloud(failingHost, ['chat', 'follow', 'chat-1', '--json'])).toBe(1);
        const lines = stdout
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line));
        expect(lines.at(-1)).toMatchObject({
            type: 'final',
            outcome: 'error',
            cursor: 'chat-1:1',
            nextAction: { tool: 'dexto_chat_follow', arguments: { cursor: 'chat-1:1' } },
        });
    });

    it('retries a rate-limited wait read after Retry-After without repeating start', async () => {
        followResponses = [page('done')];
        const delays: number[] = [];
        let reads = 0;
        const retryHost: CloudHost = {
            ...host,
            runtime: {
                ...host.runtime,
                sleep: async (ms) => {
                    delays.push(ms);
                },
                fetch: async (input, init) => {
                    const request = new globalThis.Request(input, init);
                    const message = JSON.parse(await request.clone().text());
                    if (message.params?.name === 'dexto_chat_wait' && reads++ === 0)
                        return new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
                    return host.runtime.fetch(request);
                },
            },
        };
        expect(await runCloud(retryHost, ['chat', 'start', 'Hello', '--wait', '--json'])).toBe(0);
        expect(delays).toEqual([2000]);
        expect(reads).toBe(2);
        expect(calls.filter((call) => call.params.name === 'dexto_chat_start')).toHaveLength(1);
        expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')).toMatchObject({
            type: 'final',
            outcome: 'done',
        });
    });

    it.each([503, 'network'])(
        'retries a transient %s read and preserves its cursor',
        async (status) => {
            followResponses = [page('done')];
            let reads = 0;
            const retryHost: CloudHost = {
                ...host,
                runtime: {
                    ...host.runtime,
                    fetch: async (input, init) => {
                        const request = new globalThis.Request(input, init);
                        const message = JSON.parse(await request.clone().text());
                        if (message.params?.name === 'dexto_chat_follow' && reads++ === 0) {
                            if (typeof status === 'string') throw new TypeError('fetch failed');
                            return new Response(null, { status });
                        }
                        return host.runtime.fetch(request);
                    },
                },
            };
            expect(
                await runCloud(retryHost, [
                    'chat',
                    'follow',
                    'chat-1',
                    '--cursor',
                    'chat-1:0',
                    '--json',
                ])
            ).toBe(0);
            expect(reads).toBe(2);
            expect(
                calls.find((call) => call.params.name === 'dexto_chat_follow')?.params.arguments
            ).toMatchObject({ cursor: 'chat-1:0' });
        }
    );

    it('preserves the error when Retry-After exceeds the deadline', async () => {
        let reads = 0;
        const retryHost: CloudHost = {
            ...host,
            runtime: {
                ...host.runtime,
                sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
                fetch: async (input, init) => {
                    const request = new globalThis.Request(input, init);
                    const message = JSON.parse(await request.clone().text());
                    if (message.params?.name === 'dexto_chat_follow') {
                        reads++;
                        return new Response(null, { status: 503, headers: { 'Retry-After': '2' } });
                    }
                    return host.runtime.fetch(request);
                },
            },
        };
        expect(
            await runCloud(retryHost, [
                'chat',
                'follow',
                'chat-1',
                '--cursor',
                'chat-1:0',
                '--timeout',
                '0.05',
                '--json',
            ])
        ).toBe(1);
        expect(reads).toBe(1);
        expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')).toMatchObject({
            type: 'final',
            cursor: 'chat-1:0',
            outcome: 'error',
        });
    });

    it('does not retry an unrelated TypeError', async () => {
        let reads = 0;
        const failingHost: CloudHost = {
            ...host,
            runtime: {
                ...host.runtime,
                fetch: async (input, init) => {
                    const request = new globalThis.Request(input, init);
                    const message = JSON.parse(await request.clone().text());
                    if (message.params?.name === 'dexto_chat_follow') {
                        reads++;
                        throw new TypeError('unexpected value');
                    }
                    return host.runtime.fetch(request);
                },
            },
        };
        expect(await runCloud(failingHost, ['chat', 'follow', 'chat-1', '--json'])).toBe(1);
        expect(reads).toBe(1);
        expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')).toMatchObject({
            outcome: 'error',
            error: { message: 'unexpected value' },
        });
    });

    it.each(['follow', 'start'])(
        'retries a stalled %s read when the user deadline remains',
        async (command) => {
            vi.useFakeTimers();
            try {
                followResponses = [page('done')];
                let seenRead: () => void = () => {
                    throw new Error('Read observer is not ready.');
                };
                const firstRead = new Promise<void>((resolve) => {
                    seenRead = resolve;
                });
                let reads = 0;
                const stalledHost: CloudHost = {
                    ...host,
                    runtime: {
                        ...host.runtime,
                        fetch: async (input, init) => {
                            const request = new globalThis.Request(input, init);
                            const message = JSON.parse(await request.clone().text());
                            if (
                                (message.params?.name === 'dexto_chat_wait' ||
                                    message.params?.name === 'dexto_chat_follow') &&
                                reads++ === 0
                            ) {
                                seenRead();
                                return new Promise((_resolve, reject) =>
                                    request.signal.addEventListener(
                                        'abort',
                                        () => reject(request.signal.reason),
                                        { once: true }
                                    )
                                );
                            }
                            return host.runtime.fetch(request);
                        },
                    },
                };
                const args =
                    command === 'start'
                        ? ['chat', 'start', 'Hello', '--wait']
                        : ['chat', 'follow', 'chat-1'];
                const completion = runCloud(stalledHost, [...args, '--timeout', '60', '--json']);
                await firstRead;
                await vi.advanceTimersByTimeAsync(26_500);
                expect(await completion).toBe(0);
                expect(reads).toBe(2);
                expect(
                    calls.filter((call) => call.params.name === 'dexto_chat_start')
                ).toHaveLength(command === 'start' ? 1 : 0);
                expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')).toMatchObject({
                    type: 'final',
                    outcome: 'done',
                });
            } finally {
                vi.useRealTimers();
            }
        }
    );

    it('ends a refused start --wait with a final NDJSON record', async () => {
        chatResponse = {
            outcome: 'profile_busy',
            nextAction: { tool: 'dexto_chat_browser_profiles_list', arguments: {} },
            type: 'untrusted',
        };
        expect(await runCloud(host, ['chat', 'start', 'Hello', '--wait', '--json'])).toBe(6);
        expect(
            stdout
                .trim()
                .split('\n')
                .map((line) => JSON.parse(line))
        ).toEqual([expect.objectContaining({ type: 'final', outcome: 'profile_busy' })]);
    });

    it('prints readable events and an input hint in text mode', async () => {
        followResponses = [
            {
                ...page('running'),
                outcome: 'needs_input',
                events: [{ type: 'run.started', sequence: 1, payload: {} }],
                nextAction: { instruction: 'Resolve the pending approval in Dexto.' },
            },
        ];
        expect(await runCloud(host, ['chat', 'follow', 'chat-1', '--table'])).toBe(6);
        expect(stdout).toContain('run.started');
        expect(stdout).toContain('Resolve the pending approval');
        expect(stdout).not.toContain('{"type":"run.started"');
    });

    it('shows recorded billing routes and preserves them in JSON', async () => {
        const billingRoutes = [
            {
                provider: 'openai',
                billingMode: 'byok',
                authMethodId: 'chatgpt_login',
                billedPlans: ['chatgpt_subscription'],
                creditsUsd: 0,
                allowanceUsd: 0,
                callsWithoutLedger: 1,
            },
        ];
        followResponses = [{ ...page('done'), usage: { runId: 'run-1', billingRoutes } }];
        expect(await runCloud(host, ['chat', 'follow', 'chat-1', '--table'])).toBe(0);
        expect(stdout).toContain('Recorded billing routes (usage may be incomplete):');
        expect(stdout).toContain('chatgpt_subscription');
        stdout = '';
        followResponses = [{ ...page('done'), usage: { runId: 'run-1', billingRoutes } }];
        expect(await runCloud(host, ['chat', 'follow', 'chat-1', '--json'])).toBe(0);
        expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')).toMatchObject({
            usage: { runId: 'run-1', billingRoutes },
        });
    });

    it('does not infer a billing route when no facts are recorded', async () => {
        followResponses = [{ ...page('done'), usage: { runId: 'run-1', billingRoutes: [] } }];
        expect(await runCloud(host, ['chat', 'follow', 'chat-1', '--table'])).toBe(0);
        expect(stdout).toContain(
            'Recorded billing routes (usage may be incomplete): unknown (no recorded routes)'
        );
    });

    it('sets the final record type after server fields', async () => {
        followResponses = [{ ...page('done'), type: 'untrusted' }];
        expect(await runCloud(host, ['chat', 'follow', 'chat-1', '--json'])).toBe(0);
        expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}').type).toBe('final');
    });

    it.each(['follow', 'start'])(
        'a stalled %s read respects --timeout and remains resumable',
        async (command) => {
            let readSignal: AbortSignal | null = null;
            const stalledHost: CloudHost = {
                ...host,
                runtime: {
                    ...host.runtime,
                    fetch: async (input, init) => {
                        const request = new globalThis.Request(input, init);
                        const message = JSON.parse(await request.clone().text());
                        if (
                            message.params?.name === 'dexto_chat_wait' ||
                            message.params?.name === 'dexto_chat_follow'
                        ) {
                            readSignal = request.signal;
                            request.signal.throwIfAborted();
                            return new Promise((_resolve, reject) =>
                                request.signal.addEventListener(
                                    'abort',
                                    () => reject(request.signal.reason),
                                    { once: true }
                                )
                            );
                        }
                        return host.runtime.fetch(request);
                    },
                },
            };
            const args =
                command === 'start'
                    ? ['chat', 'start', 'Hello', '--wait', '--timeout', '0', '--json']
                    : [
                          'chat',
                          'follow',
                          'chat-1',
                          '--cursor',
                          'chat-1:0',
                          '--timeout',
                          '0',
                          '--json',
                      ];
            expect(await runCloud(stalledHost, args)).toBe(6);
            expect(readSignal).toMatchObject({ aborted: true });
            const lines = stdout
                .trim()
                .split('\n')
                .map((line) => JSON.parse(line));
            expect(lines).toHaveLength(1);
            expect(lines[0]).toMatchObject({
                type: 'final',
                outcome: 'running',
                nextAction: { tool: 'dexto_chat_follow', arguments: { sessionId: 'chat-1' } },
                cursor: command === 'follow' ? 'chat-1:0' : null,
            });
            expect(calls.filter((call) => call.params.name === 'dexto_chat_start')).toHaveLength(
                command === 'start' ? 1 : 0
            );
            expect(calls.some((call) => call.params.name === 'dexto_chat_cancel')).toBe(false);
        }
    );

    it.each(['failed', 'cancelled'])('follow reports %s with a nonzero exit', async (outcome) => {
        followResponses = [page(outcome)];
        expect(await runCloud(host, ['chat', 'follow', 'chat-1', '--json'])).toBe(1);
        expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')).toMatchObject({
            type: 'final',
            outcome,
        });
    });

    afterEach(async () => {
        await rm(path.dirname(dir), { recursive: true, force: true });
    });

    it('starts a chat with the selected computer and browser profile through MCP', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'start',
                'Investigate the bug',
                '--computer',
                'computer-1',
                '--browser-profile',
                'profile-1',
                '--yes',
                '--model',
                'model-1',
                '--title',
                'Bug',
            ])
        ).toBe(0);
        expect(calls).toContainEqual({
            method: 'tools/call',
            params: {
                name: 'dexto_chat_start',
                arguments: {
                    message: 'Investigate the bug',
                    computerId: 'computer-1',
                    browserProfileId: 'profile-1',
                    model: 'model-1',
                    title: 'Bug',
                    confirm: true,
                },
            },
        });
        expect(JSON.parse(stdout)).toEqual(chatResponse);
    });

    it.each(['truffle-ai/dexto', ' https://github.com/truffle-ai/dexto/ '])(
        'passes repository context %s unchanged to chat start',
        async (repository) => {
            expect(
                await runCloud(host, [
                    'chat',
                    'start',
                    'Investigate the bug',
                    '--repository',
                    repository,
                ])
            ).toBe(0);
            expect(calls).toContainEqual({
                method: 'tools/call',
                params: {
                    name: 'dexto_chat_start',
                    arguments: { message: 'Investigate the bug', repository },
                },
            });
        }
    );

    it('omits unset chat start choices', async () => {
        expect(await runCloud(host, ['chat', 'start', 'Hello'])).toBe(0);
        expect(calls).toContainEqual({
            method: 'tools/call',
            params: { name: 'dexto_chat_start', arguments: { message: 'Hello' } },
        });
    });

    it.each([
        ['computers', 'dexto_chat_computers_list'],
        ['browser-profiles', 'dexto_chat_browser_profiles_list'],
    ])('discovers chat %s through MCP', async (verb, tool) => {
        expect(await runCloud(host, ['chat', verb])).toBe(0);
        expect(calls).toContainEqual({
            method: 'tools/call',
            params: { name: tool, arguments: {} },
        });
    });

    it('lists cloud chats with chat list, as JSON with the next cursor', async () => {
        const lastRun = { id: 'run-1', status: 'failed' };
        const chat = {
            id: 'chat-1',
            title: 'A task',
            status: 'idle',
            updatedAt: '2026-11-18T10:00:00.000Z',
            url: 'https://app.dexto.ai/chat/chat-1',
            lastRun,
        };
        chatInspection = {
            untrustedContent: true,
            pagination: { hasMore: true, limit: 1, nextCursor: 'next-1' },
            sessions: [chat],
        };
        const printedChat = {
            id: 'chat-1',
            title: 'A task',
            status: 'idle',
            updated_at: '2026-11-18T10:00:00.000Z',
            url: 'https://app.dexto.ai/chat/chat-1',
            last_run: lastRun,
        };
        expect(
            await runCloud(host, ['chat', 'list', '--status', 'idle', '--limit', '1', '--json'])
        ).toBe(0);
        expect(calls).toContainEqual({
            method: 'tools/call',
            params: { name: 'dexto_chat_list', arguments: { status: 'idle', limit: 1 } },
        });
        expect(JSON.parse(stdout)).toEqual({
            data: [printedChat],
            has_more: true,
            next_after: 'next-1',
        });
    });

    it('exits 5 with a not_found error when chat get names no chat', async () => {
        const missingHost: CloudHost = {
            ...host,
            runtime: {
                ...host.runtime,
                fetch: async (input, init) => {
                    const request = new globalThis.Request(input, init);
                    if (request.url === MCP) {
                        const rpc = JSON.parse(await request.clone().text());
                        if (rpc.method === 'tools/call')
                            return Response.json({
                                jsonrpc: '2.0',
                                id: rpc.id,
                                error: {
                                    code: -32004,
                                    message: 'Dexto session was not found.',
                                    data: { kind: 'not_found', retryable: false, resume: null },
                                },
                            });
                    }
                    return host.runtime.fetch(request);
                },
            },
        };
        expect(
            await runCloud(missingHost, [
                'chat',
                'get',
                '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d',
                '--json',
            ])
        ).toBe(5);
        expect(JSON.parse(stderr).error).toMatchObject({
            code: 'not_found',
            message: 'Dexto session was not found.',
        });
        expect(stdout).toBe('');
    });

    it.each(['list', 'get', 'models', 'send', 'cancel'])(
        'documents chat %s with examples in --help',
        async (verb) => {
            expect(await runCloud(host, ['chat', verb, '--help', '--json'])).toBe(0);
            expect(JSON.parse(stdout).examples.length).toBeGreaterThan(0);
        }
    );

    it.each([
        {
            outcome: 'computer_not_found',
            nextAction: { tool: 'dexto_chat_computers_list', arguments: {} },
            code: 5,
            fix: 'dexto chat computers',
        },
        {
            outcome: 'computer_offline',
            nextAction: { tool: 'dexto_chat_computers_list', arguments: {} },
            code: 6,
            fix: 'dexto chat computers',
        },
        { outcome: 'computer_incompatible', nextAction: null, code: 1, fix: undefined },
        { outcome: 'feature_denied', nextAction: null, code: 3, fix: undefined },
        {
            outcome: 'profile_not_found',
            nextAction: { tool: 'dexto_chat_browser_profiles_list', arguments: {} },
            code: 5,
            fix: 'dexto chat browser-profiles',
        },
        {
            outcome: 'profile_busy',
            nextAction: { tool: 'dexto_chat_browser_profiles_list', arguments: {} },
            code: 6,
            fix: 'dexto chat browser-profiles',
        },
        {
            outcome: 'profile_unavailable',
            nextAction: { tool: 'dexto_chat_browser_profiles_list', arguments: {} },
            code: 1,
            fix: 'dexto chat browser-profiles',
        },
    ])(
        'returns a non-zero exit for $outcome while preserving its JSON outcome',
        async ({ outcome, nextAction, code, fix }) => {
            chatResponse = { outcome, nextAction };
            expect(
                await runCloud(host, [
                    'chat',
                    'start',
                    'Hello',
                    '--computer',
                    'computer-1',
                    '--browser-profile',
                    'profile-1',
                    '--yes',
                    '--json',
                ])
            ).toBe(code);
            expect(JSON.parse(stdout)).toEqual({ outcome, next_action: nextAction });
            expect(JSON.parse(stderr).error.fix).toBe(fix);
        }
    );

    it('prints the next human CLI command for a busy profile', async () => {
        chatResponse = {
            outcome: 'profile_busy',
            nextAction: { tool: 'dexto_chat_browser_profiles_list', arguments: {} },
        };
        expect(
            await runCloud(host, [
                'chat',
                'start',
                'Hello',
                '--browser-profile',
                'profile-1',
                '--yes',
                '--table',
            ])
        ).toBe(6);
        expect(stdout).toBe('');
        expect(stderr).toContain('dexto chat browser-profiles');
        expect(stderr).not.toContain('dexto_chat_browser_profiles_list');
    });

    it.each(['--browser-profile', '--computer'])(
        'requires headless consent for %s',
        async (choice) => {
            expect(
                await runCloud(host, ['chat', 'start', 'Hello', choice, 'profile-1', '--json'])
            ).toBe(4);
            expect(calls).toEqual([]);
            expect(JSON.parse(stderr).error.fix).toContain('--yes');
        }
    );

    it('asks for billing consent at a terminal', async () => {
        const prompts: string[] = [];
        host = {
            ...host,
            runtime: {
                ...host.runtime,
                stdoutIsTerminal: true,
                prompt: async (question) => {
                    prompts.push(question);
                    return 'yes';
                },
            },
        };
        expect(
            await runCloud(host, ['chat', 'start', 'Hello', '--browser-profile', 'profile-1'])
        ).toBe(0);
        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain('billed to your account');
        expect(calls.at(-1)?.params.arguments).toMatchObject({ confirm: true });
        expect(stdout).toContain('Started A task');
        expect(stdout).not.toContain('"session"');
    });

    it('asks for both permissions when selecting a computer and browser profile', async () => {
        const prompts: string[] = [];
        host = {
            ...host,
            runtime: {
                ...host.runtime,
                stdoutIsTerminal: true,
                prompt: async (question) => {
                    prompts.push(question);
                    return 'yes';
                },
            },
        };
        expect(
            await runCloud(host, [
                'chat',
                'start',
                'Hello',
                '--computer',
                'computer-1',
                '--browser-profile',
                'profile-1',
            ])
        ).toBe(0);
        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain('connected computer');
        expect(prompts[0]).toContain('billed to your account');
    });

    it('asks only for connected computer access when selecting a computer', async () => {
        const prompts: string[] = [];
        host = {
            ...host,
            runtime: {
                ...host.runtime,
                stdoutIsTerminal: true,
                prompt: async (question) => {
                    prompts.push(question);
                    return 'yes';
                },
            },
        };
        expect(await runCloud(host, ['chat', 'start', 'Hello', '--computer', 'computer-1'])).toBe(
            0
        );
        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain('connected computer');
        expect(prompts[0]).not.toContain('billed');
        expect(calls.at(-1)?.params.arguments).not.toHaveProperty('confirm');
    });

    it('requires consent in JSON mode for combined location choices', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'start',
                'Hello',
                '--computer',
                'computer-1',
                '--browser-profile',
                'profile-1',
                '--json',
            ])
        ).toBe(4);
        expect(calls).toEqual([]);
        expect(JSON.parse(stderr).error.fix).toContain('--yes');
    });

    it('requires --yes under --json even at an interactive terminal', async () => {
        const prompts: string[] = [];
        host = {
            ...host,
            runtime: {
                ...host.runtime,
                stdoutIsTerminal: true,
                prompt: async (question) => {
                    prompts.push(question);
                    return 'yes';
                },
            },
        };
        expect(
            await runCloud(host, [
                'chat',
                'start',
                'Hello',
                '--browser-profile',
                'profile-1',
                '--json',
            ])
        ).toBe(4);
        expect(prompts).toEqual([]);
        expect(calls).toEqual([]);
    });

    it.each([
        ['computers', 'Desk'],
        ['browser-profiles', 'Work'],
        ['agents', 'Researcher'],
    ])('prints a readable table for chat %s', async (verb, name) => {
        expect(await runCloud(host, ['chat', verb, '--table'])).toBe(0);
        expect(stdout).toContain(name);
        expect(stdout).not.toContain('{');
    });

    it.each(['start', 'computers', 'browser-profiles', 'agents'])(
        'rejects malformed output from chat %s',
        async (verb) => {
            chatResponse = { session: { id: 123 } };
            computersResponse = { computers: [{ id: 123 }] };
            profilesResponse = { profiles: [{ id: 123 }] };
            agentsResponse = { agents: [{ id: 123 }] };
            expect(
                await runCloud(host, ['chat', verb, ...(verb === 'start' ? ['Hello'] : [])])
            ).toBe(1);
            expect(stdout).toBe('');
            expect(JSON.parse(stderr).error.message).toContain("Dexto didn't return a valid");
        }
    );

    it('lists agent profiles with the default limit and returns them as JSON', async () => {
        expect(await runCloud(host, ['chat', 'agents', '--json'])).toBe(0);
        expect(calls).toEqual([
            {
                method: 'tools/call',
                params: { name: 'dexto_agents_list', arguments: {} },
            },
        ]);
        expect(JSON.parse(stdout)).toEqual({
            data: [
                {
                    id: 'agent-1',
                    name: 'Researcher',
                    description: 'Finds sources',
                    is_system: false,
                    created_at: '2026-11-01T00:00:00.000Z',
                    updated_at: '2026-11-02T00:00:00.000Z',
                },
            ],
            has_more: false,
            next_after: null,
        });
    });

    it('passes a bounded limit and rejects one outside 1 to 50 before calling', async () => {
        expect(await runCloud(host, ['chat', 'agents', '--limit', '50', '--json'])).toBe(0);
        expect(calls[0]?.params).toEqual({ name: 'dexto_agents_list', arguments: { limit: 50 } });
        calls = [];
        for (const limit of ['0', '51', '2.5'])
            expect(await runCloud(host, ['chat', 'agents', '--limit', limit, '--json'])).toBe(2);
        expect(calls).toEqual([]);
        expect(stderr).toContain('--limit must be between 1 and 50.');
    });

    it('asks for agents:read when the sign-in lacks it', async () => {
        const refusingHost: CloudHost = {
            ...host,
            runtime: {
                ...host.runtime,
                fetch: async () =>
                    Response.json({
                        jsonrpc: '2.0',
                        id: 1,
                        error: {
                            code: -32003,
                            message: 'Missing required scope: agents:read',
                            data: { kind: 'forbidden', scope: 'agents:read' },
                        },
                    }),
            },
        };
        expect(await runCloud(refusingHost, ['chat', 'agents', '--json'])).toBe(3);
        const error = JSON.parse(stderr).error;
        expect(error.code).toBe('needs_permission');
        expect(error.fix).toContain('--scope agents:read');
    });

    it('reports a feature the account does not have as not_available, without a retry hint', async () => {
        const login = await dextoAccounts.readLogin(dir, 'default');
        if (login?.kind !== 'oauth') throw new Error('Expected OAuth login.');
        await dextoAccounts.writeLogin(dir, 'default', {
            ...login,
            scopes: ['applications:write'],
        });
        const message =
            'Applications are in early access. Ask Dexto at support@dexto.ai to turn them on.';
        const refusingHost: CloudHost = {
            ...host,
            runtime: {
                ...host.runtime,
                fetch: async () =>
                    Response.json({
                        jsonrpc: '2.0',
                        id: 1,
                        error: {
                            code: -32003,
                            message,
                            data: { kind: 'not_available', retryable: false, resume: null },
                        },
                    }),
            },
        };
        expect(
            await runCloud(refusingHost, [
                'applications',
                'create',
                'orders',
                'Orders',
                '--yes',
                '--json',
            ])
        ).toBe(3);
        expect(stderr).toMatch(/New application id: [0-9a-f-]{36}\./);
        expect(stderr).not.toContain('To retry');
        const error = JSON.parse(stderr.slice(stderr.indexOf('{'))).error;
        expect(error).toEqual({ code: 'not_available', message });
    });

    it("lists the workspace's apps, from the tools the Dexto MCP lists", async () => {
        expect(await runCloud(host, ['workspace'])).toBe(0);

        expect(JSON.parse(stdout).apps.map((app: { id: string }) => app.id)).toEqual([
            'chat',
            'email',
            'search',
            'sites',
        ]);
        expect(authorization[0]).toBe('Bearer access-1');
    });

    it("shows how a chat's last run ended in chat get and chat list", async () => {
        const lastRun = { id: 'run-1', status: 'failed' };
        chatInspection = {
            session: { id: 'chat-1', status: 'idle', lastRun },
            sessions: [
                { id: 'chat-1', status: 'idle', lastRun },
                { id: 'chat-2', status: 'idle', lastRun: null },
            ],
        };

        expect(
            await runCloud(host, ['workspace', 'chat', 'get', '--session-id', 'chat-1', '--json'])
        ).toBe(0);
        expect(JSON.parse(stdout).session.last_run).toEqual(lastRun);
        stdout = '';
        expect(await runCloud(host, ['workspace', 'chat', 'list', '--json'])).toBe(0);
        expect(
            JSON.parse(stdout).sessions.map((chat: { last_run: unknown }) => chat.last_run)
        ).toEqual([lastRun, null]);
    });

    it('lists the tools with workspace tools', async () => {
        await runCloud(host, ['workspace', 'tools', '--search', 'email']);

        expect(JSON.parse(stdout).data.map((tool: { name: string }) => tool.name)).toEqual([
            'dexto_email_send',
        ]);
    });

    it.each([
        [
            'JSON envelope',
            JSON.stringify({ error: { code: 'service_busy', message: 'Try later' } }),
            'service_busy',
            'Try later',
        ],
        ['non-JSON body', 'unavailable', 'http_503', 'Dexto answered HTTP 503.'],
        ['empty body', '', 'http_503', 'Dexto answered HTTP 503.'],
    ])('preserves workspace HTTP errors from a %s', async (_kind, body, code, message) => {
        const failingHost: CloudHost = {
            ...host,
            runtime: {
                ...host.runtime,
                fetch: async (input, init) => {
                    const request = new globalThis.Request(input, init);
                    if (request.url === MCP) {
                        const rpc = JSON.parse(await request.clone().text());
                        if (rpc.method === 'tools/call')
                            return new Response(body, {
                                status: 503,
                                headers: { 'Retry-After': '2' },
                            });
                    }
                    return host.runtime.fetch(request);
                },
            },
        };
        expect(
            await runCloud(failingHost, [
                'workspace',
                'call',
                'dexto_email_send',
                '--data',
                '{"to":"a@b.c"}',
                '--yes',
                '--json',
            ])
        ).toBe(1);
        expect(JSON.parse(stderr).error).toMatchObject({ api_code: code, message });
    });

    it('asks before a call that acts, and passes confirm once agreed', async () => {
        const args = ['workspace', 'call', 'dexto_email_send', '--data', '{"to":"a@b.c"}'];

        expect(await runCloud(host, args)).toBe(4);
        expect(calls.some((call) => call.method === 'tools/call')).toBe(false);
        expect(JSON.parse(stderr).error.fix).toBe(
            `dexto workspace call dexto_email_send --data '{"to":"a@b.c"}' --yes`
        );

        expect(await runCloud(host, [...args, '--yes'])).toBe(0);
        expect(calls.at(-1)).toEqual({
            method: 'tools/call',
            params: { name: 'dexto_email_send', arguments: { to: 'a@b.c', confirm: true } },
        });
        expect(JSON.parse(stdout.slice(stdout.indexOf('{')))).toEqual({ status: 'sent' });
    });

    it('refuses a JSON body passed as a positional and names --data, calling nothing', async () => {
        expect(
            await runCloud(host, [
                'workspace',
                'call',
                'dexto_drive',
                '{"action":"list"}',
                '--json',
            ])
        ).toBe(2);
        expect(JSON.parse(stderr).error).toMatchObject({
            code: 'usage',
            message: `Unexpected argument: {"action":"list"}. Pass the request body with --data '<json>'.`,
        });
        expect(calls.some((call) => call.method === 'tools/call')).toBe(false);

        stderr = '';
        calls.length = 0;
        expect(await runCloud(host, ['workspace', 'tools', 'extra', '--json'])).toBe(2);
        expect(JSON.parse(stderr).error.message).toBe(
            'Unexpected argument: extra. Usage: dexto workspace tools'
        );
        expect(calls).toHaveLength(0);
    });

    it('acts as a person only: an API key is told to sign in', async () => {
        // A saved sign-in comes before DEXTO_API_KEY, so only the key is left here.
        await dextoAccounts.forgetLogin(dir, 'default');
        environment.DEXTO_API_KEY = 'dxt_key';

        expect(await runCloud(host, ['workspace', 'tools'])).toBe(3);
        expect(JSON.parse(stderr).error.message).toContain("an API key can't use them");
        expect(calls).toHaveLength(0);
    });

    it('runs an app operation as dexto workspace <app> <operation> --field value', async () => {
        const code = await runCloud(host, ['workspace', 'email', 'send', '--to', 'a@b.c', '--yes']);

        expect(code).toBe(0);
        expect(calls.at(-1)).toEqual({
            method: 'tools/call',
            params: { name: 'dexto_email_send', arguments: { to: 'a@b.c', confirm: true } },
        });
    });

    it('answers an app it does not have with exit 2', async () => {
        expect(await runCloud(host, ['workspace', 'nope'])).toBe(2);
    });

    it('rejects invalid visibility before uploading', async () => {
        expect(
            await runCloud(host, ['publish', 'anything', '--visibility', 'team', '--yes', '--json'])
        ).toBe(2);
        expect(JSON.parse(stderr).error.message).toBe(
            '--visibility must be private, restricted, unlisted, or public.'
        );
        expect(uploads).toHaveLength(0);
        expect(calls).toHaveLength(0);
    });

    it('explains that --yes applies to the current invocation preview', async () => {
        expect(await runCloud(host, ['publish', '--help', '--json'])).toBe(0);
        expect(stdout).toContain('preview from this invocation');
    });

    it('shows the server address and action before confirmation without publishing when declined', async () => {
        const file = path.join(path.dirname(dir), 'preview.html');
        await writeFile(file, '<h1>hello</h1>');
        previewResponse = {
            action: 'update',
            siteId: 'c89f3559-e248-4ce2-a8f7-f357bcb885de',
            slug: 'server-slug',
            title: 'Existing',
            url: 'https://server-chosen.dexto.dev',
            visibility: 'private',
        };
        const questions: string[] = [];
        host = {
            ...host,
            runtime: {
                ...host.runtime,
                prompt: async (question) => {
                    questions.push(question);
                    return 'no';
                },
                stdoutIsTerminal: true,
            },
        };
        expect(await runCloud(host, ['publish', file])).toBe(4);
        expect(questions[0]).toContain('https://server-chosen.dexto.dev');
        expect(questions[0]).toMatch(/update/iu);
        expect(questions[0]).toContain('private');
        expect(uploads).toHaveLength(0);
        expect(calls.map((call) => call.params.name)).not.toContain('POST /v1/sites/publish');
        expect(calls.map((call) => call.params.name)).not.toContain('dexto_upload_prepare');
    });

    it('returns the server preview in JSON dry-run without publishing', async () => {
        const file = path.join(path.dirname(dir), 'preview.html');
        await writeFile(file, '<h1>hello</h1>');
        expect(await runCloud(host, ['publish', file, '--dry-run', '--json'])).toBe(0);
        expect(JSON.parse(stdout)).toMatchObject({
            action: 'create',
            url: 'https://server-chosen.dexto.dev',
            visibility: 'unlisted',
        });
        expect(uploads).toHaveLength(0);
        expect(calls.map((call) => call.params.name)).toEqual(['POST /v1/sites/publish/preview']);
        expect(calls[0]?.params.arguments).not.toHaveProperty('expectedSiteId');
        expect(calls[0]?.params.arguments).not.toHaveProperty('expectedVisibility');
    });

    it('returns a JSON confirmation refusal without writing an interactive prompt', async () => {
        const file = path.join(path.dirname(dir), 'preview.html');
        await writeFile(file, '<h1>hello</h1>');
        const prompt = vi.fn(async (question: string) => {
            host.runtime.writeError(question);
            return 'no';
        });
        host = { ...host, runtime: { ...host.runtime, prompt, stdoutIsTerminal: true } };
        expect(await runCloud(host, ['publish', file, '--json'])).toBe(4);
        expect(prompt).not.toHaveBeenCalled();
        const failure = JSON.parse(stderr).error;
        expect(failure.message).toContain('https://server-chosen.dexto.dev');
        expect(failure.fix).toContain('--yes');
        expect(uploads).toHaveLength(0);
    });

    it('reports a server preview refusal without prompting or publishing', async () => {
        const file = path.join(path.dirname(dir), 'preview.html');
        await writeFile(file, '<h1>hello</h1>');
        previewStatus = 409;
        previewResponse = { error: { code: 'conflict', message: 'That Site is unavailable.' } };
        const prompt = vi.fn(async () => 'yes');
        host = { ...host, runtime: { ...host.runtime, prompt, stdoutIsTerminal: true } };
        expect(await runCloud(host, ['publish', file, '--json'])).not.toBe(0);
        expect(stderr).toContain('That Site is unavailable.');
        expect(prompt).not.toHaveBeenCalled();
        expect(uploads).toHaveLength(0);
        expect(calls.map((call) => call.params.name)).toEqual(['POST /v1/sites/publish/preview']);
    });

    it('explains the server confirmation refusal before upload', async () => {
        const file = path.join(path.dirname(dir), 'private.html');
        await writeFile(file, '<h1>private</h1>');
        previewStatus = 409;
        previewResponse = {
            error: {
                code: 'needs_confirmation',
                message: 'Confirm the Site name "Team plan" before making it public.',
            },
        };
        expect(
            await runCloud(host, ['publish', file, '--visibility', 'public', '--yes', '--json'])
        ).toBe(4);
        const failure = JSON.parse(stderr).error;
        expect(failure.message).toContain('Team plan');
        expect(failure.message).toContain('--confirm-public');
        expect(failure.fix).toContain('--confirm-public');
        expect(uploads).toHaveLength(0);
        expect(calls.map((call) => call.params.name)).toEqual(['POST /v1/sites/publish/preview']);
    });

    it('gives confirmation guidance for the older conflict response before upload', async () => {
        const file = path.join(path.dirname(dir), 'private.html');
        await writeFile(file, '<h1>private</h1>');
        previewStatus = 409;
        previewResponse = {
            error: {
                code: 'conflict',
                message: 'Confirm the Site name "Team plan" before making it public.',
            },
        };
        expect(
            await runCloud(host, ['publish', file, '--visibility', 'public', '--yes', '--json'])
        ).toBe(1);
        const failure = JSON.parse(stderr).error;
        expect(failure.message).toContain('Team plan');
        expect(failure.message).toContain('--confirm-public');
        expect(uploads).toHaveLength(0);
        expect(calls.map((call) => call.params.name)).toEqual(['POST /v1/sites/publish/preview']);
    });

    it('sends the previewed visibility as a precondition and asks for fresh consent after a race', async () => {
        const file = path.join(path.dirname(dir), 'private.html');
        await writeFile(file, '<h1>private</h1>');
        previewResponse = {
            action: 'update',
            siteId: 'c89f3559-e248-4ce2-a8f7-f357bcb885de',
            slug: 'server-slug',
            title: 'Team plan',
            url: 'https://server-chosen.dexto.dev',
            visibility: 'private',
        };
        publishStatus = 409;
        publishResponse = {
            error: {
                code: 'needs_confirmation',
                message: 'The Site is public now, not private. Confirm publishing it as public.',
                details: {
                    reason: 'visibility_changed',
                    currentVisibility: 'public',
                    currentSiteId: 'c89f3559-e248-4ce2-a8f7-f357bcb885de',
                },
            },
        };
        expect(await runCloud(host, ['publish', file, '--yes', '--json'])).toBe(4);
        const publication = calls.find((call) => call.params.name === 'POST /v1/sites/publish');
        expect(publication?.params.arguments).toMatchObject({
            expectedVisibility: 'private',
            expectedSiteId: 'c89f3559-e248-4ce2-a8f7-f357bcb885de',
            slug: 'server-slug',
        });
        expect(publication?.params.arguments).not.toHaveProperty('expected_visibility');
        const failure = JSON.parse(stderr).error;
        expect(failure.message).toBe("The Site's visibility changed to public since the preview.");
        expect(failure.fix).toBe(`dexto publish ${file} --json`);
        expect(failure.details).toEqual({
            reason: 'visibility_changed',
            current_visibility: 'public',
            current_site_id: 'c89f3559-e248-4ce2-a8f7-f357bcb885de',
        });
        expect(stdout).toBe('');
    });

    it('reads the visibility-change server refusal with a null target', async () => {
        const file = path.join(path.dirname(dir), 'page.html');
        await writeFile(file, '<h1>hello</h1>');
        publishStatus = 409;
        const details = {
            reason: 'visibility_changed',
            currentVisibility: 'private',
            currentSiteId: null,
        };
        publishResponse = {
            error: {
                code: 'needs_confirmation',
                message: 'Generic refusal.',
                details,
                requestId: 'request-1',
                retryable: false,
            },
        };
        expect(await runCloud(host, ['publish', file, '--yes', '--json'])).toBe(4);
        const failure = JSON.parse(stderr).error;
        expect(failure.message).toBe("The Site's visibility changed to private since the preview.");
        expect(failure.details).toEqual(jsonKeys(details));
        expect(failure.fix).toBe(`dexto publish ${file} --json`);
        expect(stdout).toBe('');
    });

    it('prints the changed visibility and re-run command for a person', async () => {
        const file = path.join(path.dirname(dir), 'private.html');
        await writeFile(file, '<h1>private</h1>');
        previewResponse = {
            action: 'update',
            siteId: 'c89f3559-e248-4ce2-a8f7-f357bcb885de',
            slug: 'server-slug',
            title: 'Team plan',
            url: 'https://server-chosen.dexto.dev',
            visibility: 'private',
        };
        publishStatus = 409;
        publishResponse = {
            error: {
                code: 'needs_confirmation',
                message: 'Visibility mismatch.',
                details: {
                    reason: 'visibility_changed',
                    currentVisibility: 'public',
                    currentSiteId: 'c89f3559-e248-4ce2-a8f7-f357bcb885de',
                },
            },
        };

        expect(await runCloud(host, ['publish', file, '--yes', '--table'])).toBe(4);
        expect(stderr).toContain("The Site's visibility changed to public since the preview.");
        expect(stderr).toContain(`Run: dexto publish ${file} --table`);
        expect(stderr).not.toContain('currentSiteId');
        expect(stdout).toBe('');
    });

    it('preserves a target-change refusal and asks for a fresh preview', async () => {
        const file = path.join(path.dirname(dir), 'site.html');
        await writeFile(file, '<h1>hello</h1>');
        const details = {
            reason: 'site_changed',
            currentSiteId: 'c89f3559-e248-4ce2-a8f7-f357bcb885de',
            currentVisibility: 'unlisted',
        };
        publishStatus = 409;
        publishResponse = {
            error: {
                code: 'needs_confirmation',
                message: 'A generic refusal.',
                details,
            },
        };
        expect(await runCloud(host, ['publish', file, '--yes', '--json'])).toBe(4);
        const publication = calls.find((call) => call.params.name === 'POST /v1/sites/publish');
        expect(publication?.params.arguments).toMatchObject({
            slug: 'server-slug',
            expectedSiteId: null,
            expectedVisibility: 'unlisted',
        });
        const failure = JSON.parse(stderr).error;
        expect(failure.details).toEqual(jsonKeys(details));
        expect(failure.message).toContain(details.currentSiteId);
        expect(failure.message).toContain(details.currentVisibility);
        expect(failure.fix).toBe(`dexto publish ${file} --json`);
        expect(stdout).toBe('');
    });

    it('passes a restricted preview visibility through to the publish precondition', async () => {
        const file = path.join(path.dirname(dir), 'site.html');
        await writeFile(file, '<h1>hello</h1>');
        previewResponse = {
            action: 'update',
            siteId: 'c89f3559-e248-4ce2-a8f7-f357bcb885de',
            slug: 'server-slug',
            title: 'Existing',
            url: 'https://server-chosen.dexto.dev',
            visibility: 'restricted',
        };
        publishStatus = 409;
        publishResponse = {
            error: {
                code: 'needs_confirmation',
                message: 'Visibility mismatch.',
                details: {
                    reason: 'visibility_changed',
                    currentSiteId: 'c89f3559-e248-4ce2-a8f7-f357bcb885de',
                    currentVisibility: 'private',
                },
            },
        };

        expect(await runCloud(host, ['publish', file, '--yes', '--json'])).toBe(4);
        expect(calls.at(-1)?.params.arguments).toMatchObject({ expectedVisibility: 'restricted' });
        expect(JSON.parse(stderr).error.message).toContain('changed to private');
        expect(stdout).toBe('');
    });

    it('explains a Site created between the publish check and insert', async () => {
        const file = path.join(path.dirname(dir), 'site.html');
        await writeFile(file, '<h1>hello</h1>');
        publishStatus = 409;
        publishResponse = {
            error: {
                code: 'conflict',
                message:
                    'server-slug is taken by another Site. Choose another slug, or delete that Site first if it is yours.',
            },
        };

        expect(
            await runCloud(host, ['publish', file, '--visibility', 'public', '--yes', '--json'])
        ).toBe(1);
        const failure = JSON.parse(stderr).error;
        expect(failure.message).toBe(
            'A Site with that name was just created. Pick another name, or re-run to see a fresh preview.'
        );
        expect(failure.fix).toBe(`dexto publish ${file} --visibility public --json`);
        expect(calls.at(-1)?.params.arguments).toMatchObject({ expectedSiteId: null });
        expect(stdout).toBe('');
    });

    it('prints a plain re-run command after a concurrent Site create', async () => {
        const file = path.join(path.dirname(dir), 'site.html');
        await writeFile(file, '<h1>hello</h1>');
        publishStatus = 409;
        publishResponse = {
            error: {
                code: 'conflict',
                message:
                    'server-slug is taken by another Site. Choose another slug, or delete that Site first if it is yours.',
            },
        };

        expect(await runCloud(host, ['publish', file, '--yes', '--table'])).toBe(1);
        expect(stderr).toContain(
            'A Site with that name was just created. Pick another name, or re-run to see a fresh preview.'
        );
        expect(stderr).toContain(`Run: dexto publish ${file} --table`);
        expect(stdout).toBe('');
    });

    it('does not mistake an unrelated public Site conflict for a concurrent create', async () => {
        const file = path.join(path.dirname(dir), 'site.html');
        await writeFile(file, '<h1>hello</h1>');
        publishStatus = 409;
        publishResponse = {
            error: {
                code: 'conflict',
                message: 'Confirm the Site name "Team plan" before making it public.',
            },
        };

        expect(
            await runCloud(host, ['publish', file, '--visibility', 'public', '--yes', '--json'])
        ).toBe(1);
        expect(JSON.parse(stderr).error.message).toContain('--confirm-public');
        expect(stdout).toBe('');
    });

    it('keeps the preview account and project if the profile changes during confirmation', async () => {
        const file = path.join(path.dirname(dir), 'page.html');
        await writeFile(file, '<h1>hello</h1>');
        const resolve = host.resolveConnection;
        const profiles: (string | null)[] = [];
        let changed = false;
        host = {
            ...host,
            resolveConnection: async (overrides) => {
                profiles.push(overrides.profile);
                const connection = await resolve(overrides);
                return connection?.kind === 'oauth' && changed && overrides.profile === null
                    ? {
                          ...connection,
                          profile: 'other-profile',
                          cloudProject: 'other-project',
                          apiBaseUrl: 'https://other-api.invalid',
                          login: { ...connection.login, resource: 'https://other-app.invalid/mcp' },
                      }
                    : connection;
            },
            runtime: {
                ...host.runtime,
                prompt: async () => {
                    changed = true;
                    return 'yes';
                },
                stdoutIsTerminal: true,
            },
        };
        expect(await runCloud(host, ['publish', file, '--table'])).toBe(0);
        expect(profiles.length).toBeGreaterThan(1);
        expect(profiles[0]).toBeNull();
        expect(profiles.slice(1).every((profile) => profile === 'default')).toBe(true);
        expect(publishProject).toBe('project-1');
        expect(calls.map((call) => call.params.name)).toEqual([
            'POST /v1/sites/publish/preview',
            'dexto_upload_prepare',
            'POST /v1/sites/publish',
        ]);
        expect(uploads).toHaveLength(1);
    });

    it.each(['prompt', 'upload'] as const)(
        'refreshes the pinned sign-in when it expires during %s',
        async (expiresDuring) => {
            const file = path.join(path.dirname(dir), 'page.html');
            await writeFile(file, '<h1>hello</h1>');
            const resolve = host.resolveConnection;
            const before = await resolve({
                apiBaseUrl: null,
                apiKey: null,
                cloudProject: null,
                profile: null,
            });
            if (before?.kind !== 'oauth') throw new Error('Expected an OAuth sign-in.');
            const refreshed = `${before.token}-refreshed`;
            const fetch = host.runtime.fetch;
            const checked: boolean[] = [];
            let expired = false;
            host = {
                ...host,
                resolveConnection: async (overrides) => {
                    const current = await resolve(overrides);
                    if (current?.kind !== 'oauth' || !expired) return current;
                    return { ...current, token: refreshed };
                },
                runtime: {
                    ...host.runtime,
                    fetch: async (input, init) => {
                        const request = new globalThis.Request(input, init);
                        if (
                            expired &&
                            (request.url === MCP || request.url.endsWith('/v1/sites/publish'))
                        ) {
                            const isFresh =
                                request.headers.get('authorization') === `Bearer ${refreshed}`;
                            checked.push(isFresh);
                            if (!isFresh)
                                return Response.json(
                                    { error: { code: 'expired', message: 'Sign-in expired.' } },
                                    { status: 401 }
                                );
                        }
                        if (
                            expiresDuring === 'upload' &&
                            request.url.startsWith('https://upload.example/')
                        )
                            expired = true;
                        return await fetch(request);
                    },
                    prompt: async () => {
                        if (expiresDuring === 'prompt') expired = true;
                        return 'yes';
                    },
                    stdoutIsTerminal: true,
                },
            };

            expect(await runCloud(host, ['publish', file, '--table'])).toBe(0);
            expect(checked).toEqual(expiresDuring === 'prompt' ? [true, true] : [true]);
            expect(publishProject).toBe('project-1');
            expect(uploads).toHaveLength(1);
        }
    );

    it.each(['account', 'organization', 'project', 'server'] as const)(
        'refuses to publish when the refreshed %s changes',
        async (changedField) => {
            const file = path.join(path.dirname(dir), 'page.html');
            await writeFile(file, '<h1>hello</h1>');
            const resolve = host.resolveConnection;
            let changed = false;
            host = {
                ...host,
                resolveConnection: async (overrides) => {
                    const connection = await resolve(overrides);
                    if (connection?.kind !== 'oauth') return connection;
                    return {
                        ...connection,
                        cloudProject:
                            changed && changedField === 'project'
                                ? 'other-project'
                                : connection.cloudProject,
                        apiBaseUrl:
                            changed && changedField === 'server'
                                ? 'https://other-api.invalid'
                                : connection.apiBaseUrl,
                        login: {
                            ...connection.login,
                            signedInAs: {
                                account: {
                                    id:
                                        changed && changedField === 'account'
                                            ? 'other-account'
                                            : 'account-1',
                                    email: 'person@example.invalid',
                                    name: 'Person',
                                },
                                organization: {
                                    id:
                                        changed && changedField === 'organization'
                                            ? 'other-org'
                                            : 'org-1',
                                    name: 'Org',
                                    slug: 'org',
                                },
                            },
                        },
                    };
                },
                runtime: {
                    ...host.runtime,
                    prompt: async () => {
                        changed = true;
                        return 'yes';
                    },
                    stdoutIsTerminal: true,
                },
            };

            expect(await runCloud(host, ['publish', file, '--table'])).not.toBe(0);
            expect(stderr).toContain('changed during the command');
            expect(uploads).toHaveLength(0);
            expect(calls.map((call) => call.params.name)).toEqual([
                'POST /v1/sites/publish/preview',
            ]);
        }
    );

    it.each(['known before preview', 'learned on refresh'] as const)(
        'refuses promotion if the account %s changes during upload',
        async (identityTiming) => {
            const file = path.join(path.dirname(dir), 'page.html');
            await writeFile(file, '<h1>hello</h1>');
            const resolve = host.resolveConnection;
            const fetch = host.runtime.fetch;
            let changed = false;
            let confirmed = false;
            host = {
                ...host,
                resolveConnection: async (overrides) => {
                    const connection = await resolve(overrides);
                    if (connection?.kind !== 'oauth') return connection;
                    return {
                        ...connection,
                        login: {
                            ...connection.login,
                            signedInAs:
                                identityTiming === 'learned on refresh' && !confirmed
                                    ? null
                                    : {
                                          account: {
                                              id: changed ? 'other-account' : 'account-1',
                                              email: 'person@example.invalid',
                                              name: 'Person',
                                          },
                                          organization: { id: 'org-1', name: 'Org', slug: 'org' },
                                      },
                        },
                    };
                },
                runtime: {
                    ...host.runtime,
                    fetch: async (input, init) => {
                        const request = new globalThis.Request(input, init);
                        if (request.url.startsWith('https://upload.example/')) changed = true;
                        return await fetch(request);
                    },
                    prompt: async () => {
                        confirmed = true;
                        return 'yes';
                    },
                    stdoutIsTerminal: true,
                },
            };

            expect(await runCloud(host, ['publish', file, '--table'])).not.toBe(0);
            expect(stderr).toContain('changed during the command');
            expect(uploads).toHaveLength(1);
            expect(calls.map((call) => call.params.name)).not.toContain('POST /v1/sites/publish');
        }
    );

    it('keeps the pinned profile through a permission-grant retry', async () => {
        const file = path.join(path.dirname(dir), 'page.html');
        await writeFile(file, '<h1>hello</h1>');
        const resolve = host.resolveConnection;
        let granted = false;
        let switched = false;
        let grantProfile: string | null = null;
        host = {
            ...host,
            resolveConnection: async (overrides) => {
                const connection = await resolve(overrides);
                if (connection?.kind !== 'oauth') return connection;
                const other = switched && overrides.profile === null;
                return {
                    ...connection,
                    profile: other ? 'other-profile' : connection.profile,
                    cloudProject: other ? 'other-project' : connection.cloudProject,
                    login: {
                        ...connection.login,
                        savedAt: granted ? '2026-11-02T00:00:00.000Z' : connection.login.savedAt,
                        scopes: granted
                            ? connection.login.scopes
                            : connection.login.scopes.filter((scope) => scope !== 'sites:write'),
                        signedInAs: {
                            account: {
                                id: 'account-1',
                                email: 'person@example.invalid',
                                name: 'Person',
                            },
                            organization: { id: 'org-1', name: 'Org', slug: 'org' },
                        },
                    },
                };
            },
            signInForScopes: async (overrides) => {
                grantProfile = overrides.profile;
                granted = true;
                return true;
            },
            runtime: {
                ...host.runtime,
                prompt: async () => {
                    switched = true;
                    return 'yes';
                },
                stdoutIsTerminal: true,
            },
        };

        expect(await runCloud(host, ['publish', file, '--table'])).toBe(0);
        expect(grantProfile).toBe('default');
        expect(publishProject).toBe('project-1');
        expect(uploads).toHaveLength(1);
    });

    it.each(['different account', 'unknown account'] as const)(
        'refuses a permission-grant retry with %s',
        async (identity) => {
            const file = path.join(path.dirname(dir), 'page.html');
            await writeFile(file, '<h1>hello</h1>');
            const resolve = host.resolveConnection;
            let granted = false;
            host = {
                ...host,
                resolveConnection: async (overrides) => {
                    const connection = await resolve(overrides);
                    if (connection?.kind !== 'oauth') return connection;
                    return {
                        ...connection,
                        login: {
                            ...connection.login,
                            savedAt: granted
                                ? '2026-11-02T00:00:00.000Z'
                                : connection.login.savedAt,
                            scopes: granted
                                ? connection.login.scopes
                                : connection.login.scopes.filter(
                                      (scope) => scope !== 'sites:write'
                                  ),
                            signedInAs:
                                identity === 'unknown account'
                                    ? null
                                    : {
                                          account: {
                                              id: granted ? 'other-account' : 'account-1',
                                              email: 'person@example.invalid',
                                              name: 'Person',
                                          },
                                          organization: { id: 'org-1', name: 'Org', slug: 'org' },
                                      },
                        },
                    };
                },
                signInForScopes: async () => {
                    granted = true;
                    return true;
                },
                runtime: {
                    ...host.runtime,
                    prompt: async () => 'yes',
                    stdoutIsTerminal: true,
                },
            };

            expect(await runCloud(host, ['publish', file, '--table'])).not.toBe(0);
            expect(stderr).toContain('changed during the command');
            expect(calls).toHaveLength(0);
            expect(uploads).toHaveLength(0);
        }
    );

    it('accepts identity details added by a refresh of the same saved sign-in', async () => {
        const file = path.join(path.dirname(dir), 'page.html');
        await writeFile(file, '<h1>hello</h1>');
        const resolve = host.resolveConnection;
        let refreshed = false;
        host = {
            ...host,
            resolveConnection: async (overrides) => {
                const connection = await resolve(overrides);
                if (connection?.kind !== 'oauth' || !refreshed) return connection;
                return {
                    ...connection,
                    login: {
                        ...connection.login,
                        signedInAs: {
                            account: {
                                id: 'account-1',
                                email: 'person@example.invalid',
                                name: 'Person',
                            },
                            organization: { id: 'org-1', name: 'Org', slug: 'org' },
                        },
                    },
                };
            },
            runtime: {
                ...host.runtime,
                prompt: async () => {
                    refreshed = true;
                    return 'yes';
                },
                stdoutIsTerminal: true,
            },
        };

        expect(await runCloud(host, ['publish', file, '--table'])).toBe(0);
        expect(publishProject).toBe('project-1');
        expect(uploads).toHaveLength(1);
    });

    it('refuses an inconsistent preview before uploading', async () => {
        const file = path.join(path.dirname(dir), 'site.html');
        await writeFile(file, '<h1>hello</h1>');
        previewResponse = {
            action: 'update',
            siteId: null,
            slug: 'server-slug',
            title: 'Site',
            url: 'https://server-chosen.dexto.dev',
            visibility: 'private',
        };
        expect(await runCloud(host, ['publish', file, '--yes', '--json'])).not.toBe(0);
        expect(uploads).toHaveLength(0);
        expect(calls.map((call) => call.params.name)).toEqual(['POST /v1/sites/publish/preview']);
    });

    it('requires gateway access before uploading a Site', async () => {
        const login = await dextoAccounts.readLogin(dir, 'default');
        if (login?.kind !== 'oauth') throw new Error('Expected OAuth login.');
        await dextoAccounts.writeLogin(dir, 'default', { ...login, scopes: ['sites:write'] });
        expect(await runCloud(host, ['publish', 'anything', '--yes', '--json'])).toBe(3);
        expect(JSON.parse(stderr).error.message).toContain('cloud:write');
        expect(uploads).toHaveLength(0);
    });

    it('asks for both missing permissions before uploading', async () => {
        const login = await dextoAccounts.readLogin(dir, 'default');
        if (login?.kind !== 'oauth') throw new Error('Expected OAuth login.');
        await dextoAccounts.writeLogin(dir, 'default', { ...login, scopes: [] });
        expect(await runCloud(host, ['publish', 'anything', '--yes', '--json'])).toBe(3);
        const error = JSON.parse(stderr).error;
        expect(error.message).toContain('cloud:write');
        expect(error.message).toContain('sites:write');
        expect(uploads).toHaveLength(0);
    });

    it('requests both permissions in one interactive sign-in', async () => {
        const login = await dextoAccounts.readLogin(dir, 'default');
        if (login?.kind !== 'oauth') throw new Error('Expected OAuth login.');
        await dextoAccounts.writeLogin(dir, 'default', { ...login, scopes: [] });
        const granted: (readonly string[])[] = [];
        host = {
            ...host,
            runtime: { ...host.runtime, prompt: async () => 'yes', stdoutIsTerminal: true },
            signInForScopes: async (_overrides, scopes) => {
                granted.push(scopes);
                await dextoAccounts.writeLogin(dir, 'default', {
                    ...login,
                    scopes: ['sites:write', 'cloud:write'],
                });
                return true;
            },
        };
        const file = path.join(path.dirname(dir), 'interactive.html');
        await writeFile(file, '<h1>hello</h1>');
        expect(await runCloud(host, ['publish', file, '--table'])).toBe(0);
        expect(granted).toEqual([['sites:write', 'cloud:write']]);
    });

    it('creates a public Site without an extra confirmation flag', async () => {
        const file = path.join(path.dirname(dir), 'public.html');
        await writeFile(file, '<h1>public</h1>');
        expect(
            await runCloud(host, ['publish', file, '--visibility', 'public', '--yes', '--json'])
        ).toBe(0);
        expect(calls.at(-1)?.params.arguments).not.toHaveProperty('confirmPublicName');
        expect(JSON.parse(stdout).visibility).toBe('public');
    });

    it('reports the exact confirmation needed for an existing private Site', async () => {
        const file = path.join(path.dirname(dir), 'private.html');
        await writeFile(file, '<h1>private</h1>');
        publishStatus = 409;
        publishResponse = {
            error: {
                code: 'needs_confirmation',
                message: 'Confirm the Site name "Team plan" before making it public.',
            },
        };
        expect(
            await runCloud(host, ['publish', file, '--visibility', 'public', '--yes', '--json'])
        ).toBe(4);
        // JSON failures remain a single machine-readable document.
        const failure = JSON.parse(stderr);
        expect(failure.error.message).toContain('--confirm-public');
        expect(failure.error.message).toContain('Team plan');
        expect(calls.at(-1)?.params.name).toBe('POST /v1/sites/publish');
        expect(stdout).toBe('');
        stderr = '';
        expect(
            await runCloud(host, [
                'publish',
                file,
                '--visibility',
                'public',
                '--confirm-public',
                'Wrong',
                '--yes',
                '--json',
            ])
        ).toBe(4);
        expect(calls.at(-1)?.params.arguments).toMatchObject({ confirmPublicName: 'Wrong' });
        expect(JSON.parse(stderr).error.message).toContain('Team plan');
        expect(stdout).toBe('');
    });

    it('sends the explicit Site name to confirm a private-to-public change', async () => {
        const file = path.join(path.dirname(dir), 'private.html');
        await writeFile(file, '<h1>private</h1>');
        expect(
            await runCloud(host, [
                'publish',
                file,
                '--visibility',
                'public',
                '--confirm-public',
                'Team plan',
                '--yes',
                '--json',
            ])
        ).toBe(0);
        expect(calls.at(-1)?.params.arguments).toMatchObject({
            visibility: 'public',
            confirmPublicName: 'Team plan',
        });
    });

    it('requires a Cloud project before uploading', async () => {
        const login = await dextoAccounts.readLogin(dir, 'default');
        if (login?.kind !== 'oauth') throw new Error('Expected OAuth login.');
        await dextoAccounts.writeLogin(dir, 'default', { ...login, cloudProject: null });
        expect(await runCloud(host, ['publish', 'anything', '--yes', '--json'])).toBe(2);
        expect(JSON.parse(stderr).error.message).toContain('--project');
        expect(uploads).toHaveLength(0);
    });

    it('refuses malformed or mismatched publish results', async () => {
        const file = path.join(path.dirname(dir), 'page.html');
        await writeFile(file, '<h1>private</h1>');
        publishResponse = { created: true };
        expect(
            await runCloud(host, ['publish', file, '--visibility', 'private', '--yes', '--json'])
        ).not.toBe(0);
        expect(stdout).toBe('');
        stderr = '';
        publishResponse = {
            created: false,
            files: 1,
            homepage: 'index.html',
            site: { id: 'site-1', slug: 'page', title: 'Page' },
            url: 'https://page.example',
            visibility: 'public',
        };
        expect(
            await runCloud(host, ['publish', file, '--visibility', 'private', '--yes', '--json'])
        ).not.toBe(0);
        expect(stdout).toBe('');
    });

    it('keeps omitted visibility omitted and sends the selected project', async () => {
        const file = path.join(path.dirname(dir), 'page.html');
        await writeFile(file, '<h1>update</h1>');
        expect(await runCloud(host, ['publish', file, '--yes', '--json'])).toBe(0);
        expect(calls.at(-1)?.params.arguments).not.toHaveProperty('visibility');
        expect(publishProject).toBe('project-1');
        expect(calls.some((call) => call.method === 'tools/list')).toBe(false);
        expect(stderr).toBe('');
        expect(JSON.parse(stdout).visibility).toBe('unlisted');
    });

    it('reports the effective visibility of an existing Site when --yes is used', async () => {
        const file = path.join(path.dirname(dir), 'existing.html');
        await writeFile(file, '<h1>Existing</h1>');
        publishResponse = {
            created: false,
            files: 1,
            homepage: 'index.html',
            site: { id: 'site-1', slug: 'page', title: 'Page' },
            url: 'https://page.example',
            visibility: 'private',
        };
        expect(await runCloud(host, ['publish', file, '--yes', '--json'])).toBe(0);
        expect(stderr).toBe('');
        expect(JSON.parse(stdout).visibility).toBe('private');
        expect(calls.at(-1)?.params.arguments).not.toHaveProperty('visibility');
    });

    it('explains the default visibility before asking for publish consent', async () => {
        const file = path.join(path.dirname(dir), 'consent.html');
        await writeFile(file, '<h1>Consent</h1>');
        const questions: string[] = [];
        host = {
            ...host,
            runtime: {
                ...host.runtime,
                prompt: async (question) => {
                    questions.push(question);
                    return 'yes';
                },
            },
        };
        expect(await runCloud(host, ['publish', file, '--table'])).toBe(0);
        expect(questions).toHaveLength(1);
        expect(questions[0]).toContain('Create Server title');
        expect(questions[0]).toContain('unlisted');
        expect(questions[0]).toContain('anyone with the link can open it');
        expect(questions[0]).toContain('publishing decides again');
        expect(calls.at(-1)?.params.arguments).not.toHaveProperty('visibility');
    });

    it('passes private visibility to the Site publish operation', async () => {
        const file = path.join(path.dirname(dir), 'private.html');
        await writeFile(file, '<h1>private</h1>');
        expect(
            await runCloud(host, ['publish', file, '--visibility', 'private', '--yes', '--json'])
        ).toBe(0);
        expect(calls.at(-1)?.params.arguments).toMatchObject({ visibility: 'private' });
        expect(stdout).not.toContain('Anyone with the link can open it');
        expect(JSON.parse(stdout).visibility).toBe('private');
    });

    it('describes a private Site correctly in human output', async () => {
        const file = path.join(path.dirname(dir), 'private.html');
        await writeFile(file, '<h1>private</h1>');
        expect(
            await runCloud(host, ['publish', file, '--visibility', 'private', '--yes', '--table'])
        ).toBe(0);
        expect(stdout).not.toContain('Anyone with the link can open it');
        expect(stdout).toContain('Open it from Dexto as an organization member.');
    });

    it('passes restricted visibility and says who can open the Site', async () => {
        const file = path.join(path.dirname(dir), 'restricted.html');
        await writeFile(file, '<h1>restricted</h1>');
        expect(
            await runCloud(host, ['publish', file, '--visibility', 'restricted', '--yes', '--json'])
        ).toBe(0);
        expect(calls.at(-1)?.params.arguments).toMatchObject({ visibility: 'restricted' });
        expect(JSON.parse(stdout).visibility).toBe('restricted');
        expect(stderr).toBe('');
        stdout = '';
        expect(
            await runCloud(host, [
                'publish',
                file,
                '--visibility',
                'restricted',
                '--yes',
                '--table',
            ])
        ).toBe(0);
        expect(stdout).toContain(
            'Open it from Dexto; only you, Owners, Admins and people you share it with can.'
        );
        expect(stdout).not.toContain('Anyone with the link can open it');
    });

    it('publishes a folder as a zip, uploaded where Dexto says, once agreed', async () => {
        const folder = path.join(path.dirname(dir), 'hello');
        await mkdir(folder, { recursive: true });
        await writeFile(path.join(folder, 'index.html'), '<h1>hi</h1>');
        await writeFile(path.join(folder, 'style.css'), 'h1{}');
        await writeFile(path.join(folder, '.secret'), 'left out');

        expect(await runCloud(host, ['publish', folder])).toBe(4);
        expect(uploads).toHaveLength(0);
        stderr = '';

        const code = await runCloud(host, ['publish', folder, '--yes', '--table']);

        expect(code).toBe(0);
        expect(uploads).toHaveLength(1);
        expect(uploads[0]?.method).toBe('PUT');
        expect(new globalThis.TextDecoder().decode(uploads[0]?.bytes.slice(0, 2))).toBe('PK');
        expect(calls.at(-1)).toEqual({
            method: 'POST',
            params: {
                name: 'POST /v1/sites/publish',
                arguments: {
                    name: 'hello',
                    slug: 'server-slug',
                    expectedSiteId: null,
                    expectedVisibility: 'unlisted',
                    uploadPath: 'uploads/u1.zip',
                },
            },
        });
        expect(stdout).toContain(
            'Published hello at https://hello.dexto.page (2 files). Anyone with the link can open it.'
        );
        // Progress goes to stderr, a line per step, so stdout keeps only the result.
        expect(stderr).toMatch(
            /Packed 2 files into a \d+ B \.zip\.\nCreate Server title at https:\/\/server-chosen\.dexto\.dev \(unlisted: anyone with the link can open it\)\. Preview only; publishing decides again\.\nUploading \d+ B…\nPublishing hello…\nSite visibility: unlisted: anyone with the link can open it\.\n$/u
        );
    });

    describe('a workspace tool refusing a get, read or status command', () => {
        /** The host, its MCP answering every tool call with `answer` (a JSON-RPC error or a tool result). */
        async function refusingHost(answer: {
            error?: { code: number; message: string; data?: unknown };
            result?: unknown;
        }): Promise<CloudHost> {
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
                scopes: [
                    'apps:read',
                    'autobots:read',
                    'messages:read',
                    'notifications:read',
                    'sessions:read',
                    'sites:read',
                    'skills:read',
                ],
                savedAt: '2026-11-01T00:00:00.000Z',
                signedInAs: null,
                cloudProject: { id: 'project-1', name: 'Main' },
            });
            return {
                ...host,
                runtime: {
                    ...host.runtime,
                    fetch: async (input, init) => {
                        const request = new globalThis.Request(input, init);
                        if (request.url === MCP) {
                            const rpc = JSON.parse(await request.clone().text());
                            if (rpc.method === 'tools/call')
                                return Response.json({ jsonrpc: '2.0', id: rpc.id, ...answer });
                        }
                        // --project is checked against the sign-in's Cloud projects first.
                        if (new URL(request.url).pathname === '/v1/projects')
                            return Response.json({
                                object: 'list',
                                data: [
                                    {
                                        object: 'cloud_project',
                                        id: 'p 2',
                                        name: 'P 2',
                                        is_default: false,
                                    },
                                ],
                            });
                        return host.runtime.fetch(request);
                    },
                },
            };
        }

        const AN_ID = '0b6f8a52-1c3e-4d6f-9a2b-7c8d9e0f1a2b';

        it.each([
            {
                argv: ['apps', 'get', 'nope'],
                error: {
                    code: -32004,
                    message:
                        'Dexto App nope is not available. availableAppIds shows the first ones; call dexto_apps_list for the Apps.',
                    data: { kind: 'not_found' },
                },
                exit: 5,
                message:
                    'Dexto App nope is not available. availableAppIds shows the first ones; run dexto apps list for the Apps.',
                fix: 'dexto apps list',
            },
            {
                argv: ['channels', 'read', 'nope'],
                error: { code: -32602, message: 'Invalid dexto_channel_get input: Invalid UUID' },
                exit: 2,
                message: 'Invalid dexto channels read input: Invalid UUID',
                fix: 'dexto channels list',
            },
            {
                argv: ['autobots', 'get', 'nope'],
                error: {
                    code: -32602,
                    message: 'Invalid Dexto Autobot input.\n✖ Invalid UUID\n  → at autobotId',
                    data: { kind: 'invalid_arguments' },
                },
                exit: 2,
                message: 'Invalid Dexto Autobot input: Invalid UUID at autobotId',
                fix: 'dexto autobots list',
            },
            {
                // No `skills list` to suggest, so no fix: only the one-line message.
                argv: ['skills', 'get', 'nope-skill-xyz'],
                error: {
                    code: -32602,
                    message:
                        'Invalid Dexto Skill location.\n✖ Invalid UUID\n  → at location.skillId',
                    data: { kind: 'invalid_arguments' },
                },
                exit: 2,
                message: 'Invalid Dexto Skill location: Invalid UUID at location.skillId',
                fix: undefined,
            },
            {
                argv: ['chat', 'get', AN_ID],
                error: {
                    code: -32004,
                    message: 'Dexto session was not found.',
                    data: { kind: 'not_found' },
                },
                exit: 5,
                message: 'Dexto session was not found.',
                fix: 'dexto chat list',
            },
            {
                argv: ['notifications', 'get', AN_ID],
                error: {
                    code: -32004,
                    message: 'Dexto notification was not found.',
                    data: { kind: 'not_found' },
                },
                exit: 5,
                message: 'Dexto notification was not found.',
                fix: 'dexto notifications list',
            },
        ])(
            'dexto $argv.0 $argv.1 says it in one line of CLI words, with a fix',
            async ({ argv, error, exit, message, fix }) => {
                const refusing = await refusingHost({ error });
                expect(await runCloud(refusing, [...argv, '--json'])).toBe(exit);
                const reported = JSON.parse(stderr).error;
                expect(reported.message).toBe(message);
                expect(reported.fix).toBe(fix);
                expect(stdout).toBe('');
            }
        );

        it('lists in the project the command ran in', async () => {
            const refusing = await refusingHost({
                error: {
                    code: -32004,
                    message: 'Dexto session was not found.',
                    data: { kind: 'not_found' },
                },
            });
            expect(
                await runCloud(refusing, ['--project', 'p 2', 'chat', 'get', AN_ID, '--json'])
            ).toBe(5);
            expect(JSON.parse(stderr).error.fix).toBe("dexto --project 'p 2' chat list");
        });

        it("lists a nested thing under the get's own parent ids", async () => {
            const refusing = await refusingHost({
                error: {
                    code: -32004,
                    message: 'Record was not found.',
                    data: { kind: 'not_found' },
                },
            });
            expect(
                await runCloud(refusing, [
                    'workspace',
                    'sites',
                    'records',
                    'get',
                    AN_ID,
                    'signups',
                    '1d2e3f40-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
                    '--json',
                ])
            ).toBe(5);
            expect(JSON.parse(stderr).error.fix).toBe(
                `dexto workspace sites records list ${AN_ID} signups`
            );
        });

        it("rewrites a tool's own error result the same way", async () => {
            const refusing = await refusingHost({
                result: {
                    content: [{ type: 'text', text: 'not found' }],
                    isError: true,
                    structuredContent: {
                        status: 'not_found',
                        message: 'No such AutoBot.\nCheck dexto_autobots_list.',
                    },
                },
            });
            expect(await runCloud(refusing, ['autobots', 'get', 'nope', '--json'])).toBe(5);
            expect(JSON.parse(stderr).error).toMatchObject({
                code: 'not_found',
                message:
                    'No such AutoBot: Check dexto autobots list. List the AutoBots you hired to find its id.',
                fix: 'dexto autobots list',
            });
        });

        it('keeps the fix a refusal already has', async () => {
            const refusing = await refusingHost({
                error: {
                    code: -32004,
                    message: 'Needs confirmation.',
                    data: { kind: 'needs_confirmation' },
                },
            });
            expect(await runCloud(refusing, ['autobots', 'get', 'nope', '--json'])).toBe(4);
            expect(JSON.parse(stderr).error.fix).toBe('dexto autobots get nope --json --yes');
        });

        it('says it in one line in text mode too, with the fix to run', async () => {
            const refusing = await refusingHost({
                error: {
                    code: -32602,
                    message: 'Invalid Dexto Autobot input.\n✖ Invalid UUID\n  → at autobotId',
                    data: { kind: 'invalid_arguments' },
                },
            });
            expect(await runCloud(refusing, ['autobots', 'get', 'nope', '--table'])).toBe(2);
            expect(stderr).toBe(
                'Error: Invalid Dexto Autobot input: Invalid UUID at autobotId\nRun: dexto autobots list\n'
            );
        });
    });
});

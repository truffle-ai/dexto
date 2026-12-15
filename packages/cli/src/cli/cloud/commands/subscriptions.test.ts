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

const WINDOWS = [
    {
        kind: 'session',
        label: 'Session',
        usedPercent: 40,
        resetsAt: '2026-11-30T15:00:00.000Z',
        windowMinutes: 300,
    },
    {
        kind: 'weekly',
        label: 'Weekly',
        usedPercent: 75,
        resetsAt: '2026-12-04T00:00:00.000Z',
        windowMinutes: 10080,
    },
];
const workPro = {
    id: 'chatgpt_k3f9q2xa',
    product: 'chatgpt',
    name: 'Work Pro',
    badge: 'WP',
    enabled: true,
    status: 'connected',
    plan: 'ChatGPT Pro',
    organizationId: null,
    usage: { observedAt: '2026-11-30T12:00:00.000Z', windows: WINDOWS },
};
const teamMax = {
    id: 'claude_code_q8m2',
    product: 'claude',
    name: 'Team Max',
    badge: 'TM',
    enabled: false,
    status: 'needs_sign_in',
    plan: 'Claude Max',
    organizationId: 'org-1',
    usage: null,
};

const sidePro = { ...workPro, id: 'chatgpt_p2x7', name: 'Side Pro', badge: 'SP' };

describe('subscription accounts over the Dexto MCP', () => {
    let dir: string;
    let stdout: string;
    let stderr: string;
    let calls: { name: string; arguments: unknown }[];
    let replies: unknown[];
    let stdoutIsTerminal: boolean;
    let prompt: CloudRuntime['prompt'];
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
        return await runCloud(host, args);
    }

    const output = () => JSON.parse(stdout.trim().split('\n').at(-1) ?? '');

    beforeEach(async () => {
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-subscriptions-')), 'accounts');
        stdout = '';
        stderr = '';
        calls = [];
        replies = [];
        stdoutIsTerminal = false;
        prompt = null;
        await signIn(['models:read', 'models:write']);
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
                if (value instanceof OperationRefusal)
                    return Response.json({
                        jsonrpc: '2.0',
                        id: message.id,
                        error: { code: -32602, message: value.message, data: { kind: value.kind } },
                    });
                if (value instanceof Refusal)
                    return Response.json({
                        jsonrpc: '2.0',
                        id: message.id,
                        result: {
                            isError: true,
                            content: [{ type: 'text', text: value.message }],
                            structuredContent: {
                                status: value.status,
                                message: value.message,
                                ...(value.requiredScopes === undefined
                                    ? {}
                                    : { requiredScopes: value.requiredScopes }),
                            },
                        },
                    });
                return Response.json({
                    jsonrpc: '2.0',
                    id: message.id,
                    result: { content: [], structuredContent: value },
                });
            },
            get prompt() {
                return prompt;
            },
            readStdin: async () => '',
            runProcess: async () => ({ exitCode: 0, output: '' }),
            signal: new AbortController().signal,
            sleep: async () => undefined,
            get stdoutIsTerminal() {
                return stdoutIsTerminal;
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

    it('lists accounts as JSON with their badge, state and windows', async () => {
        replies = [{ accounts: [workPro, teamMax] }];
        expect(await cli('subscriptions', 'list', '--json'), stderr).toBe(0);
        expect(calls).toEqual([{ name: 'dexto_subscriptions_list', arguments: {} }]);
        expect(JSON.parse(stdout)).toEqual({
            data: jsonKeys([workPro, teamMax]),
            has_more: false,
            next_after: null,
        });
    });

    it('lists accounts as a table at a terminal, with the share of each window left', async () => {
        stdoutIsTerminal = true;
        replies = [{ accounts: [workPro, teamMax] }];
        expect(await cli('subscriptions', 'list'), stderr).toBe(0);
        const [header, work, team] = stdout.trim().split('\n');
        expect(header).toMatch(
            /^id\s+product\s+badge\s+name\s+on\s+status\s+plan\s+session\s+weekly/i
        );
        expect(work).toMatch(/chatgpt_k3f9q2xa\s+chatgpt\s+WP\s+Work Pro\s+yes\s+connected/);
        expect(work).toMatch(/60% left\s+25% left/);
        expect(team).toMatch(/claude_code_q8m2\s+claude\s+TM\s+Team Max\s+no\s+needs_sign_in/);
        stdout = '';
        replies = [{ accounts: [{ ...workPro, usage: { ...workPro.usage, stale: true } }] }];
        expect(await cli('subscriptions', 'list'), stderr).toBe(0);
        expect(stdout).toContain('60% left (stale)');
    });

    it("turns Cloud's request for the model permission into the sign-in that grants it", async () => {
        replies = [
            new Refusal('consent_required', 'The model permission is required.', ['models:read']),
        ];
        expect(await cli('subscriptions', 'list', '--json')).toBe(3);
        expect(JSON.parse(stderr).error.fix).toContain('--scope models:read');
    });

    describe('status', () => {
        const CHAT = '6f1c2b9e-3d4a-4f5b-8c7d-1e2f3a4b5c6d';
        const ready = {
            id: 'chatgpt_k3f9q2xa',
            product: 'chatgpt',
            name: 'Work Pro',
            badge: 'WP',
            enabled: true,
            state: 'ready',
            plan: 'ChatGPT Pro',
            windows: [],
            headroom: 25,
            bindingWindow: 'weekly',
            nextResetAt: null,
            observedAgeSeconds: 60,
            stale: false,
        };
        const limited = {
            ...ready,
            id: 'claude_code_q8m2',
            product: 'claude',
            name: 'Team Max',
            badge: 'TM',
            state: 'limited',
            plan: 'Claude Max',
            headroom: 0,
            bindingWindow: 'session',
            nextResetAt: '2026-12-07T15:00:00.000Z',
        };
        const forNewWork = [
            {
                product: 'chatgpt',
                sourceId: 'chatgpt_k3f9q2xa',
                reason: 'only_usable',
                stale: false,
                waitUntil: null,
            },
            {
                product: 'claude',
                sourceId: null,
                reason: 'all_limited',
                stale: false,
                waitUntil: '2026-12-07T15:00:00.000Z',
            },
        ];
        const setup = [{ feature: 'chatgpt', name: 'ChatGPT plan', state: 'connected' }];
        const statusReply = {
            asOf: '2026-12-07T12:00:00.000Z',
            accounts: [ready, limited],
            chat: null,
            forNewWork,
            setup,
        };
        const chatReply = {
            ...statusReply,
            chat: {
                sourceId: 'claude_code_q8m2',
                product: 'claude',
                why: null,
                alternatives: [],
                lastRun: {
                    sourceKind: 'subscription',
                    sourceId: 'chatgpt_k3f9q2xa',
                    fellBack: true,
                },
            },
        };

        it('prints each account and the pick for new work as JSON, sending no chat', async () => {
            replies = [statusReply];
            expect(await cli('subscriptions', 'status', '--json'), stderr).toBe(0);
            expect(calls).toEqual([{ name: 'dexto_accounts_status', arguments: {} }]);
            expect(output()).toEqual(jsonKeys(statusReply));
        });

        it.each([true, false])(
            'preserves invisible Unicode in account names (explicit JSON: %s)',
            async (explicitJson) => {
                const name = 'Work\u200b\u200fPro';
                replies = [{ ...statusReply, accounts: [{ ...ready, name }] }];
                expect(
                    await cli('subscriptions', 'status', ...(explicitJson ? ['--json'] : [])),
                    stderr
                ).toBe(0);
                expect(output().accounts[0].name).toBe(name);
                expect(stdout).not.toContain('\u200b');
                expect(stdout).not.toContain('\u200f');
            }
        );

        it("forwards --chat as the sessionId and keeps the last run's source", async () => {
            replies = [chatReply];
            expect(await cli('subscriptions', 'status', '--chat', CHAT, '--json'), stderr).toBe(0);
            expect(calls).toEqual([
                { name: 'dexto_accounts_status', arguments: { sessionId: CHAT } },
            ]);
            expect(output().chat.last_run).toEqual(jsonKeys(chatReply.chat.lastRun));
        });

        it('shows headroom, the account for new work and the last run at a terminal', async () => {
            stdoutIsTerminal = true;
            replies = [chatReply];
            expect(await cli('subscriptions', 'status', '--chat', CHAT), stderr).toBe(0);
            const lines = stdout.trim().split('\n');
            expect(lines[0]).toMatch(/^id\s+product\s+name\s+state\s+plan\s+headroom\s+resets/i);
            expect(lines[1]).toMatch(
                /chatgpt_k3f9q2xa\s+chatgpt\s+Work Pro\s+ready\s+ChatGPT Pro\s+25% left \(weekly\)\s+-/
            );
            expect(lines[2]).toMatch(
                /claude_code_q8m2\s+claude\s+Team Max\s+limited.*0% left \(session\)\s+2026-12-07T15:00:00.000Z/
            );
            expect(stdout).toContain('chatgpt: Work Pro (chatgpt_k3f9q2xa), only_usable');
            expect(stdout).toContain('claude: none, all_limited until 2026-12-07T15:00:00.000Z');
            expect(stdout).toContain(
                `Chat ${CHAT}: on Team Max (claude_code_q8m2); last run: subscription Work Pro (chatgpt_k3f9q2xa), fell back`
            );
        });

        it('refuses a --chat that is not a chat id before calling', async () => {
            expect(await cli('subscriptions', 'status', '--chat', 'not-a-chat', '--json')).toBe(2);
            expect(stderr).toContain('--chat');
            expect(calls).toEqual([]);
        });

        it("keeps Cloud's refusal of a chat that is not the person's", async () => {
            replies = [new OperationRefusal('not_found', 'Owned chat was not found.')];
            expect(await cli('subscriptions', 'status', '--chat', CHAT, '--json')).toBe(5);
            expect(JSON.parse(stderr).error.message).toContain('Owned chat was not found');
        });

        it('turns a missing model permission into the sign-in that grants it', async () => {
            replies = [
                new Refusal('consent_required', 'The model permission is required.', [
                    'models:read',
                ]),
            ];
            expect(await cli('subscriptions', 'status', '--json')).toBe(3);
            expect(JSON.parse(stderr).error.fix).toContain('--scope models:read');
        });
    });

    it('renames an account and prints it', async () => {
        replies = [{ account: { ...workPro, name: 'Side Pro', badge: 'SP' } }];
        expect(
            await cli('subscriptions', 'rename', 'chatgpt_k3f9q2xa', 'Side Pro', '--json'),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_subscription_update',
                arguments: { sourceId: 'chatgpt_k3f9q2xa', name: 'Side Pro' },
            },
        ]);
        expect(output()).toEqual(
            jsonKeys({ account: { ...workPro, name: 'Side Pro', badge: 'SP' } })
        );
    });

    it('turns an account off and on', async () => {
        replies = [{ account: { ...workPro, enabled: false } }, { account: workPro }];
        expect(await cli('subscriptions', 'off', 'chatgpt_k3f9q2xa', '--json'), stderr).toBe(0);
        expect(await cli('subscriptions', 'on', 'chatgpt_k3f9q2xa', '--json'), stderr).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_subscription_update',
                arguments: { sourceId: 'chatgpt_k3f9q2xa', enabled: false },
            },
            {
                name: 'dexto_subscription_update',
                arguments: { sourceId: 'chatgpt_k3f9q2xa', enabled: true },
            },
        ]);
    });

    it('shows a write with --dry-run and sends nothing', async () => {
        expect(
            await cli(
                'subscriptions',
                'rename',
                'chatgpt_k3f9q2xa',
                'Side Pro',
                '--dry-run',
                '--json'
            )
        ).toBe(0);
        expect(output()).toEqual({
            dry_run: true,
            tool: 'dexto_subscription_update',
            arguments: { sourceId: 'chatgpt_k3f9q2xa', name: 'Side Pro' },
        });
        expect(
            await cli('subscriptions', 'remove', 'chatgpt_k3f9q2xa', '--dry-run', '--json')
        ).toBe(0);
        expect(output()).toEqual({
            dry_run: true,
            tool: 'dexto_connection_disconnect',
            arguments: { name: 'chatgpt_k3f9q2xa' },
        });
        expect(calls).toEqual([]);
    });

    it('refuses an empty or too long name before calling', async () => {
        expect(await cli('subscriptions', 'rename', 'chatgpt_k3f9q2xa', '  ', '--json')).toBe(2);
        expect(
            await cli('subscriptions', 'rename', 'chatgpt_k3f9q2xa', 'x'.repeat(41), '--json')
        ).toBe(2);
        expect(await cli('subscriptions', 'add', 'chatgpt', '--json')).toBe(2);
        expect(stderr).toContain('--name');
        expect(
            await cli('subscriptions', 'add', 'chatgpt', '--name', 'Side', '--console', '--json')
        ).toBe(2);
        expect(stderr).toContain('--console is only for a Claude account');
        expect(calls).toEqual([]);
    });

    it("keeps the server's refusal of a name another account has, with a next command", async () => {
        replies = [
            new Refusal(
                'conflict',
                "Another of the person's accounts of this product already has that name."
            ),
        ];
        expect(await cli('subscriptions', 'rename', 'chatgpt_k3f9q2xa', 'Team Max', '--json')).toBe(
            1
        );
        const failure = JSON.parse(stderr);
        expect(failure.error.message).toContain('already has that name');
        expect(failure.error.fix).toBe('dexto subscriptions list');
    });

    it('answers an unknown account id as not found, with the list as the next command', async () => {
        replies = [new Refusal('not_found', 'Subscription account not found.')];
        expect(await cli('subscriptions', 'on', 'chatgpt_gone', '--json')).toBe(5);
        expect(JSON.parse(stderr).error.fix).toBe('dexto subscriptions list');
    });

    it('suggests no list for a failure that names no account', async () => {
        replies = [new Refusal('failed', 'Subscription accounts are unavailable.')];
        expect(await cli('subscriptions', 'list', '--json')).toBe(1);
        expect(JSON.parse(stderr).error.fix).toBeUndefined();
    });

    it('removes an account only with --yes', async () => {
        replies = [{ accounts: [workPro, teamMax] }];
        expect(await cli('subscriptions', 'remove', 'chatgpt_k3f9q2xa', '--json')).toBe(4);
        expect(JSON.parse(stderr).error.message).toContain('Work Pro');
        expect(calls).toEqual([{ name: 'dexto_subscriptions_list', arguments: {} }]);
        calls = [];
        replies = [
            { accounts: [workPro, teamMax] },
            {
                outcome: 'disconnected',
                name: 'chatgpt_k3f9q2xa',
                nextAction: 'dexto_connection_start',
            },
        ];
        expect(
            await cli('subscriptions', 'remove', 'chatgpt_k3f9q2xa', '--yes', '--json'),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            { name: 'dexto_subscriptions_list', arguments: {} },
            { name: 'dexto_connection_disconnect', arguments: { name: 'chatgpt_k3f9q2xa' } },
        ]);
        expect(output()).toMatchObject({ outcome: 'disconnected', name: 'chatgpt_k3f9q2xa' });
    });

    it('checks the account exists before asking to remove it, and names it', async () => {
        stdoutIsTerminal = true;
        const asked: string[] = [];
        prompt = async (question) => {
            asked.push(question);
            return 'n';
        };
        replies = [{ accounts: [workPro] }];
        expect(await cli('subscriptions', 'remove', 'claude_code_gone')).toBe(5);
        expect(asked).toEqual([]);
        replies = [{ accounts: [workPro] }];
        stderr = '';
        expect(await cli('subscriptions', 'remove', 'chatgpt_k3f9q2xa')).toBe(4);
        expect(asked).toHaveLength(1);
        expect(asked[0]).toContain('Work Pro');
        expect(stderr).toContain('Not done.');
        expect(stderr).not.toContain('dexto subscriptions list');
        expect(calls.map((call) => call.name)).toEqual([
            'dexto_subscriptions_list',
            'dexto_subscriptions_list',
        ]);
    });

    it('removes only a listed account id, never a product or connector name', async () => {
        for (const name of ['codex', 'claude', 'github']) {
            calls = [];
            stderr = '';
            replies = [{ accounts: [workPro, teamMax] }];
            expect(await cli('subscriptions', 'remove', name, '--yes', '--json')).toBe(5);
            expect(JSON.parse(stderr).error.fix).toBe('dexto subscriptions list');
            expect(calls).toEqual([{ name: 'dexto_subscriptions_list', arguments: {} }]);
        }
    });

    it('adds a named ChatGPT account through the Codex device sign-in', async () => {
        replies = [
            {
                outcome: 'started',
                provider: 'codex',
                attemptId: 'attempt-1',
                url: 'https://auth.openai.com/codex/device',
                code: 'ABCD-1234',
                expiresAt: new Date(Date.now() + 600_000).toISOString(),
                pollAfterSeconds: 1,
                nextAction: 'dexto_connection_wait',
            },
            {
                outcome: 'connected',
                connectionId: 'connection-1',
                alreadyConnected: false,
                name: 'codex',
                nextAction: null,
            },
            { accounts: [workPro, sidePro] },
        ];
        expect(
            await cli('subscriptions', 'add', 'chatgpt', '--name', 'Side Pro', '--json'),
            stderr
        ).toBe(0);
        expect(calls[0]).toEqual({
            name: 'dexto_connection_start',
            arguments: { provider: 'codex', account: { name: 'Side Pro' } },
        });
        expect(calls[1]).toMatchObject({
            name: 'dexto_connection_wait',
            arguments: { provider: 'codex', attemptId: 'attempt-1' },
        });
        expect(calls[2]).toEqual({ name: 'dexto_subscriptions_list', arguments: {} });
        expect(output()).toEqual(jsonKeys({ account: sidePro }));
    });

    it('says so when the ChatGPT login is already one of the accounts', async () => {
        replies = [
            {
                outcome: 'started',
                provider: 'codex',
                attemptId: 'attempt-1',
                url: 'https://auth.openai.com/codex/device',
                code: 'ABCD-1234',
                expiresAt: new Date(Date.now() + 600_000).toISOString(),
                pollAfterSeconds: 1,
                nextAction: 'dexto_connection_wait',
            },
            {
                outcome: 'connected',
                connectionId: 'connection-1',
                alreadyConnected: true,
                name: 'codex',
                nextAction: null,
            },
            { accounts: [workPro] },
        ];
        expect(
            await cli('subscriptions', 'add', 'chatgpt', '--name', 'Side Pro', '--json'),
            stderr
        ).toBe(0);
        expect(output()).toEqual({
            outcome: 'existing_account',
            message:
                'That chatgpt login is already one of your accounts: it is signed in again under its own name, and no account was added.',
            next_command: 'dexto subscriptions list',
        });
    });

    it('adds a named Claude account and returns the next command for its code', async () => {
        replies = [
            {
                outcome: 'started',
                provider: 'claude',
                attemptId: 'attempt-2',
                sessionId: '00000000-0000-4000-8000-000000000002',
                url: 'https://claude.ai/oauth/authorize',
                expiresAt: null,
                nextAction: 'dexto_connection_finish',
            },
        ];
        expect(
            await cli(
                'subscriptions',
                'add',
                'claude',
                '--name',
                'Team Max',
                '--no-wait',
                '--json'
            ),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_connection_start',
                arguments: { provider: 'claude', account: { name: 'Team Max' } },
            },
        ]);
        expect(output()).toMatchObject({ outcome: 'started', attempt_id: 'attempt-2' });
    });

    it('points a refused named Claude sign-in at dexto connect claude', async () => {
        replies = [
            new OperationRefusal(
                'invalid_arguments',
                'Naming the account is only supported for Codex sign-in for now.'
            ),
        ];
        expect(
            await cli('subscriptions', 'add', 'claude', '--name', 'Team Max', '--no-wait', '--json')
        ).toBe(2);
        expect(JSON.parse(stderr).error.fix).toBe('dexto connect claude');
        stderr = '';
        replies = [
            { accounts: [workPro, teamMax] },
            new OperationRefusal(
                'invalid_arguments',
                'Naming the account is only supported for Codex sign-in for now.'
            ),
        ];
        expect(
            await cli('subscriptions', 'sign-in', 'claude_code_q8m2', '--no-wait', '--json')
        ).toBe(2);
        expect(JSON.parse(stderr).error.fix).toBe('dexto connect claude');
    });

    it('suggests no Claude sign-in for a Claude failure that is not about the account', async () => {
        replies = [new Refusal('failed', 'Claude sign-in is unavailable right now.')];
        expect(
            await cli('subscriptions', 'add', 'claude', '--name', 'Team Max', '--no-wait', '--json')
        ).toBe(1);
        expect(JSON.parse(stderr).error.fix).toBeUndefined();
    });

    it('keeps the account when a warming Claude computer says to start again', async () => {
        replies = [
            {
                outcome: 'retry',
                sessionId: '00000000-0000-4000-8000-000000000003',
                retryAfterSeconds: 5,
                nextAction: 'dexto_connection_start',
            },
        ];
        expect(
            await cli('subscriptions', 'add', 'claude', '--name', 'Team Max', '--no-wait', '--json')
        ).toBe(0);
        expect(output().next_command).toBe(
            "dexto subscriptions add claude --name 'Team Max' --chat 00000000-0000-4000-8000-000000000003"
        );
    });

    it('signs an existing account in again by its id', async () => {
        replies = [
            { accounts: [workPro, teamMax] },
            {
                outcome: 'started',
                provider: 'codex',
                attemptId: 'attempt-3',
                url: 'https://auth.openai.com/codex/device',
                code: 'WXYZ-0000',
                expiresAt: new Date(Date.now() + 600_000).toISOString(),
                pollAfterSeconds: 1,
                nextAction: 'dexto_connection_wait',
            },
        ];
        expect(
            await cli('subscriptions', 'sign-in', 'chatgpt_k3f9q2xa', '--no-wait', '--json'),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            { name: 'dexto_subscriptions_list', arguments: {} },
            {
                name: 'dexto_connection_start',
                arguments: { provider: 'codex', account: { sourceId: 'chatgpt_k3f9q2xa' } },
            },
        ]);
    });

    it('answers signing in an unknown account id as not found', async () => {
        replies = [{ accounts: [workPro] }];
        expect(await cli('subscriptions', 'sign-in', 'claude_code_gone', '--json')).toBe(5);
        expect(calls).toHaveLength(1);
    });
});

class Refusal {
    constructor(
        readonly status: string,
        readonly message: string,
        readonly requiredScopes?: readonly string[]
    ) {}
}

/** A refusal as the Dexto MCP sends it: a JSON-RPC error whose data names its kind. */
class OperationRefusal {
    constructor(
        readonly kind: string,
        readonly message: string
    ) {}
}

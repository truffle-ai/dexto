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
const DASHBOARD_ONLY =
    'This approval can only be answered in the Dexto dashboard: open the chat there to answer it.';

const unusedSignIn = async (): Promise<never> => {
    throw new Error('These tests sign in with a saved login.');
};

/** What dexto_chat_approvals_list returns for chat-1: one Loop proposal, one spending call. */
const APPROVALS = [
    {
        answerable: true,
        approvalId: 'appr-loop',
        args: { name: 'Daily digest', schedule: '0 9 * * *' },
        approvalKey: null,
        message: 'Create a Loop',
        requestedAt: '2026-12-07T09:00:00.000Z',
        runId: 'run-1',
        toolName: 'dexto_loop_create',
        type: 'tool_confirmation',
    },
    {
        answerable: false,
        approvalId: 'appr-money',
        notAnswerableReason: DASHBOARD_ONLY,
        args: { amount: 20 },
        approvalKey: null,
        message: null,
        requestedAt: '2026-12-07T08:00:00.000Z',
        runId: 'run-1',
        toolName: 'dexto_credits_buy',
        type: 'tool_confirmation',
    },
];

describe('dexto chat approvals, approve and deny', () => {
    let dir: string;
    let stdout: string;
    let stderr: string;
    let questions: string[];
    let answer: string | null;
    let calls: { name: string; arguments: Record<string, unknown> }[];
    let host: CloudHost;

    /** The two tools as the server answers them: only the caller's own chat-1 exists. */
    const reply = (id: number, name: string, args: Record<string, unknown>) => {
        const refuse = (code: number, message: string, kind: string) => ({
            jsonrpc: '2.0',
            id,
            error: { code, message, data: { kind } },
        });
        const ok = (structuredContent: unknown) => ({
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: 'ok' }], structuredContent },
        });
        if (args.sessionId !== 'chat-1')
            return refuse(-32004, 'Dexto session was not found.', 'not_found');
        if (name === 'dexto_chat_approvals_list')
            return ok({ approvals: APPROVALS, sessionId: 'chat-1' });
        if (args.confirm !== true)
            return refuse(-32001, 'Confirm this call first.', 'needs_confirmation');
        return ok({
            approvalId: args.approvalId,
            nextAction: { arguments: { sessionId: 'chat-1' }, tool: 'dexto_chat_wait' },
            sessionId: 'chat-1',
            status: args.decision === 'approve' ? 'approved' : 'denied',
        });
    };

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

    const answers = () => calls.filter((call) => call.name === 'dexto_chat_approval_answer');

    beforeEach(async () => {
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-chat-approvals-')), 'accounts');
        stdout = '';
        stderr = '';
        questions = [];
        answer = null;
        calls = [];
        await signIn(['approvals:read', 'approvals:write']);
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
                calls.push({ name: message.params.name, arguments: message.params.arguments });
                return Response.json(
                    reply(message.id, message.params.name, message.params.arguments)
                );
            },
            get prompt() {
                if (answer === null) return null;
                const given = answer;
                return async (question: string) => {
                    questions.push(question);
                    return given;
                };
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

    it('lists the waiting approvals as JSON, with answerable and the reason when not', async () => {
        expect(await runCloud(host, ['chat', 'approvals', 'chat-1', '--json'])).toBe(0);
        expect(calls).toEqual([
            { name: 'dexto_chat_approvals_list', arguments: { sessionId: 'chat-1' } },
        ]);
        expect(JSON.parse(stdout)).toEqual({ approvals: APPROVALS, sessionId: 'chat-1' });
    });

    it('lists them as a table with tool, arguments and where to answer', async () => {
        expect(await runCloud(host, ['chat', 'approvals', 'chat-1', '--table'])).toBe(0);
        expect(stdout).toContain('appr-loop');
        expect(stdout).toContain('dexto_loop_create');
        expect(stdout).toContain('"Daily digest"');
        expect(stdout).toContain('This approval can only be answered in the Dexto dashboard');
    });

    it('needs approvals:read to list', async () => {
        await signIn(['sessions:read']);
        expect(await runCloud(host, ['chat', 'approvals', 'chat-1'])).toBe(3);
        expect(JSON.parse(stderr).error.fix).toContain('approvals:read');
        expect(calls).toEqual([]);
    });

    it('approves with --yes, sending confirm and the decision', async () => {
        expect(
            await runCloud(host, ['chat', 'approve', 'chat-1', 'appr-loop', '--yes', '--json'])
        ).toBe(0);
        expect(answers()).toEqual([
            {
                name: 'dexto_chat_approval_answer',
                arguments: {
                    sessionId: 'chat-1',
                    approvalId: 'appr-loop',
                    decision: 'approve',
                    confirm: true,
                },
            },
        ]);
        expect(JSON.parse(stdout)).toMatchObject({
            approvalId: 'appr-loop',
            sessionId: 'chat-1',
            status: 'approved',
        });
    });

    it('denies with --yes, forwarding the message', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'deny',
                'chat-1',
                'appr-loop',
                '--message',
                'Not this week.',
                '--yes',
                '--table',
            ])
        ).toBe(0);
        expect(answers()[0]?.arguments).toEqual({
            sessionId: 'chat-1',
            approvalId: 'appr-loop',
            decision: 'deny',
            message: 'Not this week.',
            confirm: true,
        });
        expect(stdout).toContain(
            'Denied appr-loop. Follow the chat with: dexto chat follow chat-1'
        );
    });

    it('refuses without --yes when it cannot ask, naming the call, and answers nothing', async () => {
        expect(await runCloud(host, ['chat', 'approve', 'chat-1', 'appr-loop'])).toBe(4);
        const { error } = JSON.parse(stderr);
        expect(error.code).toBe('needs_confirmation');
        expect(error.message).toContain('Approve dexto_loop_create {"name":"Daily digest"');
        expect(error.fix).toContain('--yes');
        expect(answers()).toEqual([]);
    });

    it('asks at a terminal and answers once agreed, or not at all when declined', async () => {
        answer = 'y';
        expect(await runCloud(host, ['chat', 'deny', 'chat-1', 'appr-loop', '--table'])).toBe(0);
        expect(questions[0]).toContain('Deny dexto_loop_create');
        expect(answers()).toHaveLength(1);

        answer = 'n';
        calls = [];
        expect(await runCloud(host, ['chat', 'approve', 'chat-1', 'appr-loop'])).toBe(4);
        expect(answers()).toEqual([]);
    });

    it("refuses an approval only the dashboard answers with the tool's reason, before asking", async () => {
        answer = 'y';
        expect(
            await runCloud(host, ['chat', 'approve', 'chat-1', 'appr-money', '--yes', '--json'])
        ).toBe(3);
        const { error } = JSON.parse(stderr);
        expect(error.code).toBe('not_available');
        expect(error.message).toBe(DASHBOARD_ONLY);
        expect(questions).toEqual([]);
        expect(answers()).toEqual([]);
    });

    it('fails clearly for an approval the chat is not waiting on, or a chat that is not yours', async () => {
        expect(await runCloud(host, ['chat', 'approve', 'chat-1', 'appr-gone', '--yes'])).toBe(5);
        expect(JSON.parse(stderr).error).toMatchObject({
            code: 'not_found',
            message: 'Chat chat-1 is not waiting on approval appr-gone.',
            fix: 'dexto chat approvals chat-1',
        });

        stderr = '';
        expect(await runCloud(host, ['chat', 'deny', 'teammate-chat', 'appr-loop', '--yes'])).toBe(
            5
        );
        expect(JSON.parse(stderr).error.code).toBe('not_found');
        expect(answers()).toEqual([]);
    });

    it('needs approvals:write before it reads or asks', async () => {
        await signIn(['approvals:read']);
        answer = 'y';
        expect(await runCloud(host, ['chat', 'approve', 'chat-1', 'appr-loop'])).toBe(3);
        expect(JSON.parse(stderr).error.fix).toContain('approvals:write');
        expect(questions).toEqual([]);
        expect(calls).toEqual([]);
    });

    it('shows the call with --dry-run, without asking or making it', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'deny',
                'chat-1',
                'appr-loop',
                '--message',
                'No.',
                '--dry-run',
            ])
        ).toBe(0);
        expect(JSON.parse(stdout)).toEqual({
            dryRun: true,
            tool: 'dexto_chat_approval_answer',
            arguments: {
                sessionId: 'chat-1',
                approvalId: 'appr-loop',
                decision: 'deny',
                message: 'No.',
            },
        });
        expect(calls).toEqual([]);
    });

    it('takes --message only when denying', async () => {
        expect(
            await runCloud(host, [
                'chat',
                'approve',
                'chat-1',
                'appr-loop',
                '--message',
                'ok',
                '--yes',
            ])
        ).toBe(2);
        expect(calls).toEqual([]);
    });
});

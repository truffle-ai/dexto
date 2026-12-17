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

const project = {
    id: 'p1',
    name: 'Billing',
    handle: 'billing',
    note: 'Invoices and refunds',
    address: 'truffle/billing',
    issueLink: 'https://app.dexto.ai/truffle/billing/issues/new',
};
const issue = {
    id: 'i1',
    number: 13,
    address: 'truffle/billing#13',
    title: 'Refund stuck',
    status: 'open',
    declineReason: null,
    visibility: 'organization',
    reporter: { id: 'u1', name: 'Ada' },
    filedVia: null,
    project: { id: 'p1', name: 'Billing', handle: 'billing' },
    waitingOn: 'project',
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
};
const detail = {
    ...issue,
    body: 'The refund has been pending for a week.',
    actions: {},
    comments: [
        {
            id: 'c1',
            side: 'project',
            author: { kind: 'user', id: 'u2', name: 'Grace' },
            body: 'Which invoice?',
            createdAt: '2026-12-01T10:00:00.000Z',
        },
    ],
    tasks: [],
    movedTo: null,
    references: [],
};
const LINK = 'https://app.dexto.ai/truffle/billing/issues/13';

/** A reply the fake MCP sends: a tool's structured result, or a JSON-RPC refusal. */
type Reply = { value: unknown } | { error: { code: number; message: string; data?: unknown } };
type Call = { name: string; arguments: Record<string, unknown>; requestId: string | null };

describe('dexto issues over the Dexto MCP', () => {
    let dir: string;
    let stdout: string;
    let stderr: string;
    let stdin: string;
    let calls: Call[];
    let replies: Reply[];
    let terminal: boolean;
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
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-issues-')), 'accounts');
        stdout = '';
        stderr = '';
        stdin = '';
        terminal = false;
        calls = [];
        replies = [];
        await signIn(['projects:read', 'projects:write']);
        const runtime: CloudRuntime = {
            color: false,
            environment: {},
            homeDirectory: os.tmpdir(),
            fetch: async (input, init) => {
                const request = new globalThis.Request(input, init);
                if (request.url !== MCP)
                    return Response.json({ resource: MCP, dexto_app_scopes: {} });
                const message = await request.json();
                calls.push({ ...message.params, requestId: request.headers.get('x-request-id') });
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

    it('lists the Projects that take issues', async () => {
        replies = [{ value: { projects: [project] } }];
        expect(await cli('issues', 'projects', '--yes'), stderr).toBe(0);
        expect(calls).toEqual([{ name: 'dexto_issue_projects', arguments: {}, requestId: null }]);
        expect(output()).toEqual({ data: [jsonKeys(project)], has_more: false, next_after: null });
    });

    it('shows where to file at a terminal', async () => {
        terminal = true;
        replies = [{ value: { projects: [project] } }];
        expect(await cli('issues', 'projects'), stderr).toBe(0);
        expect(stdout).toContain('truffle/billing');
        expect(stdout).toContain('Invoices and refunds');
    });

    it('lists the issues you filed, or a Project issues', async () => {
        replies = [
            { value: { issues: [issue], untrustedContent: true } },
            {
                value: {
                    issues: [issue],
                    project: { id: 'p1', name: 'Billing', accepting: true, note: null },
                    canTriage: false,
                    untrustedContent: true,
                },
            },
        ];
        expect(await cli('issues', 'list'), stderr).toBe(0);
        expect(output()).toEqual(
            jsonKeys({ data: [issue], has_more: false, next_after: null, untrustedContent: true })
        );
        stdout = '';
        expect(await cli('issues', 'list', '--in-project', 'truffle/billing'), stderr).toBe(0);
        expect(output()).toEqual(
            jsonKeys({
                data: [issue],
                has_more: false,
                next_after: null,
                project: { id: 'p1', name: 'Billing', accepting: true, note: null },
                canTriage: false,
                untrustedContent: true,
            })
        );
        expect(calls.map(({ name, arguments: args }) => ({ name, args }))).toEqual([
            { name: 'dexto_issue_list', args: {} },
            { name: 'dexto_issue_list', args: { project: 'truffle/billing' } },
        ]);
    });

    it('reads an issue with its thread', async () => {
        replies = [{ value: { issue: detail, link: LINK, untrustedContent: true } }];
        expect(await cli('issues', 'read', 'billing#13'), stderr).toBe(0);
        expect(calls).toEqual([
            { name: 'dexto_issue_read', arguments: { issue: 'billing#13' }, requestId: null },
        ]);
        expect(output()).toEqual(jsonKeys({ issue: detail, link: LINK, untrustedContent: true }));
    });

    it('reads the thread as text at a terminal', async () => {
        terminal = true;
        replies = [{ value: { issue: detail, link: LINK, untrustedContent: true } }];
        expect(await cli('issues', 'read', 'billing#13'), stderr).toBe(0);
        expect(stdout).toContain('truffle/billing#13');
        expect(stdout).toContain('Refund stuck');
        expect(stdout).toContain('The refund has been pending for a week.');
        expect(stdout).toContain('Grace');
        expect(stdout).toContain('Which invoice?');
        expect(stdout).toContain(LINK);
    });

    it('reports an issue it cannot see as not found', async () => {
        // A tool's own error comes back as an error result.
        const runtime = host.runtime;
        host = {
            ...host,
            runtime: {
                ...runtime,
                fetch: async (input, init) => {
                    const request = new globalThis.Request(input, init);
                    if (request.url !== MCP)
                        return Response.json({ resource: MCP, dexto_app_scopes: {} });
                    const message = await request.json();
                    return Response.json({
                        jsonrpc: '2.0',
                        id: message.id,
                        result: {
                            content: [{ type: 'text', text: 'No issue billing#99.' }],
                            structuredContent: {
                                status: 'not_found',
                                message: 'No issue billing#99.',
                            },
                            isError: true,
                        },
                    });
                },
            },
        };
        expect(await cli('issues', 'read', 'billing#99')).not.toBe(0);
        expect(JSON.parse(stderr).error).toMatchObject({ code: 'not_found' });
    });

    it('asks before filing, then files once agreed with one request id', async () => {
        expect(await cli('issues', 'create', 'truffle/billing', '--title', 'Refund stuck')).toBe(4);
        expect(calls).toEqual([]);
        replies = [{ value: { issue: detail, link: LINK, untrustedContent: true } }];
        expect(
            await cli(
                'issues',
                'create',
                'truffle/billing',
                '--title',
                'Refund stuck',
                '--body',
                'Pending a week.',
                '--project-only',
                '--yes'
            ),
            stderr
        ).toBe(0);
        const requestId = calls[0]?.requestId;
        expect(typeof requestId).toBe('string');
        expect(calls).toEqual([
            {
                name: 'dexto_issue_create',
                arguments: {
                    project: 'truffle/billing',
                    title: 'Refund stuck',
                    body: 'Pending a week.',
                    projectOnly: true,
                },
                requestId,
            },
        ]);
        expect(output()).toEqual(
            jsonKeys({
                issue: detail,
                link: LINK,
                untrustedContent: true,
                requestId,
            })
        );
        expect(stderr).toContain(`Request id: ${String(requestId)}`);
    });

    it('files again with the same --request-id so Dexto returns the first issue', async () => {
        const file = [
            'issues',
            'create',
            'billing',
            '--title',
            'Refund stuck',
            '--request-id',
            'r-1',
            '--yes',
        ];
        const filed = { issue: detail, link: LINK, untrustedContent: true };
        replies = [{ value: filed }, { value: filed }];
        expect(await cli(...file), stderr).toBe(0);
        stdout = '';
        expect(await cli(...file), stderr).toBe(0);
        expect(calls.map((call) => call.requestId)).toEqual(['r-1', 'r-1']);
        expect(calls[0]?.arguments).toEqual({
            project: 'billing',
            title: 'Refund stuck',
            body: '',
            projectOnly: false,
        });
    });

    it('reads the body from stdin for -, and shows the call without filing on --dry-run', async () => {
        stdin = 'From a pipe\n';
        expect(
            await cli(
                'issues',
                'create',
                'billing',
                '--title',
                'Refund stuck',
                '--body',
                '-',
                '--request-id',
                'r-2',
                '--dry-run'
            )
        ).toBe(0);
        expect(calls).toEqual([]);
        expect(output()).toEqual({
            dry_run: true,
            tool: 'dexto_issue_create',
            arguments: {
                project: 'billing',
                title: 'Refund stuck',
                body: 'From a pipe\n',
                projectOnly: false,
            },
            request_id: 'r-2',
        });
    });

    it('replies on an issue, reopening it when asked', async () => {
        expect(await cli('issues', 'comment', 'billing#13', 'Still broken.')).toBe(4);
        replies = [{ value: { issue: detail, untrustedContent: true } }];
        expect(
            await cli(
                'issues',
                'comment',
                'billing#13',
                'Still broken.',
                '--reopen',
                '--request-id',
                'r-3',
                '--yes'
            ),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_issue_comment',
                arguments: { issue: 'billing#13', body: 'Still broken.', reopen: true },
                requestId: 'r-3',
            },
        ]);
        expect(output()).toEqual(
            jsonKeys({ issue: detail, untrustedContent: true, requestId: 'r-3' })
        );
    });

    it('replies with stdin for -, and shows the call on --dry-run', async () => {
        stdin = 'Invoice 42.\n';
        expect(await cli('issues', 'comment', 'billing#13', '-', '--dry-run')).toBe(0);
        expect(calls).toEqual([]);
        expect(output()).toMatchObject({
            dry_run: true,
            tool: 'dexto_issue_comment',
            arguments: { issue: 'billing#13', body: 'Invoice 42.\n', reopen: false },
        });
    });

    it('checks the input and permission before calling', async () => {
        expect(await cli('issues', 'comment', 'billing#13', '   ', '--yes')).toBe(2);
        expect(await cli('issues', 'create', 'billing', '--yes')).toBe(2);
        expect(await cli('issues', 'create', 'billing', '--title', '  ', '--yes')).toBe(2);
        expect(
            await cli('issues', 'create', 'billing', '--title', 'T', '--request-id', 'a b', '--yes')
        ).toBe(2);
        await signIn(['projects:read']);
        expect(await cli('issues', 'create', 'billing', '--title', 'T', '--yes')).toBe(3);
        expect(stderr).toContain('projects:write');
        stderr = '';
        await signIn([]);
        expect(await cli('issues', 'list')).toBe(3);
        expect(stderr).toContain('projects:read');
        expect(calls).toEqual([]);
    });
});

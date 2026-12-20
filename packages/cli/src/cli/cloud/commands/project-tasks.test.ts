import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
const PROJECT_ID = '3f0c9a52-1b7e-4c1a-9d55-0a4f7e2b8c11';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** A reply the stubbed MCP sends as a JSON-RPC error instead of a result. */
class RpcError {
    constructor(readonly error: { code: number; message: string; data?: unknown }) {}
}

const unusedSignIn = async (): Promise<never> => {
    throw new Error('No sign-ins in tests');
};

describe('projects tasks over the Dexto MCP', () => {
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
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-project-tasks-')), 'accounts');
        stdout = '';
        stderr = '';
        calls = [];
        replies = [];
        await signIn(['projects:read', 'projects:write', 'automations:write', 'sessions:write']);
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

    const TASK_ID = '7b1e2d40-5c3a-4f8e-9a61-2d0c4b7e9f35';
    const task = {
        id: TASK_ID,
        identifier: 'TASK-7',
        title: 'Ship the bridge',
        stage: 'working',
        openAsk: null,
    };
    const filedAsk = {
        id: 'ask-1',
        taskId: TASK_ID,
        question: 'Merge now?',
        options: ['Merge now', 'Wait'],
        recommendedOption: 'Merge now',
        group: 'blocks_merge',
        context: null,
        section: null,
        createdAt: '2026-12-01T08:00:00.000Z',
    };
    const openAsk = {
        id: 'ask-1',
        question: 'Merge now?',
        options: ['Merge now', 'Wait'],
        state: 'open',
        answer: null,
    };

    it("lists a Project's tasks", async () => {
        replies = [{ tasks: [task], untrustedContent: true }];
        expect(await cli('projects', 'tasks', 'list', PROJECT_ID), stderr).toBe(0);
        expect(calls).toEqual([
            { name: 'dexto_project_tasks_list', arguments: { project: PROJECT_ID } },
        ]);
        expect(output()).toEqual({ data: [jsonKeys(task)], has_more: false, next_after: null });
    });

    it('shows a task with its answered ask', async () => {
        const answered = {
            ...openAsk,
            state: 'answered',
            answer: { kind: 'option', option: 'Wait', answeredAt: '2026-12-01T08:00:00.000Z' },
        };
        replies = [{ task, description: '', entries: [], verifications: [], asks: [answered] }];
        expect(await cli('projects', 'tasks', 'get', PROJECT_ID, TASK_ID), stderr).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_project_task_get',
                arguments: { project: PROJECT_ID, task: TASK_ID },
            },
        ]);
        expect(output().asks).toEqual(jsonKeys([answered]));
    });

    it('shows a task with an open worker ask', async () => {
        const workerAsk = {
            id: 'worker-ask',
            text: 'Can I proceed?',
            sessionId: 'session-1',
            decision: null,
        };
        replies = [
            {
                task: { ...task, openAsk: workerAsk },
                description: '',
                entries: [],
                verifications: [],
                asks: [],
            },
        ];
        expect(await cli('projects', 'tasks', 'get', PROJECT_ID, TASK_ID), stderr).toBe(0);
        expect(output().task.open_ask).toEqual(jsonKeys(workerAsk));
    });

    it.each([
        [['list', 'nope']],
        [['get', 'nope', TASK_ID]],
        [['ask', 'nope', TASK_ID]],
        [['request-service', 'nope', TASK_ID]],
        [['service-result', 'nope', TASK_ID, '5e2b7c10-3d4a-4f8e-9b61-7a0c4b7e9f35']],
        [['file', 'nope']],
        [['close', 'nope', TASK_ID]],
    ])('refuses a malformed Project before calling the server: %j', async (args) => {
        expect(await cli('projects', 'tasks', ...args)).toBe(2);
        expect(JSON.parse(stderr).error.code).toBe('invalid_input');
        expect(calls).toEqual([]);
    });

    it('checks the task id and the read permission before calling the server', async () => {
        expect(await cli('projects', 'tasks', 'get', PROJECT_ID, 'TASK-7')).toBe(2);
        expect(stderr).toContain('projects tasks list');
        await signIn(['sessions:read']);
        expect(await cli('projects', 'tasks', 'list', PROJECT_ID)).toBe(3);
        expect(stderr).toContain('--scope projects:read');
        expect(calls).toEqual([]);
    });

    it('files an ask with its request id, and returns that id to retry with', async () => {
        replies = [{ ask: filedAsk }];
        expect(
            await cli(
                'projects',
                'tasks',
                'ask',
                PROJECT_ID,
                TASK_ID,
                '--question',
                'Merge now?',
                '--option',
                'Merge now',
                '--option',
                'Wait',
                '--recommended',
                'Merge now',
                '--group',
                'blocks_merge',
                '--request-id',
                'req-1'
            ),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_project_task_ask',
                arguments: {
                    project: PROJECT_ID,
                    task: TASK_ID,
                    question: 'Merge now?',
                    options: ['Merge now', 'Wait'],
                    group: 'blocks_merge',
                    recommendedOption: 'Merge now',
                    requestId: 'req-1',
                },
            },
        ]);
        expect(output()).toEqual(jsonKeys({ ask: filedAsk, requestId: 'req-1' }));
    });

    it('makes a request id when none is given and previews with --dry-run', async () => {
        expect(
            await cli(
                'projects',
                'tasks',
                'ask',
                PROJECT_ID,
                TASK_ID,
                '--question',
                'Merge now?',
                '--option',
                'Merge now',
                '--option',
                'Wait',
                '--dry-run'
            ),
            stderr
        ).toBe(0);
        expect(calls).toEqual([]);
        const preview = output();
        expect(preview.tool).toBe('dexto_project_task_ask');
        expect(preview.arguments.group).toBe('decision');
        expect(preview.arguments.requestId).toMatch(/^[0-9a-f-]{36}$/u);
    });

    describe('App service requests', () => {
        const INSTALL_ID = 'a1a1a1a1-0000-4000-8000-000000000001';
        const DEPLOYMENT_ID = 'd1d1d1d1-0000-4000-8000-000000000001';
        const REQUEST_ID = '5e2b7c10-3d4a-4f8e-9b61-7a0c4b7e9f35';
        const request = (...extra: string[]) => [
            'projects',
            'tasks',
            'request-service',
            PROJECT_ID,
            TASK_ID,
            '--service',
            'writing.draft',
            '--install',
            INSTALL_ID,
            '--deployment',
            DEPLOYMENT_ID,
            ...extra,
        ];

        beforeEach(async () => {
            await signIn(['projects:read', 'projects:write', 'sessions:write', 'apps:read']);
        });

        it('requests a service with its input file, collection and request id', async () => {
            const file = path.join(path.dirname(dir), 'input.json');
            await writeFile(file, JSON.stringify({ topic: 'Launch' }));
            const accepted = { requestId: REQUEST_ID, taskId: TASK_ID, status: 'accepted' };
            replies = [accepted];
            expect(
                await cli(
                    ...request(
                        '--file',
                        file,
                        '--collection',
                        'dexto://acme/collections/drafts',
                        '--request-id',
                        REQUEST_ID.toUpperCase()
                    )
                ),
                stderr
            ).toBe(0);
            expect(calls).toEqual([
                {
                    name: 'dexto_project_service_request',
                    arguments: {
                        project: PROJECT_ID,
                        task: TASK_ID,
                        serviceId: 'writing.draft',
                        installId: INSTALL_ID,
                        deploymentId: DEPLOYMENT_ID,
                        input: { topic: 'Launch' },
                        collectionRef: 'dexto://acme/collections/drafts',
                        requestId: REQUEST_ID,
                    },
                },
            ]);
            expect(output()).toEqual(jsonKeys(accepted));
        });

        it('sends the exact delegated reference alongside the service and input', async () => {
            replies = [{ requestId: REQUEST_ID, taskId: TASK_ID, status: 'accepted' }];
            expect(
                await cli(
                    ...request(
                        '--operation',
                        'compose',
                        '--contract-version',
                        '2',
                        '--authority-revision',
                        '3',
                        '--request-id',
                        REQUEST_ID,
                        '--data',
                        '{}'
                    )
                ),
                stderr
            ).toBe(0);
            expect(calls).toEqual([
                {
                    name: 'dexto_project_service_request',
                    arguments: {
                        project: PROJECT_ID,
                        task: TASK_ID,
                        serviceId: 'writing.draft',
                        installId: INSTALL_ID,
                        deploymentId: DEPLOYMENT_ID,
                        input: {},
                        requestId: REQUEST_ID,
                        exportRef: {
                            operation: 'compose',
                            contractVersion: 2,
                            authorityRevision: 3,
                        },
                    },
                },
            ]);
        });

        it('pins a delegated operation and rejects incomplete selections before sending', async () => {
            const args = [
                '--operation',
                'compose',
                '--contract-version',
                '2',
                '--authority-revision',
                '0',
            ];
            expect(await cli(...request('--data', '{}', ...args, '--dry-run')), stderr).toBe(0);
            expect(output().arguments.exportRef).toEqual({
                operation: 'compose',
                contractVersion: 2,
                authorityRevision: 0,
            });
            for (const partial of [
                args.slice(2),
                args.slice(0, 4),
                args.slice(0, 2),
                ['--operation', '*', ...args.slice(2)],
                [...args.slice(0, 5), '-1'],
            ]) {
                expect(await cli(...request('--data', '{}', ...partial))).toBe(2);
            }
            expect(calls).toEqual([]);
        });

        it('makes a request id when none is given and previews with --dry-run', async () => {
            expect(await cli(...request('--data', '"Launch"', '--dry-run')), stderr).toBe(0);
            expect(calls).toEqual([]);
            const preview = output();
            expect(preview.tool).toBe('dexto_project_service_request');
            expect(preview.arguments.input).toBe('Launch');
            expect(preview.arguments).not.toHaveProperty('collectionRef');
            expect(preview.arguments.requestId).toMatch(UUID_PATTERN);
        });

        it('refuses a bad request before calling the server', async () => {
            expect(await cli(...request())).toBe(2);
            expect(stderr).toContain('--data or --file');
            expect(await cli(...request('--data', '{'))).toBe(2);
            expect(await cli(...request('--data', '{}', '--request-id', 'req-1'))).toBe(2);
            expect(
                await cli(
                    'projects',
                    'tasks',
                    'request-service',
                    PROJECT_ID,
                    TASK_ID,
                    '--data',
                    '{}'
                )
            ).toBe(2);
            await signIn(['projects:write', 'sessions:write']);
            expect(await cli(...request('--data', '{}'))).toBe(3);
            expect(stderr).toContain('apps:read');
            expect(calls).toEqual([]);
        });

        it("passes the server's refusal through", async () => {
            replies = [
                new RpcError({
                    code: -32602,
                    message: 'This request ID was accepted with different input.',
                    data: { kind: 'conflict' },
                }),
            ];
            expect(await cli(...request('--data', '{}', '--request-id', REQUEST_ID))).not.toBe(0);
            expect(stderr + stdout).toContain('accepted with different input');
            expect(calls).toHaveLength(1);
        });

        it('shows a ready result, and a pending or blocked one', async () => {
            const ready = {
                requestId: REQUEST_ID,
                taskId: TASK_ID,
                status: 'result_ready',
                appId: 'writer',
                installId: INSTALL_ID,
                ref: '/acme/apps/writer/records/drafts/1',
                value: { title: 'Launch' },
                text: 'Launch post',
                untrustedContent: true,
            };
            const result = ['projects', 'tasks', 'service-result', PROJECT_ID, TASK_ID, REQUEST_ID];
            replies = [ready];
            expect(await cli(...result), stderr).toBe(0);
            expect(calls).toEqual([
                {
                    name: 'dexto_project_service_review',
                    arguments: { project: PROJECT_ID, task: TASK_ID, requestId: REQUEST_ID },
                },
            ]);
            expect(output()).toEqual(jsonKeys(ready));
            for (const outcome of [
                { requestId: REQUEST_ID, taskId: TASK_ID, status: 'pending' },
                {
                    requestId: REQUEST_ID,
                    taskId: TASK_ID,
                    status: 'blocked',
                    reason: 'service_unavailable',
                },
            ]) {
                stdout = '';
                replies = [outcome];
                expect(await cli(...result), stderr).toBe(0);
                expect(output()).toEqual(jsonKeys(outcome));
            }
        });

        it('checks the request id and the read scopes before reading a result', async () => {
            const result = ['projects', 'tasks', 'service-result', PROJECT_ID, TASK_ID];
            expect(await cli(...result, 'req-1')).toBe(2);
            await signIn(['projects:read']);
            expect(await cli(...result, REQUEST_ID)).toBe(3);
            expect(stderr).toContain('apps:read');
            expect(calls).toEqual([]);
        });

        it('passes a request unknown on this task through as not found', async () => {
            replies = [
                new RpcError({
                    code: -32602,
                    message: 'Service request not found on this task.',
                    data: { kind: 'not_found' },
                }),
            ];
            expect(
                await cli('projects', 'tasks', 'service-result', PROJECT_ID, TASK_ID, REQUEST_ID)
            ).toBe(5);
            expect(stderr + stdout).toContain('Service request not found on this task.');
        });
    });

    it('refuses a bad ask before calling the server', async () => {
        const base = ['projects', 'tasks', 'ask', PROJECT_ID, TASK_ID, '--question', 'Q?'];
        expect(await cli(...base, '--option', 'Only')).toBe(2);
        expect(await cli(...base, '--option', 'A', '--option', 'B', '--recommended', 'C')).toBe(2);
        expect(await cli(...base, '--option', 'A', '--option', 'B', '--group', 'urgent')).toBe(2);
        expect(await cli('projects', 'tasks', 'ask', PROJECT_ID, TASK_ID, '--option', 'A')).toBe(2);
        await signIn(['projects:read']);
        expect(await cli(...base, '--option', 'A', '--option', 'B')).toBe(3);
        expect(stderr).toContain('projects:write');
        expect(calls).toEqual([]);
    });

    const filedTask = {
        id: TASK_ID,
        identifier: 'TASK-7',
        title: 'Ship the bridge',
        stage: 'up_next',
        externalRef: 'DEXTO-4375',
    };

    it('files a task by its ref, forwarding the title and description', async () => {
        replies = [{ task: filedTask, created: true }];
        expect(
            await cli(
                'projects',
                'tasks',
                'file',
                PROJECT_ID,
                '--ref',
                'DEXTO-4375',
                '--title',
                'Ship the bridge',
                '--description',
                'Why and how to verify.'
            ),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_project_task_file',
                arguments: {
                    project: PROJECT_ID,
                    externalRef: 'DEXTO-4375',
                    title: 'Ship the bridge',
                    description: 'Why and how to verify.',
                },
            },
        ]);
        expect(output()).toEqual(jsonKeys({ task: filedTask, created: true }));
    });

    it('files the same ref again without a description, returning the open task', async () => {
        replies = [{ task: { ...filedTask, title: 'Ship it' }, created: false }];
        const args = ['projects', 'tasks', 'file', PROJECT_ID, '--ref', 'DEXTO-4375'];
        expect(await cli(...args, '--title', 'Ship it'), stderr).toBe(0);
        expect(calls[0]?.arguments).toEqual({
            project: PROJECT_ID,
            externalRef: 'DEXTO-4375',
            title: 'Ship it',
        });
        expect(output().created).toBe(false);
    });

    it('refuses a file without its ref, title or write permission before calling the server', async () => {
        expect(await cli('projects', 'tasks', 'file', PROJECT_ID, '--title', 'T')).toBe(2);
        expect(await cli('projects', 'tasks', 'file', PROJECT_ID, '--ref', 'R')).toBe(2);
        await signIn(['projects:read']);
        expect(
            await cli('projects', 'tasks', 'file', PROJECT_ID, '--ref', 'R', '--title', 'T')
        ).toBe(3);
        expect(stderr).toContain('projects:write');
        expect(calls).toEqual([]);
    });

    it('closes a task with its reason', async () => {
        const cancelled = { ...filedTask, stage: 'cancelled' };
        replies = [{ task: cancelled }];
        expect(
            await cli(
                'projects',
                'tasks',
                'close',
                PROJECT_ID,
                TASK_ID,
                '--reason',
                'replaced by TASK-9'
            ),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_project_task_close',
                arguments: { project: PROJECT_ID, task: TASK_ID, reason: 'replaced by TASK-9' },
            },
        ]);
        expect(output()).toEqual(jsonKeys({ task: cancelled }));
    });

    it('previews file and close with --dry-run without calling the server', async () => {
        await signIn(['projects:read']);
        expect(
            await cli(
                'projects',
                'tasks',
                'file',
                PROJECT_ID,
                '--ref',
                'DEXTO-4375',
                '--title',
                'Ship the bridge',
                '--dry-run'
            ),
            stderr
        ).toBe(0);
        expect(output()).toEqual({
            dry_run: true,
            tool: 'dexto_project_task_file',
            arguments: { project: PROJECT_ID, externalRef: 'DEXTO-4375', title: 'Ship the bridge' },
        });
        stdout = '';
        expect(
            await cli(
                'projects',
                'tasks',
                'close',
                PROJECT_ID,
                TASK_ID,
                '--reason',
                'replaced by TASK-9',
                '--dry-run'
            ),
            stderr
        ).toBe(0);
        expect(output()).toEqual({
            dry_run: true,
            tool: 'dexto_project_task_close',
            arguments: { project: PROJECT_ID, task: TASK_ID, reason: 'replaced by TASK-9' },
        });
        expect(calls).toEqual([]);
    });

    it("passes the server's refusal of a shipped task through", async () => {
        replies = [
            new RpcError({
                code: -32004,
                message: 'This task is shipped or cancelled.',
                data: { kind: 'invalid_state' },
            }),
        ];
        expect(
            await cli('projects', 'tasks', 'close', PROJECT_ID, TASK_ID, '--reason', 'done')
        ).toBe(1);
        expect(stderr + stdout).toContain('This task is shipped or cancelled.');
        expect(calls).toHaveLength(1);
    });

    it('refuses a close without a task id, reason or write permission before calling the server', async () => {
        expect(await cli('projects', 'tasks', 'close', PROJECT_ID, 'TASK-7', '--reason', 'x')).toBe(
            2
        );
        expect(await cli('projects', 'tasks', 'close', PROJECT_ID, TASK_ID)).toBe(2);
        await signIn(['projects:read']);
        expect(await cli('projects', 'tasks', 'close', PROJECT_ID, TASK_ID, '--reason', 'x')).toBe(
            3
        );
        expect(stderr).toContain('projects:write');
        expect(calls).toEqual([]);
    });
});

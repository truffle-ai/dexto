import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dextoAccounts } from '@dexto/agent-management';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveConnection } from '../connection.js';
import { cloudCommands, CLOUD_GROUPS } from '../host.js';
import { runCloud, type CloudHost } from '../run.js';
import { jsonKeys } from '../output.js';
import type { CloudRuntime } from '../runtime.js';

const MCP = 'https://app.dexto.ai/mcp';
const PROJECT_ID = '3f0c9a52-1b7e-4c1a-9d55-0a4f7e2b8c11';
/** A reply the stubbed MCP sends as a JSON-RPC error instead of a result. */
class RpcError {
    constructor(readonly error: { code: number; message: string; data?: unknown }) {}
}

const unusedSignIn = async (): Promise<never> => {
    throw new Error('No sign-ins in tests');
};

const project = {
    id: PROJECT_ID,
    name: 'Roadmap',
    description: null,
    coordinator: { conversationSessionId: null, dailyChatCap: 10, startPolicy: 'start' },
    pinnedAt: null,
    updatedAt: '2026-11-10T00:00:00.000Z',
};

/** The same Project as the CLI prints it, with snake_case keys. */
const printedProject = {
    id: PROJECT_ID,
    name: 'Roadmap',
    description: null,
    coordinator: { conversation_session_id: null, daily_chat_cap: 10, start_policy: 'start' },
    pinned_at: null,
    updated_at: '2026-11-10T00:00:00.000Z',
};

describe('projects over the Dexto MCP', () => {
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
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-projects-')), 'accounts');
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

    it('provides copyable JSON examples for Project commands', async () => {
        const commands = host.commands.filter((command) => command.path[0] === 'projects');
        expect(commands.length).toBeGreaterThanOrEqual(10);
        for (const command of commands) {
            stdout = '';
            expect(await cli(...command.path, '--help')).toBe(0);
            const help = JSON.parse(stdout) as { examples?: string[] };
            expect(help.examples, command.path.join(' ')).toEqual(
                expect.arrayContaining([expect.stringMatching(/^dexto .+ --json$/u)])
            );
            for (const example of help.examples ?? []) {
                expect(example, command.path.join(' ')).not.toMatch(/<\w+>/u);
            }
        }
    });

    it('lists Projects with the filters it was given', async () => {
        replies = [{ projects: [project] }];
        expect(
            await cli('projects', 'list', '--query', 'road', '--imported-from', 'codex'),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            { name: 'dexto_projects_list', arguments: { query: 'road', importedFrom: 'codex' } },
        ]);
        expect(output()).toEqual({ data: [printedProject], has_more: false, next_after: null });
    });

    it('lists archived Projects with the other filters', async () => {
        replies = [{ projects: [project] }];
        expect(await cli('projects', 'list', '--archived', '--query', 'road'), stderr).toBe(0);
        expect(calls).toEqual([
            { name: 'dexto_projects_list', arguments: { query: 'road', archived: true } },
        ]);
        expect(output()).toEqual({ data: [jsonKeys(project)], has_more: false, next_after: null });
    });

    it('checks filters and the sign-in permission before calling the server', async () => {
        expect(await cli('projects', 'list', '--imported-from', 'cursor')).toBe(2);
        await signIn(['sessions:read']);
        expect(await cli('projects', 'list')).toBe(3);
        expect(stderr).toContain('--scope projects:read');
        expect(calls).toEqual([]);
    });

    it('shows one Project by id or link', async () => {
        replies = [{ project, folder: null, untrustedContent: true }];
        expect(await cli('projects', 'get', PROJECT_ID), stderr).toBe(0);
        expect(calls[0]).toEqual({ name: 'dexto_project_get', arguments: { project: PROJECT_ID } });
        expect(output().project.id).toBe(PROJECT_ID);
    });

    it('archives a Project with consent, and previews without changing it', async () => {
        expect(await cli('projects', 'archive', PROJECT_ID, '--dry-run'), stderr).toBe(0);
        expect(output()).toEqual({
            dry_run: true,
            tool: 'dexto_project_archive',
            arguments: { project: PROJECT_ID },
        });
        expect(await cli('projects', 'archive', PROJECT_ID)).toBe(4);
        expect(calls).toEqual([]);
        stdout = '';
        replies = [{ project: { ...project, archivedAt: '2026-11-27T00:00:00.000Z' } }];
        expect(await cli('projects', 'archive', PROJECT_ID, '--yes'), stderr).toBe(0);
        expect(calls).toEqual([
            { name: 'dexto_project_archive', arguments: { project: PROJECT_ID } },
        ]);
        expect(output()).toEqual({
            project: jsonKeys({ ...project, archivedAt: '2026-11-27T00:00:00.000Z' }),
        });
    });

    it('restores a Project by link after checking both write scopes', async () => {
        const link = `https://app.dexto.ai/desktop/apps/chat/projects/${PROJECT_ID}`;
        await signIn(['projects:write']);
        expect(await cli('projects', 'restore', link, '--yes')).toBe(3);
        expect(stderr).toContain('automations:write');
        expect(calls).toEqual([]);
        await signIn(['projects:write', 'automations:write']);
        expect(await cli('projects', 'restore', link)).toBe(4);
        expect(calls).toEqual([]);
        stdout = '';
        replies = [{ project: { ...project, archivedAt: null } }];
        expect(await cli('projects', 'restore', link, '--yes'), stderr).toBe(0);
        expect(calls).toEqual([{ name: 'dexto_project_restore', arguments: { project: link } }]);
        expect(output()).toEqual(jsonKeys({ project: { ...project, archivedAt: null } }));
    });

    it.each(['archive', 'restore'])(
        '%s refuses a malformed Project before calling',
        async (action) => {
            expect(await cli('projects', action, 'nope')).toBe(2);
            expect(JSON.parse(stderr).error.code).toBe('invalid_input');
            expect(calls).toEqual([]);
        }
    );

    it.each(['archive', 'restore'])(
        '%s requires both write scopes and supports dry-run',
        async (action) => {
            await signIn(['automations:write']);
            expect(await cli('projects', action, PROJECT_ID, '--yes')).toBe(3);
            expect(stderr).toContain('projects:write');
            expect(calls).toEqual([]);
            await signIn(['projects:write', 'automations:write']);
            stdout = '';
            expect(await cli('projects', action, PROJECT_ID, '--dry-run'), stderr).toBe(0);
            expect(output()).toEqual({
                dry_run: true,
                tool: `dexto_project_${action}`,
                arguments: { project: PROJECT_ID },
            });
            expect(calls).toEqual([]);
        }
    );

    it.each(['list', 'archive', 'restore'])(
        'documents %s output and examples in JSON help',
        async (action) => {
            expect(await runCloud(host, ['projects', action, '--help', '--json'])).toBe(0);
            expect(output().examples).toContain(
                `dexto projects ${action} ${action === 'list' ? '--archived' : '"$PROJECT" --yes'} --json`
            );
            expect(JSON.stringify(output().json_output.schema)).toContain('archived_at');
        }
    );

    it('asks before creating a Project and creates it with --yes', async () => {
        expect(await cli('projects', 'create', 'Roadmap')).toBe(4);
        expect(stderr).toContain('--yes');
        expect(calls).toEqual([]);
        replies = [{ project }];
        expect(
            await cli('projects', 'create', 'Roadmap', '--description', 'Plans', '--yes'),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_project_create',
                arguments: { name: 'Roadmap', description: 'Plans' },
            },
        ]);
        expect(output()).toEqual({ project: printedProject });
    });

    it('updates only the fields named, and refuses an empty or out-of-range update', async () => {
        expect(await cli('projects', 'update', PROJECT_ID, '--yes')).toBe(2);
        expect(await cli('projects', 'update', PROJECT_ID, '--daily-cap', '0', '--yes')).toBe(2);
        expect(await cli('projects', 'update', PROJECT_ID, '--pin', '--unpin', '--yes')).toBe(2);
        expect(calls).toEqual([]);
        replies = [{ project }];
        expect(
            await cli(
                'projects',
                'update',
                PROJECT_ID,
                '--start-policy',
                'propose',
                '--daily-cap',
                '5',
                '--clear-description',
                '--pin',
                '--yes'
            ),
            stderr
        ).toBe(0);
        expect(calls[0]).toEqual({
            name: 'dexto_project_update',
            arguments: {
                project: PROJECT_ID,
                coordinatorStartPolicy: 'propose',
                coordinatorDailyChatCap: 5,
                description: null,
                pinned: true,
            },
        });
    });

    it('says the handle a new Project got, which another Project may have pushed to -2', async () => {
        replies = [{ project: { ...project, handle: 'roadmap-2' } }];
        const terminal = { ...host, runtime: { ...host.runtime, stdoutIsTerminal: true } };
        expect(await runCloud(terminal, ['projects', 'create', 'Roadmap', '--yes']), stderr).toBe(
            0
        );
        expect(stdout).toContain(
            `Created Project Roadmap (${PROJECT_ID}), handle roadmap-2. Change it with dexto projects update ${PROJECT_ID} --handle NEW.`
        );
    });

    it('gives a Project a repository Environment only with computers:write and money consent', async () => {
        expect(
            await cli('projects', 'update', PROJECT_ID, '--repository', 'acme/web', '--yes')
        ).toBe(3);
        expect(await cli('projects', 'create', 'Web', '--repository', 'acme/web', '--yes')).toBe(3);
        expect(calls).toEqual([]);
        await signIn(['projects:read', 'projects:write', 'computers:write']);
        expect(await cli('projects', 'update', PROJECT_ID, '--repository', 'acme/web')).toBe(4);
        expect(calls).toEqual([]);
        replies = [{ project }, { project }];
        expect(
            await cli('projects', 'update', PROJECT_ID, '--repository', 'acme/web', '--yes'),
            stderr
        ).toBe(0);
        expect(
            await cli('projects', 'create', 'Web', '--repository', 'acme/web', '--yes'),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_project_update',
                arguments: { project: PROJECT_ID, repository: 'acme/web', confirm: true },
            },
            {
                name: 'dexto_project_create',
                arguments: { name: 'Web', repository: 'acme/web', confirm: true },
            },
        ]);
    });

    it("sets a Project's handle", async () => {
        replies = [{ project }];
        expect(
            await cli('projects', 'update', PROJECT_ID, '--handle', 'dexto-engineering', '--yes'),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_project_update',
                arguments: {
                    project: PROJECT_ID,
                    handle: 'dexto-engineering',
                },
            },
        ]);
    });

    it('deletes only with an explicit choice for its chats', async () => {
        expect(await cli('projects', 'delete', PROJECT_ID, '--yes')).toBe(2);
        expect(await cli('projects', 'delete', PROJECT_ID, '--chats', 'delete')).toBe(4);
        expect(calls).toEqual([]);
        replies = [{ project, chatDisposition: 'keep' }];
        expect(
            await cli('projects', 'delete', PROJECT_ID, '--chats', 'keep', '--yes'),
            stderr
        ).toBe(0);
        expect(calls[0]).toEqual({
            name: 'dexto_project_delete',
            arguments: { project: PROJECT_ID, chatDisposition: 'keep' },
        });
    });

    it('moves a chat into a Project, or out of it with --out', async () => {
        expect(await cli('projects', 'move', 'chat-1', '--yes')).toBe(2);
        expect(await cli('projects', 'move', 'chat-1', PROJECT_ID, '--out', '--yes')).toBe(2);
        replies = [
            { chat: { id: 'chat-1', project: PROJECT_ID, title: null } },
            { chat: { id: 'chat-1', project: null, title: null } },
        ];
        expect(await cli('projects', 'move', 'chat-1', PROJECT_ID, '--yes'), stderr).toBe(0);
        expect(await cli('projects', 'move', 'chat-1', '--out', '--yes'), stderr).toBe(0);
        expect(calls.map((call) => call.arguments)).toEqual([
            { chat: 'chat-1', project: PROJECT_ID },
            { chat: 'chat-1', project: null },
        ]);
    });

    it('starts a Project chat from a brief', async () => {
        const session = {
            id: 'chat-2',
            title: 'Fix it',
            url: 'https://app.dexto.ai/c/2',
            status: 'running',
        };
        replies = [{ session }];
        expect(
            await cli('projects', 'start', PROJECT_ID, 'Fix the bug', '--title', 'Fix it'),
            stderr
        ).toBe(0);
        expect(calls[0]).toEqual({
            name: 'dexto_project_chat_start',
            arguments: { project: PROJECT_ID, message: 'Fix the bug', title: 'Fix it' },
        });
        expect(output()).toEqual({ session });
    });

    it('exits 6 with the proposal when the Project only proposes chats', async () => {
        const proposal = { status: 'proposed', proposal: { message: 'Fix' }, nextAction: 'say so' };
        replies = [proposal];
        expect(await cli('projects', 'start', PROJECT_ID, 'Fix')).toBe(6);
        expect(output()).toEqual({
            status: 'proposed',
            proposal: { message: 'Fix' },
            next_action: 'say so',
        });
        expect(stderr + stdout).toContain('proposes chats first');
    });

    it("messages the Project's coordinator through its link, steering by default", async () => {
        expect(await cli('projects', 'run', PROJECT_ID, 'Plan the week')).toBe(4);
        expect(calls).toEqual([]);
        replies = [{ queued: true }, { queued: true }];
        expect(await cli('projects', 'run', PROJECT_ID, 'Plan the week', '--yes'), stderr).toBe(0);
        expect(
            await cli('projects', 'run', PROJECT_ID, 'After that', '--follow-up', '--yes'),
            stderr
        ).toBe(0);
        const link = `https://app.dexto.ai/desktop/apps/chat/projects/${PROJECT_ID}`;
        expect(calls.map((call) => call.arguments)).toEqual([
            { sessionId: link, message: 'Plan the week', queue: 'steer' },
            { sessionId: link, message: 'After that', queue: 'follow-up' },
        ]);
    });

    const recipe = {
        id: 'dreams',
        name: 'Dreams',
        description: "Reflect on the Project's recent work.",
        schedule: { cadence: 'daily', time: '03:00', timezone: 'UTC', type: 'recurring' },
    };

    it('lists Loop recipes with the automations:read permission', async () => {
        expect(await cli('projects', 'recipes')).toBe(3);
        expect(stderr).toContain('--scope automations:read');
        expect(calls).toEqual([]);
        await signIn(['automations:read']);
        replies = [{ recipes: [recipe] }];
        expect(await cli('projects', 'recipes'), stderr).toBe(0);
        expect(calls).toEqual([{ name: 'dexto_automation_recipes_list', arguments: {} }]);
        expect(output()).toEqual({ data: [recipe], has_more: false, next_after: null });
    });

    it('shows each recipe with its schedule as text', async () => {
        await signIn(['automations:read']);
        replies = [{ recipes: [recipe] }];
        expect(await runCloud(host, ['projects', 'recipes', '--table']), stderr).toBe(0);
        expect(stdout).toContain('dreams');
        expect(stdout).toContain('daily 03:00');
    });

    const automation = {
        id: 'loop-1',
        name: 'Dreams',
        enabled: true,
        nextRunAt: '2026-11-24T03:00:00.000Z',
        recipeId: 'dreams',
        chatProjectId: PROJECT_ID,
    };

    it('installs a recipe in a Project only with consent and automations:write', async () => {
        await signIn(['automations:write']);
        expect(await cli('projects', 'install-recipe', PROJECT_ID, 'dreams')).toBe(4);
        expect(stderr).toContain('--yes');
        await signIn(['automations:read']);
        expect(await cli('projects', 'install-recipe', PROJECT_ID, 'dreams', '--yes')).toBe(3);
        expect(stderr).toContain('--scope automations:write');
        expect(await cli('projects', 'install-recipe', PROJECT_ID, '--yes')).toBe(2);
        expect(calls).toEqual([]);
        await signIn(['automations:write']);
        replies = [{ automation }];
        expect(
            await cli(
                'projects',
                'install-recipe',
                PROJECT_ID,
                'dreams',
                '--timezone',
                'Asia/Kolkata',
                '--yes'
            ),
            stderr
        ).toBe(0);
        expect(calls).toEqual([
            {
                name: 'dexto_automation_recipe_install',
                arguments: {
                    recipeId: 'dreams',
                    scope: { type: 'project', chatProjectId: PROJECT_ID },
                    timezone: 'Asia/Kolkata',
                },
            },
        ]);
        expect(output()).toEqual({
            automation: {
                id: 'loop-1',
                name: 'Dreams',
                enabled: true,
                next_run_at: '2026-11-24T03:00:00.000Z',
                recipe_id: 'dreams',
                chat_project_id: PROJECT_ID,
            },
        });
    });

    it("defaults to this computer's time zone and reports a Loop the server left paused", async () => {
        await signIn(['automations:write']);
        const paused = { ...automation, enabled: false, nextRunAt: null };
        replies = [{ automation: paused }];
        expect(
            await runCloud(host, [
                'projects',
                'install-recipe',
                PROJECT_ID,
                'dreams',
                '--yes',
                '--table',
            ]),
            stderr
        ).toBe(0);
        expect(calls[0]?.arguments).toMatchObject({
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        expect(stdout).toContain('paused');
    });

    it('refuses a malformed Project id as invalid input, before calling Dexto', async () => {
        await signIn(['projects:read']);
        expect(await cli('projects', 'get', 'nope', '--json')).toBe(2);
        expect(JSON.parse(stderr).error).toMatchObject({ code: 'invalid_input' });
        expect(calls).toEqual([]);
    });

    it("takes the Project by its link and sends the recipe tool the Project's id", async () => {
        await signIn(['automations:write']);
        expect(
            await cli('projects', 'install-recipe', 'my-project', 'dreams', '--yes'),
            stderr
        ).toBe(2);
        expect(stderr).toContain("isn't a Project's id or link");
        expect(calls).toEqual([]);
        replies = [{ automation }];
        const link = `https://app.dexto.ai/desktop/apps/chat/projects/${PROJECT_ID.toUpperCase()}/`;
        expect(await cli('projects', 'install-recipe', link, 'dreams', '--yes'), stderr).toBe(0);
        expect(calls[0]?.arguments).toMatchObject({
            scope: { type: 'project', chatProjectId: PROJECT_ID },
        });
    });

    it("passes the server's refusal of an unknown recipe through as invalid input", async () => {
        await signIn(['automations:write']);
        replies = [
            new RpcError({
                code: -32602,
                message: 'Unknown Project Loop recipe.',
                data: { kind: 'invalid_arguments' },
            }),
        ];
        expect(await cli('projects', 'install-recipe', PROJECT_ID, 'nope', '--yes')).toBe(2);
        expect(stderr + stdout).toContain('Unknown Project Loop recipe.');
        expect(calls).toHaveLength(1);
    });

    describe('projects instructions set', () => {
        const FOLDER_ID = '9b1d2c3e-4f50-4a6b-8c7d-0e1f2a3b4c5d';
        const TEXT = '# Dexto engineering\n\nRun the checks before a PR.\n';
        const SHA = createHash('sha256').update(TEXT).digest('hex');
        const agentsFile = (overrides: Record<string, unknown> = {}) => ({
            id: 'a1a1a1a1-0000-4000-8000-000000000001',
            kind: 'file',
            name: 'AGENTS.md',
            parentId: FOLDER_ID,
            revision: 3,
            sha256: 'f'.repeat(64),
            size: 10,
            trashedAt: null,
            createdAt: '2026-11-01T00:00:00.000Z',
            ...overrides,
        });
        const projectRead = { project, files: { folderId: FOLDER_ID } };
        let file: string;

        beforeEach(async () => {
            await signIn(['projects:read', 'drive:read', 'drive:write']);
            file = path.join(path.dirname(dir), 'AGENTS.md');
            await writeFile(file, TEXT);
        });

        it("replaces the Project folder's AGENTS.md as a new version", async () => {
            const newer = agentsFile({
                id: 'a1a1a1a1-0000-4000-8000-000000000002',
                createdAt: '2026-11-05T00:00:00.000Z',
            });
            replies = [
                projectRead,
                {
                    items: [agentsFile({ name: 'notes.md' }), newer, agentsFile()],
                    nextOffset: null,
                },
                { item: agentsFile({ revision: 4, sha256: SHA }) },
            ];
            expect(
                await cli('projects', 'instructions', 'set', PROJECT_ID, '--file', file, '--yes'),
                stderr
            ).toBe(0);
            expect(calls.map((call) => call.name)).toEqual([
                'dexto_project_get',
                'dexto_drive',
                'dexto_drive',
            ]);
            expect(calls[0]?.arguments).toEqual({ project: PROJECT_ID });
            expect(calls[1]?.arguments).toEqual({ action: 'list', parentId: FOLDER_ID, offset: 0 });
            // The oldest AGENTS.md is the one Projects read, so that one gets the new version.
            expect(calls[2]?.arguments).toEqual({
                action: 'write',
                requestId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
                name: 'AGENTS.md',
                parentId: FOLDER_ID,
                targetId: agentsFile().id,
                expectedRevision: 3,
                mimeType: 'text/markdown',
                text: TEXT,
            });
            expect(output()).toMatchObject({
                status: 'updated',
                project: { id: PROJECT_ID, name: 'Roadmap' },
                file: { id: agentsFile().id, revision: 4 },
            });
        });

        it('creates AGENTS.md when the Project folder has none, reading stdin for -', async () => {
            host = { ...host, runtime: { ...host.runtime, readStdin: async () => TEXT } };
            replies = [
                projectRead,
                {
                    items: [agentsFile({ trashedAt: '2026-11-02T00:00:00.000Z' })],
                    nextOffset: null,
                },
                { item: agentsFile({ revision: 1 }) },
            ];
            expect(
                await cli('projects', 'instructions', 'set', PROJECT_ID, '--file', '-', '--yes'),
                stderr
            ).toBe(0);
            expect(calls[2]?.arguments).toMatchObject({
                action: 'write',
                name: 'AGENTS.md',
                parentId: FOLDER_ID,
                text: TEXT,
            });
            expect(calls[2]?.arguments).not.toHaveProperty('targetId');
            expect(output()).toMatchObject({ status: 'created' });
        });

        it('writes nothing when AGENTS.md already holds that text', async () => {
            replies = [projectRead, { items: [agentsFile({ sha256: SHA })], nextOffset: null }];
            expect(
                await cli('projects', 'instructions', 'set', PROJECT_ID, '--file', file, '--yes'),
                stderr
            ).toBe(0);
            expect(calls).toHaveLength(2);
            expect(output()).toMatchObject({ status: 'unchanged', file: { id: agentsFile().id } });
        });

        it('shows the write on a dry run without making it', async () => {
            replies = [projectRead, { items: [agentsFile()], nextOffset: null }];
            expect(
                await cli(
                    'projects',
                    'instructions',
                    'set',
                    PROJECT_ID,
                    '--file',
                    file,
                    '--dry-run'
                ),
                stderr
            ).toBe(0);
            expect(calls).toHaveLength(2);
            expect(output()).toMatchObject({
                dry_run: true,
                tool: 'dexto_drive',
                arguments: { action: 'write', targetId: agentsFile().id, expectedRevision: 3 },
            });
        });

        it('pages through a large Project folder', async () => {
            replies = [
                projectRead,
                { items: [], nextOffset: 200 },
                { items: [agentsFile({ sha256: SHA })], nextOffset: null },
            ];
            expect(
                await cli('projects', 'instructions', 'set', PROJECT_ID, '--file', file, '--yes'),
                stderr
            ).toBe(0);
            expect(calls[2]?.arguments).toEqual({
                action: 'list',
                parentId: FOLDER_ID,
                offset: 200,
            });
            expect(output()).toMatchObject({ status: 'unchanged' });
        });

        it("says why when the Project's folder is unavailable", async () => {
            replies = [
                {
                    project,
                    files: { folderId: null, unavailable: 'The Project folder is in the trash.' },
                },
            ];
            expect(
                await cli('projects', 'instructions', 'set', PROJECT_ID, '--file', file, '--yes')
            ).not.toBe(0);
            expect(stderr).toContain('The Project folder is in the trash.');
            expect(calls).toHaveLength(1);
        });

        it('refuses an empty file and a missing --file before calling Dexto', async () => {
            await writeFile(file, '  \n');
            expect(
                await cli('projects', 'instructions', 'set', PROJECT_ID, '--file', file, '--yes')
            ).toBe(2);
            expect(stderr).toContain('empty');
            stderr = '';
            expect(await cli('projects', 'instructions', 'set', PROJECT_ID, '--yes')).toBe(2);
            expect(stderr).toContain('--file');
            expect(calls).toEqual([]);
        });

        it('asks for the Drive permission it lacks before calling Dexto', async () => {
            await signIn(['projects:read']);
            expect(
                await cli('projects', 'instructions', 'set', PROJECT_ID, '--file', file, '--yes')
            ).not.toBe(0);
            expect(stderr).toContain('drive:write');
            expect(calls).toEqual([]);
        });
    });
});

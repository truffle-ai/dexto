import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandContext } from '../command.js';
import type { Connection } from '../connection.js';
import { createOutput } from '../output.js';
import { runCloud, type CloudHost } from '../run.js';
import type { CloudRuntime } from '../runtime.js';
import { postgresCommands } from './postgres.js';

const query = vi.hoisted(() => vi.fn());
const listTools = vi.hoisted(() => vi.fn());
vi.mock('./workspace.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./workspace.js')>()),
    queryWorkspaceTool: query,
    listWorkspaceTools: listTools,
}));

const RESOURCE = '7b0f3a4e-2a51-4f0e-9c1d-1c2b3d4e5f60';
const FUNCTION = '0c1d2e3f-4a5b-4c6d-8e7f-8a9b0c1d2e3f';

beforeEach(() => {
    query.mockReset();
    listTools.mockReset();
});

function command(name: string) {
    const found = postgresCommands.find((each) => each.path.join(' ') === name);
    if (found === undefined) throw new Error(`No command ${name}.`);
    return found;
}

function signedIn(scopes: string[], stdin = '') {
    const output = { record: vi.fn(), result: vi.fn() };
    const context = {
        connection: async () => ({ kind: 'oauth', login: { scopes } }),
        output,
        invocation: ['dexto'],
        overrides: { profile: null },
        runtime: { environment: {}, prompt: null, readStdin: async () => stdin },
    } as unknown as CommandContext;
    return { context, output };
}

function offers(name: string, level: string, confirm: boolean) {
    listTools.mockResolvedValue([
        {
            name,
            _meta: { 'dexto/level': level },
            inputSchema: { properties: confirm ? { confirm: {} } : {} },
        },
    ]);
}

describe('workspace postgres create', () => {
    it('creates the named database only after approval and prints the resource', async () => {
        const { context, output } = signedIn(['data_resources:write']);
        offers('dexto_postgres_create', 'act', false);
        await expect(
            command('workspace postgres create').run(context, {
                positionals: ['orders'],
                values: {},
            })
        ).rejects.toMatchObject({ kind: 'needs_confirmation' });
        expect(query).not.toHaveBeenCalled();
        const created = { id: RESOURCE, kind: 'postgres', name: 'orders' };
        query.mockResolvedValueOnce(created);
        await command('workspace postgres create').run(context, {
            positionals: ['orders'],
            values: { yes: true },
        });
        expect(query).toHaveBeenCalledWith(context, 'dexto_postgres_create', { name: 'orders' });
        expect(output.record).toHaveBeenCalledWith(created);
    });

    it('names the missing data_resources:write permission before calling Dexto', async () => {
        const { context } = signedIn(['functions:write']);
        await expect(
            command('workspace postgres create').run(context, {
                positionals: ['orders'],
                values: {},
            })
        ).rejects.toMatchObject({ kind: 'needs_permission', scopes: ['data_resources:write'] });
        expect(listTools).not.toHaveBeenCalled();
        expect(query).not.toHaveBeenCalled();
    });
});

describe('workspace postgres migrate', () => {
    it('sends the SQL file only after approval', async () => {
        const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'postgres-')), '001.sql');
        await writeFile(file, 'create table orders (id int primary key);\n');
        const { context, output } = signedIn(['data_resources:write']);
        offers('dexto_postgres_migrate', 'approve', true);
        const run = () =>
            command('workspace postgres migrate').run(context, {
                positionals: [RESOURCE, '001_orders', file],
                values: {},
            });
        await expect(run()).rejects.toMatchObject({ kind: 'needs_confirmation' });
        expect(query).not.toHaveBeenCalled();

        const receipt = { migrationId: '001_orders', status: 'applied' };
        query.mockResolvedValueOnce(receipt);
        await command('workspace postgres migrate').run(context, {
            positionals: [RESOURCE, '001_orders', file],
            values: { yes: true },
        });
        expect(query).toHaveBeenCalledWith(context, 'dexto_postgres_migrate', {
            resourceId: RESOURCE,
            migrationId: '001_orders',
            sql: 'create table orders (id int primary key);\n',
            confirm: true,
        });
        expect(output.record).toHaveBeenCalledWith(receipt);
    });

    it('reads the SQL from stdin for -', async () => {
        const { context } = signedIn(['data_resources:write'], 'select 1;');
        offers('dexto_postgres_migrate', 'approve', true);
        query.mockResolvedValueOnce({ status: 'applied' });
        await command('workspace postgres migrate').run(context, {
            positionals: [RESOURCE, '002', '-'],
            values: { yes: true },
        });
        expect(query).toHaveBeenCalledWith(
            context,
            'dexto_postgres_migrate',
            expect.objectContaining({ sql: 'select 1;' })
        );
    });

    it.each(['json', 'table'] as const)(
        'redacts migration SQL from %s dry-run output',
        async (format) => {
            const marker = 'MIGRATION_SENSITIVE_MARKER';
            const { context } = signedIn([], `select '${marker}';`);
            let stdout = '';
            const runtime = {
                ...context.runtime,
                prompt: async () => {
                    throw new Error('Dry run asked for approval');
                },
                writeOutput: (text: string) => {
                    stdout += text;
                },
                writeError: () => {},
            };
            const dryRunContext = { ...context, runtime, output: createOutput(runtime, format) };

            await command('workspace postgres migrate').run(dryRunContext, {
                positionals: [RESOURCE, '002', '-'],
                values: { 'dry-run': true },
            });

            expect(stdout).not.toContain(marker);
            expect(stdout).toMatch(/redacted/i);
            expect(listTools).not.toHaveBeenCalled();
            expect(query).not.toHaveBeenCalled();
        }
    );

    it('requires prior --yes before consuming migration stdin', async () => {
        const { context } = signedIn(['data_resources:write']);
        const readStdin = vi.fn(async () => 'select 1;');
        const prompt = vi.fn(async () => 'yes');
        const runtime = { ...context.runtime, prompt, readStdin };

        await expect(
            command('workspace postgres migrate').run(
                { ...context, runtime },
                { positionals: [RESOURCE, '002', '-'], values: {} }
            )
        ).rejects.toMatchObject({ kind: 'needs_confirmation' });
        expect(prompt).not.toHaveBeenCalled();
        expect(readStdin).not.toHaveBeenCalled();
        expect(query).not.toHaveBeenCalled();
    });

    it('checks the write scope before reading migration stdin', async () => {
        const { context } = signedIn([]);
        const readStdin = vi.fn(async () => 'select 1;');
        const runtime = { ...context.runtime, readStdin };

        await expect(
            command('workspace postgres migrate').run(
                { ...context, runtime },
                { positionals: [RESOURCE, '002', '-'], values: { yes: true } }
            )
        ).rejects.toMatchObject({ kind: 'needs_permission', scopes: ['data_resources:write'] });
        expect(readStdin).not.toHaveBeenCalled();
        expect(listTools).not.toHaveBeenCalled();
        expect(query).not.toHaveBeenCalled();
    });

    it.each(['yes', 'no'])(
        'identifies the file and digest in approval without printing SQL (%s)',
        async (answer) => {
            const sql = "select 'MIGRATION_PRIVATE_MARKER';";
            const file = path.join(
                await mkdtemp(path.join(os.tmpdir(), 'postgres-')),
                'review.sql'
            );
            await writeFile(file, sql);
            const { context } = signedIn(['data_resources:write']);
            const prompt = vi.fn(async (_question: string) => answer);
            const runtime = { ...context.runtime, prompt };
            offers('dexto_postgres_migrate', 'approve', true);
            query.mockResolvedValue({ status: 'applied' });
            const run = () =>
                command('workspace postgres migrate').run(
                    { ...context, runtime },
                    { positionals: [RESOURCE, '002', file], values: {} }
                );
            if (answer === 'yes') await run();
            else await expect(run()).rejects.toMatchObject({ kind: 'needs_confirmation' });

            const question = prompt.mock.calls[0]?.[0];
            expect(question).toContain(file);
            expect(question).toContain(createHash('sha256').update(sql).digest('hex'));
            expect(question).not.toContain('MIGRATION_PRIVATE_MARKER');
            if (answer === 'yes')
                expect(query).toHaveBeenCalledWith(
                    expect.anything(),
                    'dexto_postgres_migrate',
                    expect.objectContaining({ sql, confirm: true })
                );
            else expect(query).not.toHaveBeenCalled();
        }
    );

    it('grants a missing scope before reading stdin and permits a later confirmed retry', async () => {
        let scopes: string[] = [];
        const readStdin = vi.fn(async () => 'select 1;');
        const runtime = {
            color: false,
            environment: {},
            homeDirectory: os.tmpdir(),
            fetch: globalThis.fetch,
            prompt: vi.fn(async () => 'yes'),
            readStdin,
            runProcess: async () => ({ exitCode: 0, output: '' }),
            signal: new AbortController().signal,
            sleep: async () => undefined,
            stdoutIsTerminal: true,
            writeBytes: async () => undefined,
            writeError: () => {},
            writeOutput: () => {},
        } satisfies CloudRuntime;
        const resolveConnection = async () =>
            ({
                kind: 'oauth',
                profile: 'default',
                apiBaseUrl: 'https://example.test',
                cloudProject: null,
                login: {
                    scopes,
                    signedInAs: null,
                    savedAt: '2026-01-01',
                    appUrl: 'https://example.test',
                    resource: 'mcp',
                    tokenEndpoint: 'token',
                    clientId: 'cli',
                },
            }) as unknown as Connection;
        const grant = vi.fn<CloudHost['signInForScopes']>(
            async (_overrides, requested, confirm) => {
                if (!(await confirm(requested))) return false;
                scopes = [...requested];
                return true;
            }
        );
        const host = {
            commands: postgresCommands,
            groups: {},
            runtime,
            resolveConnection,
            signIn: async () => {
                throw new Error('Unexpected sign-in');
            },
            signInForScopes: grant,
        } satisfies CloudHost;
        offers('dexto_postgres_migrate', 'approve', true);
        query.mockResolvedValue({ status: 'applied' });
        const args = ['workspace', 'postgres', 'migrate', RESOURCE, '002', '-'];

        expect(await runCloud(host, args)).toBe(4);
        expect(grant).toHaveBeenCalledOnce();
        expect(readStdin).not.toHaveBeenCalled();
        expect(await runCloud(host, [...args, '--yes'])).toBe(0);
        expect(readStdin).toHaveBeenCalledOnce();
        expect(query).toHaveBeenCalledWith(
            expect.anything(),
            'dexto_postgres_migrate',
            expect.objectContaining({ sql: 'select 1;', confirm: true })
        );
    });

    it('rejects an API key without consuming migration stdin', async () => {
        const readStdin = vi.fn(async () => 'select 1;');
        let stderr = '';
        const runtime = {
            color: false,
            environment: {},
            homeDirectory: os.tmpdir(),
            fetch: globalThis.fetch,
            prompt: null,
            readStdin,
            runProcess: async () => ({ exitCode: 0, output: '' }),
            signal: new AbortController().signal,
            sleep: async () => undefined,
            stdoutIsTerminal: false,
            writeBytes: async () => undefined,
            writeError: (text: string) => {
                stderr += text;
            },
            writeOutput: () => {},
        } satisfies CloudRuntime;
        const host = {
            commands: postgresCommands,
            groups: {},
            runtime,
            resolveConnection: async () =>
                ({
                    kind: 'api_key',
                    profile: 'default',
                    apiBaseUrl: 'https://example.test',
                    cloudProject: null,
                }) as unknown as Connection,
            signIn: async () => {
                throw new Error('Unexpected sign-in');
            },
            signInForScopes: async () => false,
        } satisfies CloudHost;
        offers('dexto_postgres_migrate', 'approve', true);
        query.mockResolvedValue({ status: 'applied' });

        expect(
            await runCloud(host, [
                'workspace',
                'postgres',
                'migrate',
                RESOURCE,
                '002',
                '-',
                '--yes',
                '--json',
            ])
        ).toBe(3);
        expect(JSON.parse(stderr).error.code).toBe('needs_sign_in');
        expect(readStdin).not.toHaveBeenCalled();
        expect(listTools).not.toHaveBeenCalled();
        expect(query).not.toHaveBeenCalled();
    });

    it('refuses empty or unreadable SQL before sending anything', async () => {
        const { context } = signedIn(['data_resources:write'], '  \n');
        await expect(
            command('workspace postgres migrate').run(context, {
                positionals: [RESOURCE, '003', '-'],
                values: { yes: true },
            })
        ).rejects.toThrow('stdin has no SQL.');
        await expect(
            command('workspace postgres migrate').run(context, {
                positionals: [RESOURCE, '003', path.join(os.tmpdir(), 'missing-postgres.sql')],
                values: { yes: true },
            })
        ).rejects.toThrow(/^Cannot read /u);
        expect(listTools).not.toHaveBeenCalled();
    });
});

describe('workspace postgres grant', () => {
    it('grants the chosen access after approval', async () => {
        const { context, output } = signedIn(['data_resources:write']);
        offers('dexto_postgres_grant', 'approve', true);
        query.mockResolvedValueOnce({ access: 'read', status: 'granted' });
        await command('workspace postgres grant').run(context, {
            positionals: [RESOURCE, FUNCTION],
            values: { access: 'read', yes: true },
        });
        expect(query).toHaveBeenCalledWith(context, 'dexto_postgres_grant', {
            resourceId: RESOURCE,
            functionId: FUNCTION,
            access: 'read',
            confirm: true,
        });
        expect(output.record).toHaveBeenCalledWith({ access: 'read', status: 'granted' });
    });

    it('requires --access to be read or write', async () => {
        const { context } = signedIn(['data_resources:write']);
        const grant = command('workspace postgres grant');
        await expect(
            grant.run(context, { positionals: [RESOURCE, FUNCTION], values: { yes: true } })
        ).rejects.toThrow('--access is required.');
        await expect(
            grant.run(context, {
                positionals: [RESOURCE, FUNCTION],
                values: { access: 'admin', yes: true },
            })
        ).rejects.toThrow('--access must be one of: read, write.');
        expect(query).not.toHaveBeenCalled();
    });

    it('shows a dry run without signing in or sending anything', async () => {
        const { context, output } = signedIn([]);
        await command('workspace postgres grant').run(context, {
            positionals: [RESOURCE, FUNCTION],
            values: { access: 'write', 'dry-run': true },
        });
        expect(output.result).toHaveBeenCalledWith(
            expect.objectContaining({
                dryRun: true,
                tool: 'dexto_postgres_grant',
                arguments: { resourceId: RESOURCE, functionId: FUNCTION, access: 'write' },
            }),
            expect.any(String)
        );
        expect(listTools).not.toHaveBeenCalled();
    });
});

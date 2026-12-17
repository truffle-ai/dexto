import { createHash } from 'node:crypto';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MissingScopeFailure, type CommandContext } from '../command.js';
import type { Column } from '../output.js';
import { applicationCommands } from './applications.js';

const query = vi.hoisted(() => vi.fn());
const readResource = vi.hoisted(() => vi.fn());
const writeFile = vi.hoisted(() => vi.fn());
vi.mock('./workspace.js', () => ({
    queryWorkspaceTool: query,
    readWorkspaceResourceBytes: readResource,
}));
vi.mock('node:fs/promises', () => ({ writeFile }));

const [
    list,
    get,
    release,
    logs,
    variables,
    exportPlugin,
    source,
    operations,
    history,
    insights,
    usage,
] = applicationCommands;
const applicationId = '6f1f3c55-1e7a-4b8e-9d2b-3a1f5a6c7d80';
const deploymentId = '0b0e6a52-2c55-4c1d-8a43-2f3f7a9e1c11';
const application = {
    id: applicationId,
    slug: 'orders',
    title: 'Orders',
    status: 'ready',
    connectionId: `app-${applicationId}`,
    backend: { provider: 'aws', runtimeVariables: ['DATABASE_URL'] },
};
const deployment = {
    id: deploymentId,
    slug: 'orders',
    status: 'ready',
    endpointUrl: 'https://orders.example.dexto.app',
    createdAt: '2026-11-18T10:00:00.000Z',
    progress: { step: 'ready' },
};

function contextWith(scopes: readonly string[], json = true) {
    const output = { json, list: vi.fn(), record: vi.fn(), result: vi.fn() };
    const context = {
        connection: async () => ({ kind: 'oauth', login: { scopes } }),
        output,
        overrides: { profile: null },
        runtime: { environment: {}, prompt: null },
    } as unknown as CommandContext;
    return { context, output };
}

beforeEach(() => {
    query.mockReset();
    readResource.mockReset();
    writeFile.mockReset();
});

const archive = Buffer.from('PK\u0003\u0004retained source');
const recovered = {
    applicationId,
    deploymentId,
    sourceReleaseId: deploymentId,
    packageDigest: 'sha256:package',
    archiveDigest: createHash('sha256').update(archive).digest('hex'),
    sizeBytes: archive.byteLength,
    filename: `application-${applicationId}-release-${deploymentId}.zip`,
    artifactUri: 'artifact://session/account-org/artifact-1',
    nextAction: 'Materialize this private ZIP into a dedicated workspace directory.',
};
const SOURCE_SCOPES = ['applications:read', 'artifacts:read'];

describe('dexto applications source', () => {
    it('downloads the release source to --out, checked, and prints the tool result with its path', async () => {
        const { context, output } = contextWith(SOURCE_SCOPES);
        query.mockResolvedValueOnce(recovered);
        readResource.mockResolvedValueOnce(archive);
        await source?.run(context, { positionals: [deploymentId], values: { out: 'orders.zip' } });
        expect(query).toHaveBeenCalledWith(context, 'dexto_application_source_get', {
            deploymentId,
        });
        expect(readResource).toHaveBeenCalledWith(context, recovered.artifactUri);
        const out = path.resolve('orders.zip');
        expect(writeFile).toHaveBeenCalledWith(out, archive, { mode: 0o600 });
        expect(output.result).toHaveBeenCalledWith({ ...recovered, path: out }, expect.any(String));
    });

    it("saves to the tool's file name in this directory by default, and tells people where", async () => {
        const { context, output } = contextWith(SOURCE_SCOPES, false);
        query.mockResolvedValueOnce({ ...recovered, filename: `../${recovered.filename}` });
        readResource.mockResolvedValueOnce(archive);
        await source?.run(context, { positionals: [deploymentId], values: {} });
        const out = path.resolve(recovered.filename);
        expect(writeFile).toHaveBeenCalledWith(out, archive, { mode: 0o600 });
        expect(output.result.mock.calls[0]?.[1]).toBe(
            `Saved release ${deploymentId}'s source to ${out} (${archive.byteLength} bytes, sha256 ${recovered.archiveDigest}).`
        );
    });

    it('saves nothing when the download does not match the archive digest or size', async () => {
        const { context } = contextWith(SOURCE_SCOPES);
        for (const bytes of [Buffer.from('PK tampered'), archive.subarray(1)]) {
            query.mockResolvedValueOnce(recovered);
            readResource.mockResolvedValueOnce(bytes);
            await expect(
                source?.run(context, { positionals: [deploymentId], values: {} })
            ).rejects.toMatchObject({ kind: 'failed' });
        }
        expect(writeFile).not.toHaveBeenCalled();
    });

    it("passes the tool's refusal through, reading and saving nothing", async () => {
        const { context } = contextWith(SOURCE_SCOPES);
        const refusal = new Error('Retained Application source is unavailable.');
        query.mockRejectedValueOnce(refusal);
        await expect(
            source?.run(context, { positionals: [deploymentId], values: {} })
        ).rejects.toBe(refusal);
        expect(readResource).not.toHaveBeenCalled();
        expect(writeFile).not.toHaveBeenCalled();
    });

    it('asks for artifacts:read as well as applications:read before any call', async () => {
        const { context } = contextWith(['applications:read']);
        await expect(
            source?.run(context, { positionals: [deploymentId], values: {} })
        ).rejects.toMatchObject({ scopes: ['artifacts:read'] });
        await expect(source?.run(context, { positionals: [], values: {} })).rejects.toThrow(
            'deployment_id'
        );
        expect(query).not.toHaveBeenCalled();
    });
});

describe('dexto applications', () => {
    it('registers the reads, then the writes', () => {
        expect(applicationCommands.map((command) => command.path.join(' '))).toEqual([
            'applications list',
            'applications get',
            'applications release',
            'applications logs',
            'applications variables',
            'applications export-plugin',
            'applications source',
            'applications operations',
            'applications history',
            'applications insights',
            'applications usage',
            'applications create',
            'applications deploy',
            'applications rollback',
            'applications release delete',
            'applications suspend',
            'applications resume',
            'applications retire',
            'applications purge',
            'applications install',
        ]);
    });

    it('lists runtime variable names only, dropping any other field the server sends', async () => {
        const value = {
            configuration: { names: ['DATABASE_URL', 'STRIPE_KEY'], appliesOn: 'next-deployment' },
        };
        const json = contextWith(['applications:read']);
        query.mockResolvedValueOnce({
            configuration: { ...value.configuration, values: { STRIPE_KEY: 'sk_live_x' } },
            values: { STRIPE_KEY: 'sk_live_x' },
        });
        await variables?.run(json.context, { positionals: [applicationId], values: {} });
        expect(query).toHaveBeenCalledWith(json.context, 'dexto_application_variables_list', {
            applicationId,
        });
        expect(json.output.result).toHaveBeenCalledWith(value, expect.any(String));
        expect(JSON.stringify(json.output.result.mock.calls)).not.toContain('sk_live_x');

        const people = contextWith(['applications:read'], false);
        query.mockResolvedValueOnce(value);
        await variables?.run(people.context, { positionals: [applicationId], values: {} });
        expect(people.output.result).toHaveBeenCalledWith(
            value,
            'DATABASE_URL\nSTRIPE_KEY\nChanges apply on the next deployment.'
        );
        query.mockResolvedValueOnce({ configuration: { names: [], appliesOn: 'next-deployment' } });
        await variables?.run(people.context, { positionals: [applicationId], values: {} });
        expect(people.output.result).toHaveBeenLastCalledWith(
            expect.anything(),
            'No runtime variables.'
        );
    });

    it('prints the credential-free plugin files the server exports, whole as JSON', async () => {
        const value = {
            authentication: 'oauth2',
            files: [
                { path: 'plugin.json', content: '{\n  "name": "orders"\n}\n' },
                { path: 'mcp.json', content: '{\n  "mcpServers": {}\n}\n' },
                { path: 'skills/orders/SKILL.md', content: '# Orders\n' },
            ],
            publication: 'Export only; complete external submission and review separately.',
        };
        const json = contextWith(['applications:read']);
        query.mockResolvedValueOnce(value);
        await exportPlugin?.run(json.context, { positionals: [applicationId], values: {} });
        expect(query).toHaveBeenCalledTimes(1);
        expect(query).toHaveBeenCalledWith(json.context, 'dexto_application_plugin_export', {
            applicationId,
        });
        expect(json.output.result).toHaveBeenCalledWith(value, expect.any(String));

        const people = contextWith(['applications:read'], false);
        query.mockResolvedValueOnce(value);
        await exportPlugin?.run(people.context, { positionals: [applicationId], values: {} });
        expect(people.output.result).toHaveBeenCalledWith(
            value,
            [
                '==> plugin.json <==',
                '{\n  "name": "orders"\n}',
                '==> mcp.json <==',
                '{\n  "mcpServers": {}\n}',
                '==> skills/orders/SKILL.md <==',
                '# Orders',
                'Export only; complete external submission and review separately.',
            ].join('\n')
        );
    });

    it('lists with the list tool and prints the releases beside the list as JSON', async () => {
        const { context, output } = contextWith(['applications:read']);
        const value = { applications: [application], deployments: [deployment] };
        query.mockResolvedValueOnce(value);
        await list?.run(context, { positionals: [], values: {} });
        expect(query).toHaveBeenCalledWith(context, 'dexto_applications_list', {});
        expect(output.list).toHaveBeenCalledTimes(1);
        expect(output.list).toHaveBeenCalledWith(
            { data: [application], deployments: [deployment] },
            expect.any(Array)
        );
        expect(output.record).not.toHaveBeenCalled();
    });

    it('shows people one table of Applications and one of releases', async () => {
        const { context, output } = contextWith(['applications:read'], false);
        query.mockResolvedValueOnce({ applications: [application], deployments: [deployment] });
        await list?.run(context, { positionals: [], values: {} });
        expect(output.list).toHaveBeenNthCalledWith(
            1,
            { data: [application], deployments: [deployment] },
            expect.any(Array)
        );
        expect(output.list).toHaveBeenNthCalledWith(2, { data: [deployment] }, expect.any(Array));
        query.mockResolvedValueOnce({ applications: [], deployments: [] });
        await list?.run(context, { positionals: [], values: {} });
        expect(output.list).toHaveBeenCalledTimes(3);
    });

    it('gets one Application by its id', async () => {
        const { context, output } = contextWith(['applications:read']);
        query.mockResolvedValueOnce(application);
        await get?.run(context, { positionals: [applicationId], values: {} });
        expect(query).toHaveBeenCalledWith(context, 'dexto_application_get', { applicationId });
        expect(output.record).toHaveBeenCalledWith(application);
    });

    it('inspects one release by its deploymentId', async () => {
        const { context, output } = contextWith(['applications:read']);
        query.mockResolvedValueOnce(deployment);
        await release?.run(context, { positionals: [deploymentId], values: {} });
        expect(query).toHaveBeenCalledWith(context, 'dexto_application_release_get', {
            deploymentId,
        });
        expect(output.record).toHaveBeenCalledWith(deployment);
    });

    it('prints the release logs the server returns, and its whole response as JSON', async () => {
        const { context, output } = contextWith(['applications:read']);
        const value = {
            logs: 'Reservation unresolved; inspect this release.',
            status: 'uncertain',
        };
        query.mockResolvedValueOnce(value);
        await logs?.run(context, { positionals: [deploymentId], values: {} });
        expect(query).toHaveBeenCalledWith(context, 'dexto_application_logs', { deploymentId });
        expect(output.result).toHaveBeenCalledWith(value, value.logs);
    });

    it('needs an id before calling', async () => {
        const { context } = contextWith(['applications:read']);
        await expect(get?.run(context, { positionals: [], values: {} })).rejects.toThrow(
            'application_id'
        );
        await expect(release?.run(context, { positionals: [], values: {} })).rejects.toThrow(
            'deployment_id'
        );
        await expect(logs?.run(context, { positionals: [], values: {} })).rejects.toThrow(
            'deployment_id'
        );
        for (const command of [variables, exportPlugin])
            await expect(command?.run(context, { positionals: [], values: {} })).rejects.toThrow(
                'application_id'
            );
        for (const command of [operations, insights, usage])
            await expect(command?.run(context, { positionals: [], values: {} })).rejects.toThrow(
                'application_id'
            );
        await expect(history?.run(context, { positionals: [], values: {} })).rejects.toThrow(
            'resource_id'
        );
        expect(query).not.toHaveBeenCalled();
    });

    it('lists lifecycle operations by Application id, whole as JSON and as a table for people', async () => {
        const value = {
            operations: [
                {
                    id: '9a7c1f20-3d4e-4b5f-8a6b-7c8d9e0f1a2b',
                    applicationId,
                    generation: 2,
                    action: 'suspend',
                    desiredState: 'suspended',
                    status: 'pending',
                    createdAt: '2026-11-24T10:00:00.000Z',
                    completedAt: null,
                },
            ],
        };
        const json = contextWith(['applications:read']);
        query.mockResolvedValueOnce(value);
        await operations?.run(json.context, { positionals: [applicationId], values: {} });
        expect(query).toHaveBeenCalledWith(json.context, 'dexto_application_operations_list', {
            applicationId,
        });
        expect(json.output.list).toHaveBeenCalledWith(
            { data: value.operations },
            expect.any(Array)
        );

        const people = contextWith(['applications:read'], false);
        query.mockResolvedValueOnce(value);
        await operations?.run(people.context, { positionals: [applicationId], values: {} });
        expect(people.output.list).toHaveBeenCalledWith(
            { data: value.operations },
            expect.any(Array)
        );
    });

    it("reads an Application's history by default and a release's with --kind release", async () => {
        const value = {
            events: [
                { action: 'observed', status: 'ready', createdAt: '2026-11-24T09:00:00.000Z' },
            ],
        };
        const { context, output } = contextWith(['applications:read']);
        query.mockResolvedValueOnce(value);
        await history?.run(context, { positionals: [applicationId], values: {} });
        expect(query).toHaveBeenLastCalledWith(context, 'dexto_application_history', {
            resourceId: applicationId,
            resourceKind: 'project',
        });
        expect(output.list).toHaveBeenCalledWith({ data: value.events }, expect.any(Array));

        query.mockResolvedValueOnce({ events: [] });
        await history?.run(context, { positionals: [deploymentId], values: { kind: 'release' } });
        expect(query).toHaveBeenLastCalledWith(context, 'dexto_application_history', {
            resourceId: deploymentId,
            resourceKind: 'release',
        });
    });

    it('refuses an unknown history kind before calling', async () => {
        const { context } = contextWith(['applications:read']);
        await expect(
            history?.run(context, { positionals: [applicationId], values: { kind: 'deployment' } })
        ).rejects.toThrow('--kind must be one of: project, release.');
        expect(query).not.toHaveBeenCalled();
    });

    it('keeps an unavailable insight metric null, never zero', async () => {
        const value = {
            insights: {
                observedAt: '2026-11-24T12:00:00.000Z',
                compute: {
                    runningTasks: 0,
                    desiredTasks: 0,
                    cpuPercent: null,
                    memoryPercent: { value: 0, observedAt: '2026-11-24T11:55:00.000Z' },
                },
                storage: { standardStorageBytes: null, objectCount: null },
            },
        };
        const json = contextWith(['applications:read']);
        query.mockResolvedValueOnce(value);
        await insights?.run(json.context, { positionals: [applicationId], values: {} });
        expect(query).toHaveBeenCalledWith(json.context, 'dexto_application_insights', {
            applicationId,
        });
        expect(json.output.record).toHaveBeenCalledWith(value);

        const people = contextWith(['applications:read'], false);
        query.mockResolvedValueOnce(value);
        await insights?.run(people.context, { positionals: [applicationId], values: {} });
        expect(people.output.record).toHaveBeenCalledWith(value.insights);
    });

    it('keeps estimated costs apart from settled charges, and an unreported cost null', async () => {
        const reported = {
            start: '2026-11-23',
            end: '2026-11-24',
            estimated: true,
            providerCostUsd: 0.61,
            estimatedCustomerCostUsd: 0.793,
        };
        const unreported = {
            start: '2026-11-22',
            end: '2026-11-23',
            estimated: false,
            providerCostUsd: null,
            estimatedCustomerCostUsd: null,
        };
        const value = {
            billingMode: 'credits',
            pricingVersion: '2026-10',
            billingStart: '2026-11-01',
            reportedAt: '2026-11-24T06:00:00.000Z',
            totalChargeUsd: 0,
            periods: [reported, unreported],
        };
        const json = contextWith(['applications:read']);
        query.mockResolvedValueOnce(value);
        await usage?.run(json.context, { positionals: [applicationId], values: {} });
        expect(query).toHaveBeenCalledWith(json.context, 'dexto_application_usage', {
            applicationId,
        });
        expect(json.output.record).toHaveBeenCalledWith(value);

        const people = contextWith(['applications:read'], false);
        query.mockResolvedValueOnce(value);
        await usage?.run(people.context, { positionals: [applicationId], values: {} });
        expect(people.output.record).toHaveBeenCalledWith({
            billingMode: 'credits',
            pricingVersion: '2026-10',
            billingStart: '2026-11-01',
            reportedAt: '2026-11-24T06:00:00.000Z',
            settledChargeUsd: 0,
        });
        const [page, columns] = people.output.list.mock.calls[0] ?? [];
        expect(page).toEqual({ data: [reported, unreported] });
        const cells = (period: typeof reported | typeof unreported) =>
            Object.fromEntries(
                columns.map((column: Column<typeof period>) => [
                    column.header,
                    column.value(period),
                ])
            );
        expect(cells(reported)).toMatchObject({
            'estimated provider usd': 0.61,
            'estimated cost usd': 0.793,
        });
        expect(cells(unreported)).toMatchObject({
            'estimated provider usd': null,
            'estimated cost usd': null,
        });
    });

    it('asks for applications:read before any call', async () => {
        const { context } = contextWith([]);
        await expect(list?.run(context, { positionals: [], values: {} })).rejects.toBeInstanceOf(
            MissingScopeFailure
        );
        for (const command of [
            get,
            release,
            logs,
            variables,
            exportPlugin,
            operations,
            history,
            insights,
            usage,
        ])
            await expect(
                command?.run(context, { positionals: [deploymentId], values: {} })
            ).rejects.toMatchObject({ scopes: ['applications:read'] });
        expect(query).not.toHaveBeenCalled();
    });

    it('passes a server error through unchanged', async () => {
        const { context } = contextWith(['applications:read']);
        const failure = new Error('Application not found.');
        query.mockRejectedValueOnce(failure);
        await expect(get?.run(context, { positionals: [applicationId], values: {} })).rejects.toBe(
            failure
        );
        for (const command of [variables, exportPlugin, operations, history, insights, usage]) {
            query.mockRejectedValueOnce(failure);
            await expect(
                command?.run(context, { positionals: [applicationId], values: {} })
            ).rejects.toBe(failure);
        }
    });
});

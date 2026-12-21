import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MissingScopeFailure, type CommandContext } from '../command.js';
import { appCommands } from './apps.js';

const query = vi.hoisted(() => vi.fn());
vi.mock('./workspace.js', () => ({ queryWorkspaceTool: query }));

const [list, get, uninstalled, removeData, services] = appCommands;
const app = {
    actionsAvailable: ['notes.create'],
    delivery: 'hosted-static',
    description: 'Write notes.',
    id: 'notes',
    title: 'Notes',
};
const action = {
    available: true,
    execution: 'headless',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
    kind: 'domain',
    level: 'act',
    requiredScopes: ['apps:execute'],
    title: 'Create a note',
    toolName: 'notes.create',
};
const detail = {
    actionCatalogVersion: 1,
    actions: [action],
    app: {
        delivery: 'hosted-static',
        description: 'Write notes.',
        id: 'notes',
        launchUrl: 'https://dexto.example/_dexto/apps/notes/',
        title: 'Notes',
    },
    ok: true,
    status: 'available',
};
const retained = {
    appId: 'notes',
    authorityRevision: 3,
    dataDeletedOn: '2026-12-23T00:00:00.000Z',
    installId: '11111111-1111-4111-8111-111111111111',
    title: 'Notes',
};

function contextWith(scopes: readonly string[], json = true, prompt: unknown = null) {
    const output = { json, list: vi.fn(), record: vi.fn(), result: vi.fn() };
    const context = {
        connection: async () => ({ kind: 'oauth', login: { scopes } }),
        invocation: ['apps', 'remove-data', 'notes'],
        output,
        overrides: { profile: null },
        runtime: { environment: {}, prompt },
    } as unknown as CommandContext;
    return { context, output };
}

beforeEach(() => query.mockReset());

describe('dexto apps', () => {
    it('registers list, get, uninstalled, remove-data, services, deploy and verify', () => {
        expect(appCommands.map((command) => command.path.join(' '))).toEqual([
            'apps list',
            'apps get',
            'apps uninstalled',
            'apps remove-data',
            'apps services',
            'apps services propose',
            'apps deploy',
            'apps verify',
        ]);
    });

    it('lists with the list tool and prints activeAppId beside the list as JSON', async () => {
        const { context, output } = contextWith(['apps:read']);
        const value = { activeAppId: null, apps: [app] };
        query.mockResolvedValueOnce(value);
        await list?.run(context, { positionals: [], values: {} });
        expect(query).toHaveBeenCalledWith(context, 'dexto_apps_list', {});
        expect(output.list).toHaveBeenCalledWith(
            { activeAppId: null, data: [app] },
            expect.any(Array)
        );
        expect(output.record).not.toHaveBeenCalled();
    });

    it('shows people a table of Apps, empty or not', async () => {
        const { context, output } = contextWith(['apps:read'], false);
        query.mockResolvedValueOnce({ activeAppId: null, apps: [app] });
        await list?.run(context, { positionals: [], values: {} });
        expect(output.list).toHaveBeenLastCalledWith(
            { activeAppId: null, data: [app] },
            expect.any(Array)
        );
        query.mockResolvedValueOnce({ activeAppId: null, apps: [] });
        await list?.run(context, { positionals: [], values: {} });
        expect(output.list).toHaveBeenLastCalledWith(
            { activeAppId: null, data: [] },
            expect.any(Array)
        );
    });

    it('gets one App by its id, keeping action input schemas and launch URL in JSON', async () => {
        const { context, output } = contextWith(['apps:read']);
        query.mockResolvedValueOnce(detail);
        await get?.run(context, { positionals: ['notes'], values: {} });
        expect(query).toHaveBeenCalledWith(context, 'dexto_app_get', { appId: 'notes' });
        expect(output.record).toHaveBeenCalledWith(detail);
    });

    it('shows people the App and a table of its actions', async () => {
        const { context, output } = contextWith(['apps:read'], false);
        query.mockResolvedValueOnce(detail);
        await get?.run(context, { positionals: ['notes'], values: {} });
        expect(output.record).toHaveBeenCalledWith(detail.app);
        expect(output.list).toHaveBeenCalledWith({ data: [action] }, expect.any(Array));
        query.mockResolvedValueOnce({ ...detail, actions: [] });
        await get?.run(context, { positionals: ['notes'], values: {} });
        expect(output.list).toHaveBeenCalledTimes(1);
    });

    it('lists uninstalled Apps with retained data, as JSON and as a table', async () => {
        const { context, output } = contextWith(['apps:read']);
        const value = { apps: [retained] };
        query.mockResolvedValueOnce(value);
        await uninstalled?.run(context, { positionals: [], values: {} });
        expect(query).toHaveBeenCalledWith(context, 'dexto_apps_uninstalled_list', {});
        expect(output.list).toHaveBeenCalledWith({ data: [retained] }, expect.any(Array));

        const people = contextWith(['apps:read'], false);
        query.mockResolvedValueOnce({ apps: [] });
        await uninstalled?.run(people.context, { positionals: [], values: {} });
        expect(people.output.list).toHaveBeenCalledWith({ data: [] }, expect.any(Array));
    });

    it('lists agent services, all or one, keeping input schemas in JSON', async () => {
        const service = {
            appId: 'writer',
            collectionRef: 'dexto://acme/collections/drafts',
            deploymentId: 'd1d1d1d1-0000-4000-8000-000000000001',
            description: 'Draft a post.',
            id: 'writing.draft',
            inputSchema: { type: 'object', properties: { topic: { type: 'string' } } },
            installId: 'a1a1a1a1-0000-4000-8000-000000000001',
            title: 'Writer',
        };
        const value = { services: [service], untrustedContent: true };
        const { context, output } = contextWith(['apps:read']);
        query.mockResolvedValueOnce(value);
        await services?.run(context, { positionals: [], values: {} });
        expect(query).toHaveBeenLastCalledWith(context, 'dexto_agent_services_list', {});
        expect(output.list).toHaveBeenCalledWith(
            { data: [service], untrustedContent: true },
            expect.any(Array)
        );

        const people = contextWith(['apps:read'], false);
        query.mockResolvedValueOnce({ services: [] });
        await services?.run(people.context, {
            positionals: [],
            values: { service: 'writing.draft' },
        });
        expect(query).toHaveBeenLastCalledWith(people.context, 'dexto_agent_services_list', {
            serviceId: 'writing.draft',
        });
        expect(people.output.list).toHaveBeenCalledWith({ data: [] }, expect.any(Array));
    });

    it('shows versioned exports in the table and keeps them separate in JSON', async () => {
        const entry = {
            appId: 'trainer',
            serviceId: 'training.gym',
            operation: 'predict',
            interaction: 'direct',
            contractVersion: 2,
            authorityRevision: 0,
            installId: 'i',
            deploymentId: 'd',
            metadata: { effect: 'unknown' },
        };
        const value = { services: [], serviceExports: [entry], untrustedContent: true };
        const people = contextWith(['apps:read'], false);
        query.mockResolvedValueOnce(value);
        await services?.run(people.context, { positionals: [], values: {} });
        expect(people.output.list).toHaveBeenCalledWith({ data: [entry] }, expect.any(Array));
        const machine = contextWith(['apps:read']);
        query.mockResolvedValueOnce(value);
        await services?.run(machine.context, { positionals: [], values: {} });
        expect(machine.output.list).toHaveBeenCalledWith(
            { data: [], serviceExports: [entry], untrustedContent: true },
            expect.any(Array)
        );
    });

    it('needs an App id before calling', async () => {
        const { context } = contextWith(['apps:read']);
        await expect(get?.run(context, { positionals: [], values: {} })).rejects.toThrow('app_id');
        expect(query).not.toHaveBeenCalled();
    });

    it('asks for apps:read before any call', async () => {
        const { context } = contextWith([]);
        await expect(list?.run(context, { positionals: [], values: {} })).rejects.toBeInstanceOf(
            MissingScopeFailure
        );
        for (const command of [get, uninstalled, services])
            await expect(
                command?.run(context, { positionals: ['notes'], values: {} })
            ).rejects.toMatchObject({ scopes: ['apps:read'] });
        expect(query).not.toHaveBeenCalled();
    });

    it('passes an App the sign-in cannot reach through as the server error', async () => {
        const { context } = contextWith(['apps:read']);
        const failure = new Error('Dexto App private is not available.');
        query.mockRejectedValueOnce(failure);
        await expect(get?.run(context, { positionals: ['private'], values: {} })).rejects.toBe(
            failure
        );
    });
});

describe('dexto apps remove-data', () => {
    const removed = { appId: 'notes', status: 'removed' };
    const other = {
        appId: 'tasks',
        authorityRevision: 1,
        dataDeletedOn: '2026-12-24T00:00:00.000Z',
        installId: '22222222-2222-4222-8222-222222222222',
        title: 'Tasks',
    };
    const reviewed = { installId: retained.installId, authorityRevision: 3 };
    const call = { appId: 'notes', confirmAppId: 'notes', ...reviewed };
    // What an agent passes with --yes: the install and revision its person reviewed.
    const agreed = {
        'authority-revision': '3',
        'confirm-app-id': 'notes',
        'install-id': retained.installId,
        yes: true,
    };
    const run = (context: CommandContext, values: Record<string, string | boolean | undefined>) =>
        removeData?.run(context, { positionals: ['notes'], values });
    const listing = (...apps: readonly object[]) => query.mockResolvedValueOnce({ apps });

    it('removes the reviewed install once the person agreed, after checking it is still kept', async () => {
        const { context, output } = contextWith(['apps:read', 'apps:write']);
        listing(other, retained);
        query.mockResolvedValueOnce(removed);
        await run(context, agreed);
        expect(query).toHaveBeenNthCalledWith(1, context, 'dexto_apps_uninstalled_list', {});
        expect(query).toHaveBeenNthCalledWith(2, context, 'dexto_app_data_remove', call);
        expect(output.result).toHaveBeenCalledWith(removed, expect.any(String));
    });

    it('refuses without --confirm-app-id, or with another App id, and calls nothing', async () => {
        const { context } = contextWith(['apps:read', 'apps:write']);
        await expect(run(context, { ...agreed, 'confirm-app-id': undefined })).rejects.toThrow(
            '--confirm-app-id'
        );
        await expect(run(context, { ...agreed, 'confirm-app-id': 'other' })).rejects.toThrow(
            '--confirm-app-id'
        );
        expect(query).not.toHaveBeenCalled();
    });

    it('refuses --yes without the reviewed --install-id and --authority-revision, and calls nothing', async () => {
        const { context } = contextWith(['apps:read', 'apps:write']);
        await expect(run(context, { 'confirm-app-id': 'notes', yes: true })).rejects.toThrow(
            '--install-id and --authority-revision'
        );
        await expect(run(context, { ...agreed, 'authority-revision': undefined })).rejects.toThrow(
            '--install-id and --authority-revision'
        );
        await expect(run(context, { ...agreed, 'install-id': undefined })).rejects.toThrow(
            '--install-id and --authority-revision'
        );
        expect(query).not.toHaveBeenCalled();
    });

    it('fails as not_found when Dexto no longer keeps the install, and removes nothing', async () => {
        const { context } = contextWith(['apps:read', 'apps:write']);
        listing(other, { ...retained, installId: '33333333-3333-4333-8333-333333333333' });
        await expect(run(context, agreed)).rejects.toMatchObject({ kind: 'not_found' });
        expect(query).toHaveBeenCalledTimes(1);
    });

    it('refuses as a conflict when the install moved past the reviewed revision', async () => {
        const { context } = contextWith(['apps:read', 'apps:write']);
        listing({ ...retained, authorityRevision: 4 });
        await expect(run(context, agreed)).rejects.toMatchObject({ kind: 'conflict' });
        expect(query).toHaveBeenCalledTimes(1);
    });

    it('needs --install-id when the App has several retained installs, then uses that one', async () => {
        const second = { ...retained, authorityRevision: 5, installId: other.installId };
        const { context, output } = contextWith(['apps:read']);
        listing(retained, second);
        await expect(run(context, { 'confirm-app-id': 'notes', 'dry-run': true })).rejects.toThrow(
            '--install-id'
        );
        listing(retained, second);
        await run(context, {
            'confirm-app-id': 'notes',
            'dry-run': true,
            'install-id': other.installId,
        });
        expect(output.result).toHaveBeenCalledWith(
            {
                dryRun: true,
                tool: 'dexto_app_data_remove',
                arguments: { ...call, authorityRevision: 5, installId: other.installId },
            },
            expect.any(String)
        );
    });

    it('refuses without --yes when nobody is at the terminal, suggesting a rerun pinned to the install', async () => {
        const { context } = contextWith(['apps:read', 'apps:write']);
        listing(retained);
        await expect(run(context, { 'confirm-app-id': 'notes' })).rejects.toMatchObject({
            kind: 'needs_confirmation',
            message: expect.stringContaining('authority revision 3'),
            fix: `dexto apps remove-data notes --install-id ${retained.installId} --authority-revision 3 --yes`,
        });
        expect(query).toHaveBeenCalledTimes(1);
    });

    it('adds to the suggested rerun only the pins it was not given', async () => {
        const { context: base } = contextWith(['apps:read', 'apps:write']);
        const invocation = [...base.invocation, '--install-id', retained.installId];
        const context: CommandContext = { ...base, invocation };
        listing(retained);
        await expect(
            run(context, { 'confirm-app-id': 'notes', 'install-id': retained.installId })
        ).rejects.toMatchObject({
            fix: `dexto apps remove-data notes --install-id ${retained.installId} --authority-revision 3 --yes`,
        });
    });

    it('asks at a terminal about the exact install and removes nothing unless the person says yes', async () => {
        const prompt = vi.fn().mockResolvedValueOnce('n').mockResolvedValueOnce('y');
        const { context: terminal } = contextWith(['apps:read', 'apps:write'], false, prompt);
        listing(retained);
        await expect(run(terminal, { 'confirm-app-id': 'notes' })).rejects.toMatchObject({
            kind: 'needs_confirmation',
        });
        expect(prompt.mock.calls[0]?.[0]).toContain(retained.installId);
        expect(prompt.mock.calls[0]?.[0]).toContain('authority revision 3');
        expect(prompt.mock.calls[0]?.[0]).toContain(retained.dataDeletedOn);
        expect(query).toHaveBeenCalledTimes(1);
        listing(retained);
        query.mockResolvedValueOnce(removed);
        await run(terminal, { 'confirm-app-id': 'notes' });
        expect(query).toHaveBeenLastCalledWith(terminal, 'dexto_app_data_remove', call);
    });

    it('shows the looked-up call under --dry-run without asking or removing', async () => {
        const { context, output } = contextWith(['apps:read']);
        listing(retained);
        await run(context, { 'confirm-app-id': 'notes', 'dry-run': true });
        expect(output.result).toHaveBeenCalledWith(
            { dryRun: true, tool: 'dexto_app_data_remove', arguments: call },
            expect.any(String)
        );
        expect(query).toHaveBeenCalledTimes(1);
    });

    it('asks for apps:write before any call', async () => {
        const { context } = contextWith(['apps:read']);
        await expect(run(context, agreed)).rejects.toMatchObject({ scopes: ['apps:write'] });
        expect(query).not.toHaveBeenCalled();
    });

    it('passes the server error through unchanged', async () => {
        const { context } = contextWith(['apps:read', 'apps:write']);
        const failure = new Error('Uninstalled app data not found.');
        listing(retained);
        query.mockRejectedValueOnce(failure);
        await expect(run(context, agreed)).rejects.toBe(failure);
    });
});

describe('apps services propose', () => {
    const propose = appCommands.find(
        (command) => command.path.join(' ') === 'apps services propose'
    );
    const request = {
        tool: 'dexto_app_service_call',
        arguments: {
            installId: retained.installId,
            deploymentId: retained.installId,
            authorityRevision: 4,
            ref: { serviceId: 'training.predict', operation: 'predict', contractVersion: 1 },
            input: { model: 'wine' },
        },
    };
    const sessionId = '22222222-2222-4222-8222-222222222222';
    const requestId = '33333333-3333-4333-8333-333333333333';
    const args = { requestId, sessionId, request };
    const values = { session: sessionId, 'request-id': requestId, data: JSON.stringify(request) };
    const scopes = ['apps:read', 'apps:execute', 'sessions:read', 'sessions:write'];
    it('creates only an owner-review link with the selected session and a stable request ID', async () => {
        const { context, output } = contextWith(scopes);
        const response = {
            proposalId: requestId,
            sessionId,
            reviewUrl: 'https://app.dexto.ai/review',
            expiresAt: '2026-12-22T00:00:00Z',
        };
        query.mockResolvedValueOnce(response);
        await propose?.run(context, { positionals: [], values });
        expect(query).toHaveBeenCalledExactlyOnceWith(context, 'dexto_app_service_propose', args);
        expect(output.result).toHaveBeenCalledWith(
            response,
            expect.stringContaining(response.reviewUrl)
        );
    });
    it('preserves non-object JSON inputs and rejects a receipt for a different session', async () => {
        const { context, output } = contextWith(scopes);
        const scalar = { ...request, arguments: { ...request.arguments, input: 23 } };
        query.mockResolvedValueOnce({
            proposalId: requestId,
            sessionId: requestId,
            reviewUrl: 'https://app.dexto.ai/review',
            expiresAt: '2026-12-22T00:00:00Z',
        });
        await expect(
            propose?.run(context, {
                positionals: [],
                values: { ...values, data: JSON.stringify(scalar) },
            })
        ).rejects.toThrow();
        expect(query).toHaveBeenCalledExactlyOnceWith(context, 'dexto_app_service_propose', {
            ...args,
            request: scalar,
        });
        expect(output.result).not.toHaveBeenCalled();
    });
    it('previews offline and refuses a missing grant or caller-controlled approval', async () => {
        const { context, output } = contextWith(['apps:read']);
        await propose?.run(context, { positionals: [], values: { ...values, 'dry-run': true } });
        expect(output.result).toHaveBeenCalledWith(
            { dryRun: true, tool: 'dexto_app_service_propose', arguments: args },
            expect.any(String)
        );
        await expect(propose?.run(context, { positionals: [], values })).rejects.toThrow(
            MissingScopeFailure
        );
        for (const data of [
            JSON.stringify({ ...request, confirm: true }),
            JSON.stringify({
                ...request,
                arguments: { ...request.arguments, input: { body: 'x'.repeat(2048) } },
            }),
            JSON.stringify({ ...request, tool: 'dexto_app_service_request' }),
            JSON.stringify({ ...request, arguments: { ...request.arguments, grantId: 'forged' } }),
        ]) {
            await expect(
                propose?.run(context, { positionals: [], values: { ...values, data } })
            ).rejects.toThrow(/direct service/i);
        }
        expect(query).not.toHaveBeenCalled();
    });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MissingScopeFailure, type CommandContext } from '../command.js';
import { slackCommands } from './slack.js';

const query = vi.hoisted(() => vi.fn());
vi.mock('./workspace.js', () => ({ queryWorkspaceTool: query }));

const [workspaces] = slackCommands;
const linked = {
    installationId: '0b7c1e57-2f9a-4b8e-9d2b-3a1f5a6c7d80',
    teamId: 'T0CPZN29E3B',
    teamName: 'Acme',
    status: 'active',
    link: { status: 'linked', slackUserId: 'U123' },
    notify: { kind: 'dm' },
};
const unlinked = {
    installationId: '1c8d2f68-3a0b-4c9f-8e3c-4b2a6b7d8e91',
    teamId: 'T0CP7A8RNCX',
    teamName: 'Zeta',
    status: 'disabled',
    link: { status: 'not_linked' },
    notify: null,
};

function contextWith(scopes: readonly string[]) {
    const output = { list: vi.fn(), result: vi.fn() };
    const context = {
        connection: async () => ({ kind: 'oauth', login: { scopes } }),
        output,
        overrides: { profile: null },
        runtime: { environment: {}, prompt: null },
    } as unknown as CommandContext;
    return { context, output };
}

beforeEach(() => query.mockReset());

describe('dexto slack workspaces', () => {
    it('lists each workspace with the link and notify setting Cloud returns', async () => {
        const { context, output } = contextWith(['connections:read']);
        query.mockResolvedValueOnce({ canManageSettings: true, workspaces: [linked, unlinked] });
        await workspaces?.run(context, { positionals: [], values: {} });
        expect(query).toHaveBeenCalledWith(context, 'dexto_slack_workspaces', {});
        const [page, columns] = output.list.mock.calls[0] ?? [];
        expect(page).toEqual({ data: [linked, unlinked] });
        const notify = columns.find((column: { header: string }) => column.header === 'notify');
        expect(notify.value(linked)).toBe('dm');
        expect(notify.value(unlinked)).toBe('');
    });

    it('says the notify setting is for admins when the caller cannot manage Slack', async () => {
        const { context, output } = contextWith(['connections:read']);
        query.mockResolvedValueOnce({
            canManageSettings: false,
            workspaces: [{ ...linked, notify: null }],
        });
        await workspaces?.run(context, { positionals: [], values: {} });
        const [, columns] = output.list.mock.calls[0] ?? [];
        const notify = columns.find((column: { header: string }) => column.header === 'notify');
        expect(notify.value({ ...linked, notify: null })).toBe('admins only');
    });

    it('asks for connections:read before calling Cloud', async () => {
        const { context } = contextWith(['models:read']);
        await expect(
            workspaces?.run(context, { positionals: [], values: {} })
        ).rejects.toBeInstanceOf(MissingScopeFailure);
        expect(query).not.toHaveBeenCalled();
    });
});

import { z } from 'zod';
import type { Command } from '../command.js';
import { requireLoginScopes } from './deploys.js';
import { queryWorkspaceTool } from './workspace.js';

const NotifySchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('thread') }),
    z.object({ kind: z.literal('dm') }),
    z.object({ kind: z.literal('channel'), channelId: z.string() }),
]);
const WorkspaceSchema = z.object({
    installationId: z.string(),
    teamId: z.string(),
    teamName: z.string(),
    status: z.string(),
    link: z.discriminatedUnion('status', [
        z.object({ status: z.literal('linked'), slackUserId: z.string() }),
        z.object({ status: z.literal('not_linked') }),
    ]),
    notify: NotifySchema.nullable(),
});
const WorkspacesSchema = z.object({
    canManageSettings: z.boolean(),
    workspaces: z.array(WorkspaceSchema),
});

const workspaces: Command = {
    path: ['slack', 'workspaces'],
    examples: ['dexto slack workspaces --json'],
    summary:
        "List your organization's Slack workspaces: team, status, your own link, and where Dexto posts notices (notify; owners and admins only, null otherwise).",
    async run(context) {
        await requireLoginScopes(context, ['connections:read']);
        const result = WorkspacesSchema.parse(
            await queryWorkspaceTool(context, 'dexto_slack_workspaces', {})
        );
        context.output.list({ data: result.workspaces }, [
            { header: 'team', value: (row) => `${row.teamName} (${row.teamId})` },
            { header: 'status', value: (row) => row.status },
            { header: 'you', value: (row) => row.link.status },
            {
                header: 'notify',
                value: (row) =>
                    row.notify === null
                        ? result.canManageSettings
                            ? ''
                            : 'admins only'
                        : row.notify.kind === 'channel'
                          ? `channel ${row.notify.channelId}`
                          : row.notify.kind,
            },
            { header: 'installation', value: (row) => row.installationId },
        ]);
    },
};

export const slackCommands: readonly Command[] = [workspaces];

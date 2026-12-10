// `chat queue`: a chat's queued follow-ups, over dexto_chat_queue_list, _edit and _cancel.

import { z } from 'zod';

import { CommandFailure } from '../../failure.js';
import { requireConsent, shellWord } from '../../interaction.js';
import {
    argument,
    chatArgument,
    flag,
    UsageError,
    YES_OPTION,
    type Command,
    type CommandContext,
} from '../command.js';
import { requireLoginScopes } from './deploys.js';
import { queryWorkspaceTool, WorkspaceToolFailure } from './workspace.js';

const FollowUpSchema = z.object({
    id: z.string(),
    message: z.string(),
    queuedAt: z.number(),
});

const QueueSchema = z.object({
    followUps: z.array(FollowUpSchema.extend({ position: z.number() })),
    paused: z.boolean(),
    sessionId: z.string(),
});

/** The queue as `chat queue list` prints it in JSON: a list, with the chat and pause beside it. */
const QueueListSchema = z.object({
    data: QueueSchema.shape.followUps,
    has_more: z.literal(false),
    next_after: z.null(),
    paused: z.boolean(),
    sessionId: z.string(),
});

const EditedSchema = z.object({ followUp: FollowUpSchema, sessionId: z.string() });

const CancelledSchema = z.object({
    cancelled: z.literal(true),
    id: z.string(),
    sessionId: z.string(),
});

type QueueWrite = {
    tool: 'dexto_chat_queue_edit' | 'dexto_chat_queue_cancel';
    call: { sessionId: string; inputId: string; message?: string };
};

const DRY_RUN_OPTION = {
    'dry-run': {
        description: 'Check the input and show the call, without making it.',
        type: 'boolean',
    },
} as const;

/** With --dry-run, shows the call instead of making it and says so. */
function showDryRun(context: CommandContext, { tool, call }: QueueWrite): void {
    context.output.result(
        { dryRun: true, tool, arguments: call },
        `Would call ${tool} with ${JSON.stringify(call)}.`
    );
}

/**
 * Calls a queue write, saying a follow-up a turn already took in CLI terms. The fix lists what
 * still waits; it never suggests `dexto chat cancel`, which could stop a newer turn.
 */
async function callQueueTool(
    context: CommandContext,
    { tool, call }: QueueWrite
): Promise<unknown> {
    return await queryWorkspaceTool(context, tool, call).catch((error: unknown) => {
        if (error instanceof WorkspaceToolFailure && error.data.kind === 'invalid_state')
            throw new CommandFailure(
                'conflict',
                `Follow-up ${call.inputId} has already started: a turn took it from the queue, so it can no longer be edited or cancelled.`,
                `dexto chat queue list ${shellWord(call.sessionId)}`
            );
        throw error;
    });
}

function queueText(queue: z.output<typeof QueueSchema>): string {
    if (queue.followUps.length === 0) return `Chat ${queue.sessionId} has no queued follow-ups.`;
    const lines = queue.followUps.map(
        (followUp) => `${followUp.position}. ${followUp.id}  ${followUp.message}`
    );
    const paused = queue.paused ? ' The queue is paused until you resume it.' : '';
    return `Queued follow-ups in ${queue.sessionId}:${paused}\n${lines.join('\n')}`;
}

const list: Command = {
    path: ['chat', 'queue', 'list'],
    arguments: '<chat_id>',
    summary:
        "List a chat's queued follow-ups, in the order they will run, and whether the queue is paused. Requires sessions:read.",
    examples: ['dexto chat queue list "$CHAT_ID" --json'],
    jsonOutput: {
        description: "The chat's queued follow-ups in run order, and whether the queue is paused.",
        schema: z.toJSONSchema(QueueListSchema),
    },
    async run(context, input) {
        const sessionId = chatArgument(input, 0);
        await requireLoginScopes(context, ['sessions:read']);
        const queue = QueueSchema.parse(
            await queryWorkspaceTool(context, 'dexto_chat_queue_list', { sessionId })
        );
        const { followUps, ...facts } = queue;
        context.output.result(
            { ...facts, data: followUps, has_more: false, next_after: null },
            queueText(queue)
        );
    },
};

const edit: Command = {
    path: ['chat', 'queue', 'edit'],
    arguments: '<chat_id> <follow_up_id> <message>',
    summary:
        "Replace the words of a chat's queued follow-up while it still waits; files attached to it stay and it keeps its place. Requires sessions:write.",
    options: DRY_RUN_OPTION,
    examples: [
        'dexto chat queue edit "$CHAT_ID" "$FOLLOW_UP_ID" "Use the staging data instead" --json',
    ],
    jsonOutput: {
        description: 'The edited follow-up.',
        schema: z.toJSONSchema(EditedSchema),
    },
    async run(context, input) {
        const sessionId = chatArgument(input, 0);
        const message = argument(input, 2, 'message');
        // Dexto refuses blank words; say so before --dry-run shows a call that would fail.
        if (message.trim() === '') throw new UsageError('The message must not be blank.');
        const write: QueueWrite = {
            tool: 'dexto_chat_queue_edit',
            call: {
                sessionId,
                inputId: argument(input, 1, 'follow_up_id'),
                message,
            },
        };
        if (flag(input, 'dry-run')) return showDryRun(context, write);
        await requireLoginScopes(context, ['sessions:write']);
        const edited = EditedSchema.parse(await callQueueTool(context, write));
        context.output.result(
            edited,
            `Edited follow-up ${edited.followUp.id} in ${edited.sessionId}.`
        );
    },
};

const cancel: Command = {
    path: ['chat', 'queue', 'cancel'],
    arguments: '<chat_id> <follow_up_id>',
    summary:
        "Cancel a chat's queued follow-up while it still waits, so it never runs. Stop a running turn with dexto chat cancel. Requires sessions:write.",
    options: { ...DRY_RUN_OPTION, ...YES_OPTION },
    examples: ['dexto chat queue cancel "$CHAT_ID" "$FOLLOW_UP_ID" --yes --json'],
    jsonOutput: {
        description: 'The cancelled follow-up.',
        schema: z.toJSONSchema(CancelledSchema),
    },
    async run(context, input) {
        const sessionId = chatArgument(input, 0);
        const inputId = argument(input, 1, 'follow_up_id');
        const write: QueueWrite = { tool: 'dexto_chat_queue_cancel', call: { sessionId, inputId } };
        if (flag(input, 'dry-run')) return showDryRun(context, write);
        await requireLoginScopes(context, ['sessions:write']);
        await requireConsent(
            {
                invocation: context.invocation,
                runtime: { prompt: context.output.json ? null : context.runtime.prompt },
            },
            flag(input, 'yes'),
            `Cancel follow-up ${inputId} in the chat ${sessionId}, so it never runs?`
        );
        const cancelled = CancelledSchema.parse(await callQueueTool(context, write));
        context.output.result(
            cancelled,
            `Cancelled follow-up ${cancelled.id} in ${cancelled.sessionId}.`
        );
    },
};

export const chatQueueCommands: Command[] = [list, edit, cancel];

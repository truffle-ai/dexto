// `chat approvals`, `chat approve` and `chat deny`: the approvals one of your own cloud chats is
// waiting on, over dexto_chat_approvals_list and dexto_chat_approval_answer.

import { z } from 'zod';

import { CommandFailure } from '../../failure.js';
import { requireConsent } from '../../interaction.js';
import {
    argument,
    flag,
    stringOption,
    YES_OPTION,
    type Command,
    type CommandContext,
} from '../command.js';
import { requireLoginScopes } from './deploys.js';
import { queryWorkspaceTool } from './workspace.js';

const ApprovalSchema = z
    .object({
        approvalId: z.string(),
        answerable: z.boolean(),
        notAnswerableReason: z.string().optional(),
        toolName: z.string().nullable(),
        args: z.unknown(),
        message: z.string().nullable(),
        requestedAt: z.string(),
    })
    .passthrough();
type Approval = z.output<typeof ApprovalSchema>;
const ApprovalsSchema = z.object({ approvals: z.array(ApprovalSchema), sessionId: z.string() });

const AnsweredSchema = z
    .object({ approvalId: z.string(), sessionId: z.string(), status: z.string() })
    .passthrough();

async function listApprovals(context: CommandContext, sessionId: string) {
    return ApprovalsSchema.parse(
        await queryWorkspaceTool(context, 'dexto_chat_approvals_list', { sessionId })
    );
}

function describeCall(approval: Approval): string {
    const args = approval.args === null ? '' : ` ${JSON.stringify(approval.args)}`;
    return `${approval.toolName ?? approval.message ?? 'an action'}${args}`;
}

export const chatApprovalsCommand: Command = {
    arguments: '<chat_id>',
    examples: ['dexto chat approvals "$CHAT_ID" --json'],
    jsonOutput: {
        description:
            'The approvals the chat is waiting on, newest first. Answer one marked answerable with dexto chat approve or dexto chat deny; the rest are answered in the Dexto dashboard.',
        schema: z.toJSONSchema(ApprovalsSchema),
    },
    path: ['chat', 'approvals'],
    summary:
        'List the approvals one of your own chats is waiting on: id, tool, arguments and whether you can answer it here. Requires approvals:read.',
    async run(context, input) {
        const sessionId = argument(input, 0, 'chat_id');
        await requireLoginScopes(context, ['approvals:read']);
        const listed = await listApprovals(context, sessionId);
        if (context.output.json) {
            context.output.result(listed, '');
            return;
        }
        context.output.list({ data: listed.approvals, has_more: false, next_after: null }, [
            { header: 'id', value: (approval) => approval.approvalId },
            { header: 'tool', value: (approval) => approval.toolName },
            { header: 'arguments', value: (approval) => JSON.stringify(approval.args) },
            {
                header: 'answer here',
                value: (approval) =>
                    approval.answerable ? 'yes' : (approval.notAnswerableReason ?? 'no'),
            },
        ]);
    },
};

/** `chat approve` or `chat deny`: one answerable approval, after your person agrees (--yes). */
function answerCommand(decision: 'approve' | 'deny'): Command {
    const verb = decision === 'approve' ? 'Approve' : 'Deny';
    const done = decision === 'approve' ? 'Approved' : 'Denied';
    return {
        arguments: '<chat_id> <approval_id>',
        examples:
            decision === 'approve'
                ? ['dexto chat approve "$CHAT_ID" "$APPROVAL_ID" --yes --json']
                : [
                      'dexto chat deny "$CHAT_ID" "$APPROVAL_ID" --message "Use the staging project instead." --yes',
                  ],
        jsonOutput: {
            description: 'The answered approval; follow the chat with dexto chat follow.',
            schema: z.toJSONSchema(AnsweredSchema),
        },
        options: {
            'dry-run': {
                description: 'Check the input and show the call, without asking or making it.',
                type: 'boolean',
            },
            // The tool reads a message only with a denial; an approval has nothing to explain.
            ...(decision === 'deny'
                ? {
                      message: {
                          description: "Why you deny it: the chat's agent reads this.",
                          type: 'string',
                          valueName: 'TEXT',
                      },
                  }
                : {}),
            ...YES_OPTION,
        },
        path: ['chat', decision],
        summary: `${verb} one approval one of your own chats is waiting on, as its card in the dashboard does. Only approvals dexto chat approvals marks answerable; spending, publishing and always-ask approvals stay in the dashboard. Always asks first. Requires approvals:read and approvals:write.`,
        async run(context, input) {
            const sessionId = argument(input, 0, 'chat_id');
            const approvalId = argument(input, 1, 'approval_id');
            const message = decision === 'deny' ? stringOption(input, 'message') : undefined;
            const call = {
                sessionId,
                approvalId,
                decision,
                ...(message === undefined ? {} : { message }),
            };
            if (flag(input, 'dry-run')) {
                context.output.result(
                    { dryRun: true, tool: 'dexto_chat_approval_answer', arguments: call },
                    `Would call dexto_chat_approval_answer with ${JSON.stringify(call)}.`
                );
                return;
            }
            await requireLoginScopes(context, ['approvals:read', 'approvals:write']);
            // Read it first, so the person is asked about the real call and an approval that only
            // the dashboard answers is refused before anyone is asked.
            const approval = (await listApprovals(context, sessionId)).approvals.find(
                (each) => each.approvalId === approvalId
            );
            if (approval === undefined)
                throw new CommandFailure(
                    'not_found',
                    `Chat ${sessionId} is not waiting on approval ${approvalId}.`,
                    `dexto chat approvals ${sessionId}`
                );
            if (!approval.answerable)
                throw new CommandFailure(
                    'not_available',
                    approval.notAnswerableReason ??
                        'This approval can only be answered in the Dexto dashboard.',
                    null
                );
            await requireConsent(
                context,
                flag(input, 'yes'),
                `${verb} ${describeCall(approval)} in chat ${sessionId}.`
            );
            const answered = AnsweredSchema.parse(
                await queryWorkspaceTool(context, 'dexto_chat_approval_answer', {
                    ...call,
                    confirm: true,
                })
            );
            context.output.result(
                answered,
                `${done} ${answered.approvalId}. Follow the chat with: dexto chat follow ${answered.sessionId}`
            );
        },
    };
}

export const chatApproveCommand = answerCommand('approve');
export const chatDenyCommand = answerCommand('deny');

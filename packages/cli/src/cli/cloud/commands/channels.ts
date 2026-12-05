// `channels`: the person's Dexto channels, read and sent as them over the Dexto MCP.

import { randomUUID } from 'node:crypto';

import { safeJson } from '@dexto/tui/signal-text';
import { z } from 'zod';

import { requireConsent, rerunWith } from '../../interaction.js';
import { CommandFailure } from '../../failure.js';
import {
    argument,
    choiceOption,
    flag,
    integerOption,
    signInCommand,
    stringOption,
    UsageError,
    YES_OPTION,
    type Command,
    type CommandContext,
    type CommandInput,
} from '../command.js';
import { requireLoginScopes } from './deploys.js';
import { queryWorkspaceTool } from './workspace.js';

const SEND_AS = ['origin', 'user'] as const;
const THREAD_ROOT_TEXT_LIMIT = 8_000;

const ChannelSchema = z
    .object({
        id: z.string(),
        title: z.string().nullable(),
        visibility: z.string(),
        unread: z.boolean(),
    })
    .passthrough();
const ListSchema = z.object({ channels: z.array(ChannelSchema) }).passthrough();
const MessageSchema = z
    .object({
        authorName: z.string(),
        id: z.string(),
        nextTextOffset: z.number().nullable(),
        text: z.string(),
    })
    .passthrough();
const PageSchema = z
    .object({
        messages: z.array(MessageSchema),
        nextCursor: z.number().nullable(),
        previousCursor: z.number().nullable(),
        threadRoot: z
            .object({ id: z.string(), text: z.string() })
            .passthrough()
            .nullable()
            .optional(),
        recentThreads: z
            .array(z.object({ rootMessageId: z.string(), title: z.string() }))
            .default([]),
    })
    .passthrough();
const SentSchema = z.object({ accepted: z.literal(true), messageId: z.string() }).passthrough();

const THREAD_OPTION = {
    thread: {
        description: 'A reply thread, by the id of the message it replies to.',
        type: 'string',
        valueName: 'MESSAGE_ID',
    },
} as const;

const list: Command = {
    path: ['channels', 'list'],
    summary:
        'List the channels you are in, in this organization. Example: dexto channels list --json',
    async run(context) {
        await requireLoginScopes(context, ['messages:read']);
        const { channels } = ListSchema.parse(
            await queryWorkspaceTool(context, 'dexto_channels_list', {})
        );
        context.output.list({ data: channels }, [
            { header: 'id', value: (channel) => channel.id },
            { header: 'title', value: (channel) => channel.title ?? '' },
            { header: 'visibility', value: (channel) => channel.visibility },
            { header: 'unread', value: (channel) => (channel.unread ? 'yes' : '') },
        ]);
    },
};

/** What reading a page of a conversation takes: a reply thread, a cursor, a text offset. */
export const READ_OPTIONS = {
    ...THREAD_OPTION,
    before: {
        description: 'Older messages: the previousCursor of the last read.',
        type: 'string',
        valueName: 'CURSOR',
    },
    after: {
        description: 'Newer messages: the nextCursor of the last read.',
        type: 'string',
        valueName: 'CURSOR',
    },
    'text-offset': {
        description: 'The rest of a long message: its nextTextOffset from the last read.',
        type: 'string',
        valueName: 'N',
    },
} as const;

/**
 * Reads one page of a channel or direct conversation (`target` holds its id) with `tool`, and
 * prints it: the tool's own result with --json, else the messages and how to read further.
 */
export async function readConversationPage(
    context: CommandContext,
    input: CommandInput,
    tool: string,
    target: Record<string, string>
): Promise<void> {
    const before = integerOption(input, 'before');
    const after = integerOption(input, 'after');
    const textOffset = integerOption(input, 'text-offset');
    const thread = stringOption(input, 'thread');
    if (before !== undefined && after !== undefined)
        throw new UsageError('Pass --before or --after, not both.');
    await requireLoginScopes(context, ['messages:read']);
    const value = await queryWorkspaceTool(context, tool, {
        ...target,
        ...(before === undefined ? {} : { before }),
        ...(after === undefined ? {} : { after }),
        ...(textOffset === undefined ? {} : { textOffset }),
        ...(thread === undefined ? {} : { threadRootMessageId: thread }),
    });
    const page = PageSchema.safeParse(value);
    if (page.success && page.data.threadRoot?.text.length === THREAD_ROOT_TEXT_LIMIT)
        context.output.note(
            `Thread root ${page.data.threadRoot.id} may be truncated at 8,000 characters. ` +
                '--text-offset cannot continue the root in a thread. Read the root in the conversation without --thread and use --text-offset there.'
        );
    if (context.output.json) return context.output.record(value);
    printPage(context, page.success ? page.data : PageSchema.parse(value));
}

const read: Command = {
    arguments: '<channel_id>',
    options: READ_OPTIONS,
    path: ['channels', 'read'],
    summary:
        'Read the newest messages of a channel, or of one reply thread with --thread. Reading marks nothing read. Example: dexto channels read "$CHANNEL_ID" --json',
    async run(context, input) {
        await readConversationPage(context, input, 'dexto_channel_get', {
            channelId: argument(input, 0, 'channel_id'),
        });
    },
};

/** What sending to a conversation takes: a reply thread, a sender, a request key, a dry run. */
export const SEND_OPTIONS = {
    ...THREAD_OPTION,
    as: {
        description:
            'origin (the default: your verified Project identity where there is one, else you) or user (you, with Dexto attribution).',
        type: 'string',
    },
    'request-key': {
        description:
            'A key for this exact send. Reuse it for retries. If an older server handled the send, check the destination before retrying after a new sign-in. One is made when omitted, and printed.',
        type: 'string',
        valueName: 'KEY',
    },
    'dry-run': { description: 'Show the call without sending it.', type: 'boolean' },
    ...YES_OPTION,
} as const;

/**
 * Sends the text argument (`-` reads stdin) to a channel or direct conversation (`target` holds
 * its id, `named` says which for people) with `tool`, once the person agrees to `question`.
 */
export async function sendConversationMessage(
    context: CommandContext,
    input: CommandInput,
    tool: string,
    target: Record<string, string>,
    named: string,
    question: string
): Promise<void> {
    const given = argument(input, 1, 'text');
    const inputText = given === '-' ? await context.runtime.readStdin() : given;
    const text = tool === 'dexto_channel_send' ? inputText.trim() : inputText;
    if (text.trim().length === 0) throw new UsageError('The message is empty.');
    const sendAs = choiceOption(input, 'as', SEND_AS);
    const thread = stringOption(input, 'thread');
    const requestKey = stringOption(input, 'request-key');
    const call = {
        ...target,
        text,
        requestKey: requestKey ?? randomUUID(),
        ...(sendAs === undefined ? {} : { sendAs }),
        ...(thread === undefined ? {} : { threadRootMessageId: thread }),
    };
    const sender =
        tool === 'dexto_direct_message_send' ? 'you, with Dexto attribution' : (sendAs ?? 'origin');
    if (flag(input, 'dry-run'))
        return context.output.result(
            { dryRun: true, tool, arguments: call },
            [
                `Would send to ${safeJson(named, 0)}.`,
                `Message: ${safeJson(text, 0)}`,
                `Thread: ${thread === undefined ? 'none' : safeJson(thread, 0)}`,
                `Sender: ${sender}`,
                `Request key: ${safeJson(call.requestKey, 0)}`,
                ...(requestKey === undefined
                    ? ['Pass this key with --request-key when sending or retrying.']
                    : []),
            ].join('\n')
        );
    await requireLoginScopes(context, ['messages:write']);
    const connection = await context.connection({ pin: true });
    if (tool === 'dexto_direct_message_send' && connection.kind !== 'oauth')
        throw new CommandFailure(
            'needs_sign_in',
            'Direct messages need your personal sign-in; a developer key cannot send them.',
            signInCommand(context, ['messages:write'])
        );
    await requireConsent(
        context.output.json ? { ...context, runtime: { prompt: null } } : context,
        flag(input, 'yes'),
        `${question}\nMessage: ${safeJson(text, 0)}\nThread: ${thread ?? 'none'}\nSender: ${sender}`
    );
    if (tool === 'dexto_direct_message_send' && context.output.json && requestKey === undefined)
        throw new CommandFailure(
            'invalid_input',
            'Pass --request-key with a unique key for this send so a retry can reuse it.',
            rerunWith(context, '--request-key', call.requestKey),
            { requestKey: call.requestKey }
        );
    // Said before the call, so the key and any retry caveat survive a lost response.
    if (!context.output.json || (tool === 'dexto_channel_send' && requestKey === undefined))
        context.output.note(`Request key: ${call.requestKey}`);
    if (!context.output.json) {
        context.output.note(
            tool === 'dexto_direct_message_send'
                ? 'If an older server handled the send, check the conversation before retrying after a new sign-in. Never reuse the key for another destination.'
                : 'If an older server handled the send, check the destination before retrying after a new sign-in.'
        );
    }
    let sent: z.output<typeof SentSchema>;
    try {
        sent = SentSchema.parse(
            await queryWorkspaceTool(context, tool, { ...call, confirm: true })
        );
    } catch (error) {
        if (!context.output.json) throw error;
        if (error instanceof CommandFailure)
            throw new CommandFailure(error.kind, error.message, error.fix, {
                requestKey: call.requestKey,
                ...(error.details === null ? {} : { cause: error.details }),
            });
        throw new CommandFailure(
            'failed',
            error instanceof Error ? error.message : 'The command failed.',
            null,
            { requestKey: call.requestKey }
        );
    }
    context.output.result(
        { ...sent, requestKey: call.requestKey },
        `Sent message ${sent.messageId}. To retry, use --request-key ${call.requestKey}`
    );
}

const send: Command = {
    arguments: '<channel_id> <text>',
    options: SEND_OPTIONS,
    path: ['channels', 'send'],
    summary:
        'Send text (or - for stdin) to a channel you are in. Leading and trailing whitespace is trimmed. Everyone in it sees it. Example: dexto channels send "$CHANNEL_ID" "Shipped." --yes',
    async run(context, input) {
        const channelId = argument(input, 0, 'channel_id');
        await sendConversationMessage(
            context,
            input,
            'dexto_channel_send',
            { channelId },
            `channel ${channelId}`,
            `Send this message to channel ${channelId}? Everyone in it sees it.`
        );
    },
};

/** A page of messages for people, oldest first, with how to read further. */
function printPage(context: CommandContext, page: z.output<typeof PageSchema>): void {
    const root = page.threadRoot;
    if (root != null && !page.messages.some((message) => message.id === root.id))
        context.runtime.writeOutput(`Thread root (${root.id}):\n${root.text}\n\n`);
    if (page.messages.length === 0)
        context.runtime.writeOutput(page.threadRoot == null ? 'No messages.\n' : 'No replies.\n');
    for (const message of page.messages) {
        context.runtime.writeOutput(`${message.authorName} (${message.id}):\n${message.text}\n\n`);
        if (message.nextTextOffset !== null)
            context.output.note(
                `More of ${message.id}: add --text-offset ${message.nextTextOffset}`
            );
    }
    if (page.previousCursor !== null)
        context.output.note(`Older messages: add --before ${page.previousCursor}`);
    if (page.nextCursor !== null)
        context.output.note(`Newer messages: add --after ${page.nextCursor}`);
    for (const thread of page.recentThreads)
        context.output.note(`Recent thread ${thread.title}: add --thread ${thread.rootMessageId}`);
}

export const channelCommands: readonly Command[] = [list, read, send];

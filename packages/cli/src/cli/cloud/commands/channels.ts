// `channels`: the person's Dexto channels, read and sent as them over the Dexto MCP.

import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { requireConsent } from '../../interaction.js';
import {
    argument,
    choiceOption,
    flag,
    integerOption,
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
    examples: ['dexto channels list --json'],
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
    target: Record<string, string>,
    timeoutMs?: number
): Promise<void> {
    const before = integerOption(input, 'before');
    const after = integerOption(input, 'after');
    const textOffset = integerOption(input, 'text-offset');
    const thread = stringOption(input, 'thread');
    if (before !== undefined && after !== undefined)
        throw new UsageError('Pass --before or --after, not both.');
    await requireLoginScopes(context, ['messages:read']);
    const value = await queryWorkspaceTool(
        context,
        tool,
        {
            ...target,
            ...(before === undefined ? {} : { before }),
            ...(after === undefined ? {} : { after }),
            ...(textOffset === undefined ? {} : { textOffset }),
            ...(thread === undefined ? {} : { threadRootMessageId: thread }),
        },
        null,
        timeoutMs === undefined ? undefined : { timeoutMs }
    );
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
    examples: ['dexto channels read "$CHANNEL_ID" --json'],
    summary:
        'Read the newest messages of a channel, or of one reply thread with --thread. Reading marks nothing read. Example: dexto channels read "$CHANNEL_ID" --json',
    async run(context, input) {
        await readConversationPage(context, input, 'dexto_channel_get', {
            channelId: argument(input, 0, 'channel_id'),
        });
    },
};

const send: Command = {
    arguments: '<channel_id> <text>',
    options: {
        ...THREAD_OPTION,
        as: {
            description:
                'origin (the default: your verified Project identity where there is one, else you) or user (you, with Dexto attribution).',
            type: 'string',
        },
        'request-key': {
            description:
                'A key for this exact send. Running again with the same key after a lost response never sends twice. One is made when you leave it out, and printed.',
            type: 'string',
            valueName: 'KEY',
        },
        'dry-run': { description: 'Show the call without sending it.', type: 'boolean' },
        ...YES_OPTION,
    },
    path: ['channels', 'send'],
    examples: ['dexto channels send "$CHANNEL_ID" "Example message" --dry-run --json'],
    summary:
        'Send this exact text (or - for stdin) to a channel you are in. Everyone in it sees it. Example: dexto channels send "$CHANNEL_ID" "Shipped." --yes',
    async run(context, input) {
        const channelId = argument(input, 0, 'channel_id');
        const given = argument(input, 1, 'text');
        const text = given === '-' ? await context.runtime.readStdin() : given;
        if (text.trim().length === 0) throw new UsageError('The message is empty.');
        const sendAs = choiceOption(input, 'as', SEND_AS);
        const thread = stringOption(input, 'thread');
        const call = {
            channelId,
            text,
            requestKey: stringOption(input, 'request-key') ?? randomUUID(),
            ...(sendAs === undefined ? {} : { sendAs }),
            ...(thread === undefined ? {} : { threadRootMessageId: thread }),
        };
        if (flag(input, 'dry-run'))
            return context.output.result(
                { dryRun: true, tool: 'dexto_channel_send', arguments: call },
                `Would send ${text.length} characters to channel ${channelId}.`
            );
        await requireLoginScopes(context, ['messages:write']);
        await requireConsent(
            context,
            flag(input, 'yes'),
            `Send this message to channel ${channelId}? Everyone in it sees it.`
        );
        // Said before the call, so a lost response can still be retried without sending twice.
        context.output.note(`Request key: ${call.requestKey}`);
        const value = await queryWorkspaceTool(context, 'dexto_channel_send', {
            ...call,
            confirm: true,
        });
        const sent = SentSchema.parse(value);
        context.output.result(
            { ...sent, requestKey: call.requestKey },
            `Sent message ${sent.messageId}. To retry without sending twice: --request-key ${call.requestKey}`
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

const search: Command = {
    arguments: '<query>',
    path: ['channels', 'search'],
    options: YES_OPTION,
    summary: 'Search joined channels by name.',
    examples: ['dexto channels search general --json'],
    async run(context, input) {
        const query = argument(input, 0, 'query');
        await requireLoginScopes(context, ['messages:read']);
        const { channels, hasMore } = z
            .object({
                channels: z.array(
                    ChannelSchema.pick({ id: true, title: true }).extend({
                        handle: z.string().nullable().optional(),
                    })
                ),
                hasMore: z.boolean().default(false),
            })
            .parse(await queryWorkspaceTool(context, 'dexto_channels_search', { query }));
        context.output.list(
            { data: channels, has_more: hasMore, next_after: null, untrustedContent: true },
            [
                { header: 'id', value: (c) => c.id },
                { header: 'title', value: (c) => c.title ?? '' },
                { header: 'handle', value: (c) => c.handle ?? '' },
            ]
        );
        if (hasMore) context.output.note('More matches exist. Narrow the search.');
    },
};
export const channelCommands: readonly Command[] = [list, search, read, send];

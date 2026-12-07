// `dexto subscriptions`: the person's Claude and ChatGPT subscription accounts, several of each,
// over the Cloud MCP operations that the dashboard and agents use (add-subscription-accounts §3).

import { z } from 'zod';
import { CommandFailure } from '../../failure.js';
import { requireConsent, shellWord } from '../../interaction.js';
import {
    argument,
    flag,
    stringOption,
    UsageError,
    YES_OPTION,
    type Command,
    type CommandContext,
    type CommandInput,
} from '../command.js';
import {
    connectOptions,
    Disconnected,
    signInClaude,
    signInCodex,
    writeResult,
    type SignInStart,
} from './connections.js';
import { queryWorkspaceTool } from './workspace.js';

const Product = z.enum(['chatgpt', 'claude']);
const Window = z
    .object({
        kind: z.string(),
        label: z.string(),
        usedPercent: z.number(),
        resetsAt: z.string().nullable(),
        windowMinutes: z.number().nullable(),
    })
    .passthrough();
const AccountSchema = z
    .object({
        id: z.string(),
        product: Product,
        name: z.string(),
        badge: z.string(),
        enabled: z.boolean(),
        status: z.enum(['connected', 'needs_sign_in']),
        plan: z.string().nullable(),
        usage: z
            .object({
                observedAt: z.string(),
                // Sent once Cloud marks readings older than 10 minutes (add-subscription-accounts 1.3).
                stale: z.boolean().optional(),
                windows: z.array(Window),
            })
            .passthrough()
            .nullable(),
    })
    .passthrough();
const AccountList = z.object({ accounts: z.array(AccountSchema) });
const Updated = z.object({ account: AccountSchema });
type Account = z.output<typeof AccountSchema>;

// dexto_accounts_status: each account's headroom, the account for new work per product and, for a
// chat, the source its last run used. It carries no credentials, so it prints as Cloud sends it.
const StatusAccount = z
    .object({
        id: z.string(),
        product: Product,
        name: z.string(),
        state: z.string(),
        plan: z.string().nullable(),
        headroom: z.number().nullable(),
        bindingWindow: z.string().nullable(),
        nextResetAt: z.string().nullable(),
        stale: z.boolean(),
    })
    .passthrough();
const StatusSchema = z
    .object({
        accounts: z.array(StatusAccount),
        forNewWork: z.array(
            z
                .object({
                    product: Product,
                    sourceId: z.string().nullable(),
                    reason: z.string(),
                    stale: z.boolean(),
                    waitUntil: z.string().nullable(),
                })
                .passthrough()
        ),
        chat: z
            .object({
                sourceId: z.string().nullable(),
                lastRun: z
                    .object({
                        sourceKind: z.string(),
                        sourceId: z.string().nullable(),
                        fellBack: z.boolean(),
                    })
                    .passthrough()
                    .nullable(),
            })
            .passthrough()
            .nullable(),
    })
    .passthrough();
type Status = z.output<typeof StatusSchema>;

const NAME_MAX = 40;

const DRY_RUN = {
    'dry-run': { description: 'Show the call without sending it.', type: 'boolean' },
} as const;

/** The share of a window left, as T3 Code shows it: round(100 - used), clamped. */
function left(account: Account, kind: string): string {
    const window = account.usage?.windows.find((each) => each.kind === kind);
    if (window === undefined) return '-';
    const share = Math.round(100 - Math.min(100, Math.max(0, window.usedPercent)));
    return `${share}% left${account.usage?.stale === true ? ' (stale)' : ''}`;
}

function accountName(value: string): string {
    const name = value.trim();
    if (name.length === 0) throw new UsageError('The account name is empty.');
    if (name.length > NAME_MAX)
        throw new UsageError(`The account name is longer than ${NAME_MAX} characters.`);
    return name;
}

/** The person's account with this id, or a not_found failure that points at the list. */
async function listedAccount(context: CommandContext, sourceId: string): Promise<Account> {
    const account = AccountList.parse(
        await queryWorkspaceTool(context, 'dexto_subscriptions_list', {})
    ).accounts.find((each) => each.id === sourceId);
    if (account === undefined)
        throw new CommandFailure(
            'not_found',
            `No subscription account ${sourceId}.`,
            'dexto subscriptions list'
        );
    return account;
}

/**
 * One account write: shown with --dry-run, else sent, with the account printed back. Cloud refuses
 * an unknown id or a taken name, so a refusal points at the list to pick a valid one.
 */
async function updateAccount(
    context: CommandContext,
    input: CommandInput,
    change: { readonly name: string } | { readonly enabled: boolean },
    done: (account: Account) => string
): Promise<void> {
    const call = { sourceId: argument(input, 0, 'account_id'), ...change };
    if (flag(input, 'dry-run'))
        return writeResult(
            context,
            { dryRun: true, tool: 'dexto_subscription_update', arguments: call },
            `Would change ${call.sourceId}.`
        );
    let result: z.output<typeof Updated>;
    try {
        result = Updated.parse(
            await queryWorkspaceTool(context, 'dexto_subscription_update', call)
        );
    } catch (error) {
        if (!(error instanceof CommandFailure) || error.fix !== null) throw error;
        throw new CommandFailure(error.kind, error.message, 'dexto subscriptions list');
    }
    writeResult(context, result, done(result.account));
}

const list: Command = {
    path: ['subscriptions', 'list'],
    summary:
        'List your Claude and ChatGPT subscription accounts: id, name, badge, on or off, status, plan and the share of each limit left.',
    examples: ['dexto subscriptions list --json'],
    async run(context) {
        const result = AccountList.parse(
            await queryWorkspaceTool(context, 'dexto_subscriptions_list', {})
        );
        if (context.output.json) return writeResult(context, result, '');
        context.output.list({ data: result.accounts }, [
            { header: 'id', value: (account) => account.id },
            { header: 'product', value: (account) => account.product },
            { header: 'badge', value: (account) => account.badge },
            { header: 'name', value: (account) => account.name },
            { header: 'on', value: (account) => (account.enabled ? 'yes' : 'no') },
            { header: 'status', value: (account) => account.status },
            { header: 'plan', value: (account) => account.plan ?? '-' },
            { header: 'session', value: (account) => left(account, 'session') },
            { header: 'weekly', value: (account) => left(account, 'weekly') },
        ]);
    },
};

/** An account as people read it: its name and id, or the bare id once it is gone. */
function named(status: Status, sourceId: string): string {
    const account = status.accounts.find((each) => each.id === sourceId);
    return account === undefined ? sourceId : `${account.name} (${sourceId})`;
}

function statusText(status: Status, chatId: string | undefined): string {
    const lines = ['New work:'];
    for (const pick of status.forNewWork) {
        const choice =
            pick.sourceId === null
                ? `none, ${pick.reason}${pick.waitUntil === null ? '' : ` until ${pick.waitUntil}`}`
                : `${named(status, pick.sourceId)}, ${pick.reason}${pick.stale ? ' (stale)' : ''}`;
        lines.push(`  ${pick.product}: ${choice}`);
    }
    if (chatId === undefined || status.chat === null) return lines.join('\n');
    const { sourceId, lastRun } = status.chat;
    const last =
        lastRun === null
            ? 'none recorded'
            : `${lastRun.sourceKind}${lastRun.sourceId === null ? '' : ` ${named(status, lastRun.sourceId)}`}${lastRun.fellBack ? ', fell back' : ''}`;
    lines.push(
        `Chat ${chatId}: on ${sourceId === null ? 'no account' : named(status, sourceId)}; last run: ${last}`
    );
    return lines.join('\n');
}

const status: Command = {
    path: ['subscriptions', 'status'],
    options: {
        chat: {
            description: "Also show this chat's account and the source its last run used.",
            type: 'string',
            valueName: 'CHAT_ID',
        },
    },
    summary:
        "Show each subscription account's headroom, the account new work uses per product and, with --chat, the source a chat's last run used.",
    examples: [
        'dexto subscriptions status --json',
        'dexto subscriptions status --chat "$CHAT_ID" --json',
    ],
    async run(context, input) {
        const chatId = stringOption(input, 'chat');
        if (chatId !== undefined && !z.string().uuid().safeParse(chatId).success)
            throw new UsageError('--chat takes a chat id (a UUID).');
        const result = StatusSchema.parse(
            await queryWorkspaceTool(
                context,
                'dexto_accounts_status',
                chatId === undefined ? {} : { sessionId: chatId }
            )
        );
        if (context.output.json) return writeResult(context, result, '');
        context.output.list({ data: result.accounts }, [
            { header: 'id', value: (account) => account.id },
            { header: 'product', value: (account) => account.product },
            { header: 'name', value: (account) => account.name },
            { header: 'state', value: (account) => account.state },
            { header: 'plan', value: (account) => account.plan ?? '-' },
            {
                header: 'headroom',
                value: (account) =>
                    account.headroom === null
                        ? '-'
                        : `${account.headroom}% left${account.bindingWindow === null ? '' : ` (${account.bindingWindow})`}${account.stale ? ' (stale)' : ''}`,
            },
            { header: 'resets', value: (account) => account.nextResetAt ?? '-' },
        ]);
        context.output.result(result, statusText(result, chatId));
    },
};

const rename: Command = {
    path: ['subscriptions', 'rename'],
    arguments: '<account_id> <name>',
    options: DRY_RUN,
    summary: `Rename a subscription account (up to ${NAME_MAX} characters, unique per product).`,
    examples: ['dexto subscriptions rename "$ACCOUNT_ID" "Side Pro" --json'],
    run: (context, input) =>
        updateAccount(
            context,
            input,
            { name: accountName(argument(input, 1, 'name')) },
            (account) => `Renamed ${account.id} to ${account.name} (${account.badge}).`
        ),
};

const on: Command = {
    path: ['subscriptions', 'on'],
    arguments: '<account_id>',
    options: DRY_RUN,
    summary: 'Turn a subscription account on, so chats can run on it again.',
    examples: ['dexto subscriptions on "$ACCOUNT_ID" --json'],
    run: (context, input) =>
        updateAccount(context, input, { enabled: true }, (account) => `${account.name} is on.`),
};

const off: Command = {
    path: ['subscriptions', 'off'],
    arguments: '<account_id>',
    options: DRY_RUN,
    summary:
        'Turn a subscription account off: it keeps its sign-in, but no chat runs on it until it is on again.',
    examples: ['dexto subscriptions off "$ACCOUNT_ID" --json'],
    run: (context, input) =>
        updateAccount(context, input, { enabled: false }, (account) => `${account.name} is off.`),
};

const remove: Command = {
    path: ['subscriptions', 'remove'],
    arguments: '<account_id>',
    options: { ...DRY_RUN, ...YES_OPTION },
    summary:
        'Remove a subscription account and its sign-in. Its chats keep their history; its id is never reused.',
    examples: ['dexto subscriptions remove "$ACCOUNT_ID" --yes --json'],
    async run(context, input) {
        const call = { name: argument(input, 0, 'account_id') };
        if (flag(input, 'dry-run'))
            return writeResult(
                context,
                { dryRun: true, tool: 'dexto_connection_disconnect', arguments: call },
                `Would remove ${call.name}.`
            );
        // dexto_connection_disconnect also takes `claude`, `codex` and connector names.
        const account = await listedAccount(context, call.name);
        await requireConsent(
            {
                invocation: context.invocation,
                runtime: { prompt: context.output.json ? null : context.runtime.prompt },
            },
            flag(input, 'yes'),
            `Remove the subscription account ${account.name} (${account.id}) and sign it out.`
        );
        const result = Disconnected.parse(
            await queryWorkspaceTool(context, 'dexto_connection_disconnect', call)
        );
        writeResult(context, result, `Removed ${call.name}.`);
    },
};

const signInOptions = {
    'no-browser': connectOptions['no-browser'],
    'no-wait': connectOptions['no-wait'],
    code: connectOptions.code,
    chat: connectOptions.chat,
    console: connectOptions.console,
};

/** Claude's sign-in, or Codex's device sign-in for a ChatGPT account, which takes no Claude options. */
async function signIn(
    context: CommandContext,
    input: CommandInput,
    product: Account['product'],
    start: SignInStart
): Promise<number> {
    if (product === 'claude') {
        try {
            return await signInClaude(context, input, start);
        } catch (error) {
            // Cloud signs in one Claude account per person for now and refuses naming one as
            // invalid arguments; `dexto connect claude` signs that account in.
            if (
                !(error instanceof CommandFailure) ||
                error.fix !== null ||
                error.kind !== 'invalid_input'
            )
                throw error;
            throw new CommandFailure(error.kind, error.message, 'dexto connect claude');
        }
    }
    const claudeOnly = (['code', 'chat', 'console'] as const).find(
        (name) => input.values[name] !== undefined
    );
    if (claudeOnly !== undefined)
        throw new UsageError(`--${claudeOnly} is only for a Claude account.`);
    return await signInCodex(context, input, start);
}

const add: Command = {
    path: ['subscriptions', 'add'],
    arguments: '<chatgpt|claude>',
    options: {
        name: {
            description: `The new account's name, up to ${NAME_MAX} characters, unique per product.`,
            type: 'string',
            valueName: 'NAME',
        },
        ...signInOptions,
    },
    summary:
        "Add a named Claude or ChatGPT account through the product's own sign-in; credentials stay in Cloud.",
    examples: [
        'dexto subscriptions add chatgpt --name "Side Pro" --no-browser --json',
        'dexto subscriptions add claude --name "Team Max" --no-wait --json',
    ],
    async run(context, input) {
        const product = argument(input, 0, 'product');
        if (product !== 'chatgpt' && product !== 'claude')
            throw new UsageError('Add a chatgpt or claude account.');
        const given = stringOption(input, 'name');
        if (given === undefined)
            throw new UsageError(
                `Name the account with --name, for example: dexto subscriptions add ${product} --name "Work"`
            );
        const name = accountName(given);
        const exitCode = await signIn(context, input, product, {
            account: { name },
            command: `dexto subscriptions add ${product} --name ${shellWord(name)}`,
        });
        // Only a finished sign-in exits 0 without --no-wait; it reports the product, not the account.
        if (exitCode !== 0 || flag(input, 'no-wait')) return exitCode;
        const account = AccountList.parse(
            await queryWorkspaceTool(context, 'dexto_subscriptions_list', {})
        ).accounts.find((each) => each.product === product && each.name === name);
        // A login that is already one of the person's accounts signs that account in again
        // under its own name, and nothing is added.
        if (account === undefined) {
            const message = `That ${product} login is already one of your accounts: it is signed in again under its own name, and no account was added.`;
            writeResult(
                context,
                { outcome: 'existing_account', message, nextCommand: 'dexto subscriptions list' },
                `${message} Next: dexto subscriptions list`
            );
            return 0;
        }
        writeResult(context, { account }, `Added ${account.name} (${account.id}).`);
        return 0;
    },
};

const signInAgain: Command = {
    path: ['subscriptions', 'sign-in'],
    arguments: '<account_id>',
    options: signInOptions,
    summary: 'Sign an existing subscription account in again, keeping its id, name and chats.',
    examples: ['dexto subscriptions sign-in "$ACCOUNT_ID" --no-browser --json'],
    async run(context, input) {
        const sourceId = argument(input, 0, 'account_id');
        const account = await listedAccount(context, sourceId);
        return await signIn(context, input, account.product, {
            account: { sourceId },
            command: `dexto subscriptions sign-in ${shellWord(sourceId)}`,
        });
    },
};

export const subscriptionCommands: readonly Command[] = [
    list,
    status,
    rename,
    on,
    off,
    remove,
    add,
    signInAgain,
];

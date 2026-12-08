// Discover local chats, import them, and start cloud chats with owned computer and browser choices.

import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { requireConsent, rerunWith, shellWord } from '../../interaction.js';
import { CommandFailure, EXIT_CODES, type FailureKind } from '../../failure.js';
import { chatMoveCommands } from './chat-move.js';

import { z } from 'zod';
import { CloudApiError } from '@dexto/cloud-client';

import {
    argument,
    boundedOption,
    flag,
    MissingScopeFailure,
    stringOption,
    UsageError,
    YES_OPTION,
    type Command,
    type CommandContext,
    type CommandInput,
    type OptionSpec,
} from '../command.js';
import {
    findLocalChats,
    localChatMatcher,
    type LocalChatQuery,
    type LocalChatScan,
} from '../../import/local-chats.js';
import { toImportInput, type ChatImportInput } from '../../import/redaction.js';
import {
    LOCAL_CHAT_SOURCES,
    type LocalChat,
    type LocalChatSource,
} from '../../import/transcript.js';
import { queryWorkspaceTool, WorkspaceToolFailure } from './workspace.js';
import { requireLoginScopes } from './deploys.js';
import { safeJson } from '@dexto/tui/signal-text';
import { importClaudeExport } from './claude-export.js';
import { ImportedSchema, type ImportedChat } from './import-client.js';
import { readClaudeExport } from '../../import/claude-export.js';

const FIND_OPTIONS = {
    dir: {
        description:
            'Read sessions from this folder (default: $CLAUDE_CONFIG_DIR/projects or ~/.claude/projects; $CODEX_HOME/sessions or ~/.codex/sessions).',
        type: 'string',
        valueName: 'PATH',
    },
    from: {
        description: `Where the chats are: ${LOCAL_CHAT_SOURCES.join(', ')} or claude-export (followed by export.zip).`,
        type: 'string',
        valueName: 'SOURCE',
    },
    folder: {
        description:
            'Only sessions run in this folder or inside it, such as . for this repository.',
        type: 'string',
        valueName: 'PATH',
    },
    since: {
        description: 'Only sessions with a turn on or after this date, such as 2026-10-01.',
        type: 'string',
        valueName: 'DATE',
    },
} as const satisfies Record<string, OptionSpec>;

function localQuery(input: CommandInput): LocalChatQuery {
    const from = stringOption(input, 'from');
    if (from === undefined)
        throw new UsageError(`--from is required: ${LOCAL_CHAT_SOURCES.join(' or ')}.`);
    const source = LOCAL_CHAT_SOURCES.find((each) => each === from);
    if (source === undefined)
        throw new UsageError(`--from takes ${LOCAL_CHAT_SOURCES.join(' or ')}, not ${from}.`);
    const since = stringOption(input, 'since') ?? null;
    if (since !== null && Number.isNaN(new Date(since).getTime()))
        throw new UsageError('--since must be a date, such as 2026-10-01.');
    return {
        dir: stringOption(input, 'dir') ?? null,
        folder: stringOption(input, 'folder') ?? null,
        since,
        source,
    };
}

function sourceName(source: LocalChatSource): string {
    return source === 'claude-code' ? 'Claude Code' : 'Codex';
}

const local: Command = {
    arguments: '[export.zip]',
    options: FIND_OPTIONS,
    path: ['chat', 'local'],
    summary:
        'List Claude Code or Codex chats on this machine, newest first, to pick some for chat import.',
    async run(context, input) {
        if (stringOption(input, 'from') === 'claude-export') {
            context.output.record(await readClaudeExport(argument(input, 0, 'export.zip')));
            return 0;
        }
        const scan = await findLocalChats(context.runtime, localQuery(input));
        noteScan(context, scan);
        context.output.list(
            {
                data: scan.chats.map((chat) => ({
                    cwd: chat.cwd,
                    id: chat.id,
                    messages: chat.messages.length,
                    path: chat.path,
                    pullRequests: chat.pullRequests,
                    repository: chat.repository,
                    source: chat.source,
                    startedAt: chat.startedAt,
                    title: chat.title,
                    updatedAt: chat.updatedAt,
                })),
            },
            [
                { header: 'id', value: (row) => row.id },
                { header: 'title', value: (row) => row.title },
                { header: 'messages', value: (row) => row.messages },
                { header: 'updated', value: (row) => row.updatedAt },
                { header: 'folder', value: (row) => row.cwd },
            ]
        );
        return 0;
    },
};

interface SessionResult {
    readonly chatId?: string;
    readonly continuation?: ImportedChat['continuation'];
    readonly id: string;
    /** How many of the session's oldest messages were left out to fit the import's bounds. */
    readonly leftOut?: number;
    readonly messages?: number;
    readonly reason?: string;
    readonly redactions?: Readonly<Record<string, number>>;
    readonly status: 'already_imported' | 'failed' | 'imported' | 'ready' | 'skipped';
    readonly title?: string;
    readonly truncated?: number;
    readonly url?: string;
}

const importChats: Command = {
    arguments: '[export.zip] [session_ids...]',
    options: {
        ...FIND_OPTIONS,
        all: { description: 'Import every session chat local lists.', type: 'boolean' },
        'dry-run': {
            description: 'Send nothing; show what each import would send and what was redacted.',
            type: 'boolean',
        },
        ...YES_OPTION,
    },
    path: ['chat', 'import'],
    summary:
        'Import local Claude Code/Codex chats or a Claude export ZIP as private chats, redacted here first.',
    async run(context, input) {
        if (stringOption(input, 'from') === 'claude-export') {
            return importClaudeExport(context, input);
        }
        const query = localQuery(input);
        const ids = input.positionals;
        const all = flag(input, 'all');
        // A person at a terminal who named nothing chooses here; an agent, a pipe or --yes is never asked.
        const prompt =
            context.output.json || !context.runtime.stdoutIsTerminal || flag(input, 'yes')
                ? null
                : context.runtime.prompt;
        const picking = ids.length === 0 && !all;
        if (picking && prompt === null)
            throw new UsageError(
                'Name the sessions to import, by the ids chat local lists, or pass --all (with --folder . or --since DATE to narrow it).'
            );
        const scan = await findLocalChats(context.runtime, query);
        noteScan(context, scan);
        const found = scan.chats;
        const chosen =
            picking && prompt !== null
                ? await pickChats(context, prompt, query.source, found)
                : all
                  ? found
                  : ids.map((id) => found.find((chat) => chat.id === id) ?? id);
        const planned = chosen.map((chat) => plan(chat, query.source));
        const sending = planned.filter((each) => each.input !== null);
        if (flag(input, 'dry-run') || sending.length === 0) {
            report(
                context,
                planned.map((each) => each.result)
            );
            return flag(input, 'dry-run') || planned.length === 0 ? 0 : 1;
        }
        // What was picked, as the dry run shows it, before asking to send it.
        if (picking)
            report(
                context,
                planned.map((each) => each.result)
            );
        const messages = sending.reduce((sum, each) => sum + (each.result.messages ?? 0), 0);
        const redacted = sending.reduce(
            (sum, each) =>
                sum + Object.values(each.result.redactions ?? {}).reduce((one, n) => one + n, 0),
            0
        );
        await requireConsent(
            context,
            flag(input, 'yes'),
            `Upload ${sending.length} ${sourceName(query.source)} chat${sending.length === 1 ? '' : 's'} (${messages} messages, ${redacted} secrets redacted) as your private Dexto chats?`
        );

        const finished = await Promise.all(
            planned.map(async ({ input: sent, result }): Promise<SessionResult> => {
                if (sent === null) return result;
                try {
                    const imported = ImportedSchema.parse(
                        await queryWorkspaceTool(context, 'dexto_chat_import', sent)
                    );
                    return {
                        ...result,
                        ...(imported.continuation === undefined
                            ? {}
                            : { continuation: imported.continuation }),
                        chatId: imported.session.id,
                        status: imported.status,
                        url: imported.url,
                    };
                } catch (error) {
                    // A missing permission fails every import alike: exit 3 with the sign-in that fixes it.
                    if (error instanceof MissingScopeFailure) throw error;
                    return {
                        ...result,
                        reason: error instanceof Error ? error.message : 'The import failed.',
                        status: 'failed',
                    };
                }
            })
        );
        report(context, finished);
        return finished.some((result) => result.status === 'failed' || result.status === 'skipped')
            ? 1
            : 0;
    },
};

type Prompt = NonNullable<CommandContext['runtime']['prompt']>;

/** Asks which sessions to import: all, this folder's, those since a date, or ones picked by number. */
async function pickChats(
    context: CommandContext,
    prompt: Prompt,
    source: LocalChatSource,
    found: readonly LocalChat[]
): Promise<readonly LocalChat[]> {
    const name = sourceName(source);
    if (found.length === 0) {
        context.output.note(`No ${name} chats found on this machine.`);
        return [];
    }
    context.runtime.writeOutput(
        [
            `${found.length} ${name} chat${found.length === 1 ? '' : 's'} found. Which should come to Dexto?`,
            '  1. All of them',
            `  2. Only this folder (${path.resolve('.')})`,
            '  3. Since a date',
            '  4. Let me pick',
            '',
        ].join('\n')
    );
    const choice = await ask(prompt, 'Choose 1-4: ', (answer) =>
        ['1', '2', '3', '4'].includes(answer) ? answer : null
    );
    if (choice === '1') return found;
    if (choice === '2' || choice === '3') {
        // `found` already holds the command line's filters; narrow within it, never beyond it.
        const matches = localChatMatcher(
            choice === '2'
                ? { folder: '.', since: null }
                : {
                      folder: null,
                      since: await ask(prompt, 'Since which date (YYYY-MM-DD)? ', (answer) =>
                          Number.isNaN(new Date(answer).getTime()) ? null : answer
                      ),
                  }
        );
        const narrowed = found.filter((chat) => matches(chat.updatedAt, chat.cwd));
        if (narrowed.length === 0) context.output.note(`No ${name} chats match.`);
        return narrowed;
    }
    context.runtime.writeOutput(
        `${found
            .map(
                (chat, index) =>
                    `${String(index + 1).padStart(4)}. ${shortTitle(chat.title)}  ${chat.updatedAt.slice(0, 10)}, ${chat.messages.length} messages`
            )
            .join('\n')}\n`
    );
    const picked = await ask(prompt, 'Which ones? Numbers or ranges, such as 1 3 5-7: ', (answer) =>
        pickedNumbers(answer, found.length)
    );
    return found.filter((_, index) => picked.includes(index + 1));
}

/** Asks until the answer reads; an empty answer stops, as declining does. */
async function ask<T>(
    prompt: Prompt,
    question: string,
    read: (answer: string) => T | null
): Promise<T> {
    for (;;) {
        const answer = (await prompt(question, { secret: false })).trim();
        if (answer === '') throw new CommandFailure('needs_confirmation', 'Not done.', null);
        const value = read(answer);
        if (value !== null) return value;
    }
}

/** `1 3 5-7` as the numbers 1, 3, 5, 6, 7, each from 1 to `count`; null when any part doesn't read. */
function pickedNumbers(answer: string, count: number): number[] | null {
    const numbers: number[] = [];
    for (const part of answer.split(/[\s,]+/u)) {
        const range = /^(\d+)(?:-(\d+))?$/u.exec(part);
        if (range === null) return null;
        const first = Number(range[1]);
        const last = Number(range[2] ?? range[1]);
        if (first < 1 || last > count || first > last) return null;
        for (let number = first; number <= last; number += 1) numbers.push(number);
    }
    return numbers;
}

function shortTitle(title: string): string {
    const line = title.replace(/\s+/gu, ' ').trim();
    return line.length <= 70 ? line : `${line.slice(0, 69)}…`;
}

/** What importing one chosen session would send, or why it can't go. */
function plan(
    chat: LocalChat | string,
    source: LocalChatSource
): { input: ChatImportInput | null; result: SessionResult } {
    if (typeof chat === 'string')
        return {
            input: null,
            result: {
                id: chat,
                reason: `No ${sourceName(source)} session with this id matches here.`,
                status: 'skipped',
            },
        };
    const prepared = toImportInput(chat);
    if (prepared.kind === 'skipped')
        return {
            input: null,
            result: { id: chat.id, reason: prepared.reason, status: 'skipped', title: chat.title },
        };
    return {
        input: prepared.input,
        result: {
            id: chat.id,
            leftOut: prepared.leftOut,
            messages: prepared.input.messages.length,
            redactions: prepared.redactions,
            status: 'ready',
            title: prepared.input.title,
            truncated: prepared.truncated,
        },
    };
}

/** What the scan found that its chats don't show, such as Codex history it can't read yet. */
function noteScan(context: CommandContext, scan: LocalChatScan): void {
    for (const notice of scan.notices) context.output.note(notice.message);
}

function report(context: CommandContext, sessions: readonly SessionResult[]): void {
    context.output.result(
        { sessions },
        sessions
            .map((session) =>
                [
                    `${session.status.padEnd(16)} ${session.id}`,
                    session.title === undefined ? '' : `  ${session.title}`,
                    session.url === undefined ? '' : `  ${session.url}`,
                    session.reason === undefined ? '' : `  ${session.reason}`,
                    session.status === 'ready' ? `  ${readyLine(session)}` : '',
                ].join('')
            )
            .join('\n')
    );
}

function readyLine(session: SessionResult): string {
    const redactions = Object.entries(session.redactions ?? {})
        .map(([kind, count]) => `${count} ${kind}`)
        .join(', ');
    return [
        `${session.messages ?? 0} messages`,
        redactions === '' ? 'nothing redacted' : `redacted ${redactions}`,
        session.truncated ? `${session.truncated} cut to size` : '',
        session.leftOut ? `first ${session.leftOut} left out` : '',
    ]
        .filter((part) => part !== '')
        .join('; ');
}

const ListComputersActionSchema = z.object({
    tool: z.literal('dexto_chat_computers_list'),
    arguments: z.object({}).strict(),
});
const ListProfilesActionSchema = z.object({
    tool: z.literal('dexto_chat_browser_profiles_list'),
    arguments: z.object({}).strict(),
});
const ChatStartRefusalSchema = z.discriminatedUnion('outcome', [
    z.object({
        outcome: z.enum(['computer_not_found', 'computer_offline']),
        nextAction: ListComputersActionSchema,
    }),
    z.object({
        outcome: z.enum(['computer_incompatible', 'feature_denied']),
        nextAction: z.null(),
    }),
    z.object({
        outcome: z.enum(['profile_not_found', 'profile_busy', 'profile_unavailable']),
        nextAction: ListProfilesActionSchema,
    }),
]);
const StartedChatSchema = z.object({
    session: z
        .object({
            id: z.string(),
            title: z.string().nullable(),
            url: z.string(),
            status: z.string(),
        })
        .passthrough(),
});
const ChatStartResultSchema = z.union([StartedChatSchema, ChatStartRefusalSchema]);
const ComputersSchema = z
    .object({
        computers: z.array(
            z
                .object({
                    id: z.string(),
                    name: z.string(),
                    platform: z.string(),
                    presence: z.enum(['online', 'offline', 'unknown']),
                    compatible: z.boolean(),
                    feature: z.object({ enabled: z.boolean() }).passthrough(),
                })
                .passthrough()
        ),
    })
    .passthrough();
const AgentsSchema = z
    .object({
        agents: z.array(
            z
                .object({
                    id: z.string(),
                    name: z.string(),
                    description: z.string().nullish(),
                    isSystem: z.boolean(),
                })
                .passthrough()
        ),
    })
    .passthrough();
const BrowserProfilesSchema = z
    .object({
        profiles: z.array(
            z.object({ id: z.string(), name: z.string(), available: z.boolean() }).passthrough()
        ),
    })
    .passthrough();
const LOCATION_MESSAGES: Record<z.output<typeof ChatStartRefusalSchema>['outcome'], string> = {
    computer_not_found: 'That connected computer was not found.',
    computer_offline:
        'That connected computer is offline. Connect it or choose an online computer.',
    computer_incompatible: 'Update the connected computer runner before using it for a chat.',
    feature_denied:
        'Connected computers are not enabled for this account. Ask for access before selecting one.',
    profile_not_found: 'That browser profile was not found.',
    profile_busy: 'That browser profile is in use. Choose another or retry after its lease ends.',
    profile_unavailable: 'That browser profile cannot be used on this hosted computer.',
};

const FollowResultSchema = z
    .object({
        outcome: z.enum(['done', 'failed', 'cancelled', 'running', 'needs_input']),
        running: z.boolean(),
        cursor: z.string(),
        hasMore: z.boolean(),
        session: z.object({ id: z.string(), status: z.string().optional() }),
        nextAction: z
            .object({ instruction: z.string().optional() })
            .passthrough()
            .nullable()
            .optional(),
        events: z.array(z.unknown()),
        answer: z.string().nullable(),
        artifacts: z.array(z.unknown()),
        usage: z
            .object({
                billingRoutes: z
                    .array(
                        z
                            .object({
                                provider: z.string(),
                                billingMode: z.string(),
                                authMethodId: z.string().nullable(),
                                billedPlans: z.array(z.string()),
                                creditsUsd: z.number(),
                                allowanceUsd: z.number(),
                                callsWithoutLedger: z.number(),
                            })
                            .passthrough()
                    )
                    .optional(),
            })
            .passthrough()
            .nullable(),
    })
    .passthrough();

const FOLLOW_OPTIONS: Record<string, OptionSpec> = {
    timeout: {
        type: 'string',
        valueName: 'SECONDS',
        description:
            'Stop following after this many seconds; exit 6 if still running. Default: wait until finished.',
    },
};

function followDeadline(input: CommandInput): number {
    const timeout = stringOption(input, 'timeout');
    if (timeout === undefined) return Infinity;
    const seconds = Number(timeout);
    if (!Number.isFinite(seconds) || seconds < 0)
        throw new UsageError('--timeout must be a nonnegative number of seconds.');
    return Date.now() + seconds * 1000;
}

function readableChatEvent(event: unknown): string {
    const summary = z
        .object({
            type: z.string().optional(),
            sequence: z.number().optional(),
            payload: z.unknown().optional(),
        })
        .safeParse(event);
    if (!summary.success) return 'Chat update';
    const { type, sequence, payload } = summary.data;
    const text =
        typeof payload === 'object' &&
        payload !== null &&
        'text' in payload &&
        typeof payload.text === 'string'
            ? payload.text
            : '';
    return `${sequence === undefined ? '' : `${sequence} · `}${type ?? 'Chat update'}${text === '' ? '' : `: ${text}`}`;
}

async function followChat(
    context: CommandContext,
    sessionId: string,
    cursor: string | undefined,
    deadline: number,
    firstTool: 'dexto_chat_wait' | 'dexto_chat_follow' = 'dexto_chat_follow'
): Promise<number> {
    let tool = firstTool;
    let timedOut = false;
    let failures = 0;
    let retryBudgetMs = 30_000;
    try {
        for (;;) {
            context.runtime.signal.throwIfAborted();
            const remainingMs = Math.max(0, deadline - Date.now());
            const waitSeconds = Math.min(25, Math.ceil(remainingMs / 1000));
            const read = new AbortController();
            const onInterrupt = () => read.abort(context.runtime.signal.reason);
            context.runtime.signal.addEventListener('abort', onInterrupt, { once: true });
            let readTimedOut = false;
            // Bound stalled reads too, with a small transport grace beyond the server's budget.
            const timer = setTimeout(
                () => {
                    readTimedOut = true;
                    read.abort();
                },
                Math.min(remainingMs, waitSeconds * 1000 + 1_500)
            );
            let page: z.output<typeof FollowResultSchema>;
            try {
                page = FollowResultSchema.parse(
                    await queryWorkspaceTool(
                        { ...context, runtime: { ...context.runtime, signal: read.signal } },
                        tool,
                        { sessionId, ...(cursor === undefined ? {} : { cursor }), waitSeconds }
                    )
                );
            } catch (error) {
                context.runtime.signal.throwIfAborted();
                if (Date.now() >= deadline) {
                    timedOut = true;
                    throw error;
                }
                const transient =
                    error instanceof CloudApiError
                        ? error.status === 429 || (error.status >= 500 && error.status <= 599)
                        : error instanceof Error &&
                          !(error instanceof CommandFailure) &&
                          /network|connection|socket|fetch|ECONN|ETIMEDOUT/iu.test(error.message);
                if ((!readTimedOut && !transient) || failures >= 3) throw error;
                const delay = readTimedOut
                    ? 0
                    : Math.max(
                          500 * 2 ** failures,
                          error instanceof CloudApiError ? (error.retryAfterSeconds ?? 0) * 1000 : 0
                      );
                failures++;
                if (delay >= deadline - Date.now()) {
                    throw error;
                }
                if (delay > retryBudgetMs) throw error;
                retryBudgetMs -= delay;
                await context.runtime.sleep(delay);
                continue;
            } finally {
                clearTimeout(timer);
                context.runtime.signal.removeEventListener('abort', onInterrupt);
            }
            failures = 0;
            retryBudgetMs = 30_000;
            tool = 'dexto_chat_follow';
            for (const event of page.events) {
                if (context.output.json)
                    context.runtime.writeOutput(`${safeJson({ type: 'event', event }, 0)}\n`);
                else context.runtime.writeOutput(`${readableChatEvent(event)}\n`);
            }
            cursor = page.cursor;
            if (
                page.outcome === 'needs_input' ||
                (!page.running && !page.hasMore) ||
                Date.now() >= deadline
            ) {
                const { events: _events, ...result } = page;
                if (context.output.json)
                    context.runtime.writeOutput(`${safeJson({ ...result, type: 'final' }, 0)}\n`);
                else
                    context.output.result(
                        result,
                        `${page.answer ?? ''}\nArtifacts: ${JSON.stringify(page.artifacts)}\nRecorded billing routes (usage may be incomplete): ${page.usage?.billingRoutes?.length ? JSON.stringify(page.usage.billingRoutes) : 'unknown (no recorded routes)'}\nUsage: ${JSON.stringify(page.usage)}\nOutcome: ${page.outcome}\n${page.nextAction?.instruction ?? ''}\nCursor: ${cursor}`
                    );
                return page.outcome === 'failed' || page.outcome === 'cancelled'
                    ? 1
                    : page.outcome === 'needs_input' || page.running || page.hasMore
                      ? 6
                      : 0;
            }
        }
    } catch (error) {
        // A read failure must never reach the outer grant-and-rerun path after a billable start.
        const interrupted = context.runtime.signal.aborted;
        const failure =
            error instanceof CommandFailure
                ? error
                : new CommandFailure(
                      'failed',
                      error instanceof Error ? error.message : 'Following the chat failed.',
                      null
                  );
        const result = {
            ...(interrupted
                ? { outcome: 'running', interrupted: true }
                : timedOut
                  ? { outcome: 'running', timedOut: true }
                  : {
                        outcome: 'error',
                        error: { kind: failure.kind, message: failure.message, fix: failure.fix },
                    }),
            session: { id: sessionId },
            cursor: cursor ?? null,
            nextAction: {
                tool: 'dexto_chat_follow',
                arguments: { sessionId, ...(cursor === undefined ? {} : { cursor }) },
            },
            type: 'final',
        };
        if (context.output.json) context.runtime.writeOutput(`${safeJson(result, 0)}\n`);
        else
            context.output.result(
                result,
                `Stopped following ${sessionId}.\n${interrupted ? 'Interrupted.' : timedOut ? 'Read deadline reached.' : failure.message}\n${interrupted || timedOut || failure.fix === null ? '' : `${failure.fix}\n`}Resume: dexto chat follow ${sessionId}${cursor === undefined ? '' : ` --cursor ${cursor}`}`
            );
        return interrupted ? 130 : timedOut ? 6 : EXIT_CODES[failure.kind];
    }
}

const follow: Command = {
    path: ['chat', 'follow'],
    arguments: '<id>',
    summary:
        'Follow chat events and recorded run billing routes; Ctrl-C stops following without cancelling the chat.',
    options: {
        ...FOLLOW_OPTIONS,
        cursor: {
            type: 'string',
            valueName: 'CURSOR',
            description: 'Resume after a cursor returned by chat follow or start --wait.',
        },
    },
    run: (context, input) =>
        followChat(
            context,
            argument(input, 0, 'id'),
            stringOption(input, 'cursor'),
            followDeadline(input)
        ),
};

const ChatSessionSchema = z
    .object({ id: z.string(), title: z.string().nullable(), url: z.string() })
    .passthrough();
// dexto_chat_send queues a message on a running chat, answers a question it asked, or, when it
// is idle, continues it: `accepted` started its next turn; `active` found another turn first.
const ChatSendResultSchema = z.union([
    z
        .object({
            reply: z
                .object({
                    delivery: z.enum(['queued', 'answered', 'declined_with_answer']),
                    queue: z.enum(['steer', 'follow-up']).optional(),
                })
                .passthrough(),
            session: ChatSessionSchema,
        })
        .passthrough(),
    z.object({ status: z.enum(['accepted', 'active']), session: ChatSessionSchema }).passthrough(),
]);
const ChatCancelResultSchema = z
    .object({ run: z.object({ id: z.string() }).passthrough(), session: ChatSessionSchema })
    .passthrough();

/**
 * The chat's latest durable event cursor, so a wait after a send prints only what follows it.
 * Follow has no "from the end" read, so this pages to the end: one call per 100 events.
 */
async function latestCursor(context: CommandContext, sessionId: string): Promise<string> {
    let cursor: string | undefined;
    for (;;) {
        const page = FollowResultSchema.parse(
            await queryWorkspaceTool(context, 'dexto_chat_follow', {
                sessionId,
                ...(cursor === undefined ? {} : { cursor }),
                waitSeconds: 0,
            })
        );
        if (!page.hasMore) return page.cursor;
        cursor = page.cursor;
    }
}

/** Interactive consent at a terminal only: under --json, as without one, --yes is required. */
function consentContext(context: CommandContext) {
    return {
        invocation: context.invocation,
        runtime: { prompt: context.output.json ? null : context.runtime.prompt },
    };
}

const send: Command = {
    path: ['chat', 'send'],
    arguments: '<chat_id> <message>',
    summary:
        'Message a cloud chat: it steers the current turn, or with --follow-up waits for the next; an idle chat starts its next turn. Requires sessions:write.',
    options: {
        ...FOLLOW_OPTIONS,
        'follow-up': {
            type: 'boolean',
            description: 'Wait until the current work ends instead of steering it.',
        },
        model: {
            type: 'string',
            valueName: 'ID',
            description: 'Switch the chat to this model from dexto chat models.',
        },
        wait: {
            type: 'boolean',
            description:
                'Wait for the turn your message joins to finish; --json prints NDJSON. Not with --follow-up.',
        },
        ...YES_OPTION,
    },
    examples: [
        'dexto chat send "$CHAT_ID" "Also update the docs" --yes',
        'dexto chat send "$CHAT_ID" "Now run the tests" --wait --json --yes',
        'dexto chat send "$CHAT_ID" "Then open a PR" --follow-up --yes',
    ],
    async run(context, input) {
        const sessionId = argument(input, 0, 'chat_id');
        const message = argument(input, 1, 'message');
        const model = stringOption(input, 'model');
        const followUp = flag(input, 'follow-up');
        const wait = flag(input, 'wait');
        // A follow-up joins a turn that has not started, so there is no turn to wait on yet.
        if (wait && followUp)
            throw new UsageError(
                '--wait follows the turn your message joins; a --follow-up starts later. Send it, then run dexto chat follow.'
            );
        const deadline = followDeadline(input);
        await requireLoginScopes(
            context,
            wait ? ['sessions:write', 'sessions:read'] : ['sessions:write']
        );
        await requireConsent(
            consentContext(context),
            flag(input, 'yes'),
            `Send this message to the chat ${sessionId}?`
        );
        // Read before sending: a failed read leaves nothing sent.
        const cursor = wait ? await latestCursor(context, sessionId) : null;
        // Send once. The wait below only reads, so a failed read never sends again.
        const raw = await queryWorkspaceTool(context, 'dexto_chat_send', {
            sessionId,
            message,
            queue: followUp ? 'follow-up' : 'steer',
            ...(model === undefined ? {} : { model }),
        });
        const parsed = ChatSendResultSchema.safeParse(raw);
        if (!parsed.success)
            throw new CommandFailure(
                'failed',
                "Dexto didn't return a valid chat send result.",
                null
            );
        const result = parsed.data;
        const name = result.session.title ?? result.session.id;
        if ('status' in result && result.status === 'active') {
            if (context.output.json) context.output.result(result, '');
            throw new CommandFailure(
                'failed',
                `Not sent: ${name} started another turn first. Send it again to steer that turn.`,
                null
            );
        }
        if (cursor !== null) return followChat(context, result.session.id, cursor, deadline);
        const what =
            'status' in result
                ? 'It started its next turn.'
                : result.reply.delivery === 'queued'
                  ? result.reply.queue === 'follow-up'
                      ? 'Queued for after its current work.'
                      : 'Queued to steer its current turn.'
                  : 'It answered the question the chat asked.';
        context.output.result(result, `Sent to ${name}. ${what}\n${result.session.url}`);
        return 0;
    },
};

// dexto_chat_continue starts the next turn of an inactive chat: `accepted` (`replayed` when this
// key already started it), or `active` with what to do instead while another turn runs.
const ChatContinueResultSchema = z.discriminatedUnion('status', [
    z
        .object({
            status: z.literal('accepted'),
            replayed: z.boolean(),
            run: z.object({ id: z.string() }).passthrough(),
            session: ChatSessionSchema,
        })
        .passthrough(),
    z
        .object({ status: z.literal('active'), session: ChatSessionSchema, nextAction: z.string() })
        .passthrough(),
]);

const continueChat: Command = {
    path: ['chat', 'continue'],
    arguments: '<chat_id> <message>',
    summary:
        'Continue an inactive cloud chat with its context and artifacts, optionally on another model. Requires sessions:write.',
    options: {
        model: {
            type: 'string',
            valueName: 'ID',
            description: 'Switch the chat to this model from dexto chat models first.',
        },
        'idempotency-key': {
            type: 'string',
            valueName: 'KEY',
            description:
                'Up to 128 characters: running again with the same key and message never starts a second turn. Omitted, one is picked and printed.',
        },
        ...YES_OPTION,
    },
    examples: [
        'dexto chat continue "$CHAT_ID" "Pick up where you left off" --yes',
        'dexto chat continue "$CHAT_ID" "Try it on this model" --model "$MODEL_ID" --json --yes',
        'dexto chat continue "$CHAT_ID" "Next step" --idempotency-key next-1 --json --yes',
    ],
    jsonOutput: {
        description:
            'The accepted run and chat, or the running chat with its next action, plus the idempotencyKey used.',
        schema: z.toJSONSchema(ChatContinueResultSchema),
    },
    async run(context, input) {
        const sessionId = argument(input, 0, 'chat_id');
        const message = argument(input, 1, 'message');
        const model = stringOption(input, 'model');
        const given = stringOption(input, 'idempotency-key');
        const idempotencyKey = given ?? `cli-${randomUUID()}`;
        await requireLoginScopes(context, ['sessions:write']);
        await requireConsent(
            consentContext(context),
            flag(input, 'yes'),
            `Continue the chat ${sessionId} with this message?`
        );
        let parsed: z.output<typeof ChatContinueResultSchema>;
        try {
            parsed = ChatContinueResultSchema.parse(
                await queryWorkspaceTool(context, 'dexto_chat_continue', {
                    sessionId,
                    message,
                    idempotencyKey,
                    ...(model === undefined ? {} : { model }),
                })
            );
        } catch (error) {
            if (error instanceof WorkspaceToolFailure && error.data.kind === 'conflict')
                throw new CommandFailure('conflict', error.message, null);
            // A refusal is certain. Anything else, an unreadable answer included, may have started
            // the turn: the same key and message, sent again, return that turn instead of another.
            if (
                error instanceof WorkspaceToolFailure ||
                (error instanceof CommandFailure && error.kind !== 'failed')
            )
                throw error;
            const lead =
                error instanceof z.ZodError
                    ? "Dexto didn't return a valid chat continue result."
                    : error instanceof Error
                      ? error.message
                      : String(error);
            throw new CommandFailure(
                'failed',
                `${lead} The chat may have continued: run it again with the same key to find out.`,
                given === undefined
                    ? rerunWith(context, '--idempotency-key', idempotencyKey)
                    : rerunWith(context)
            );
        }
        const result = { ...parsed, idempotencyKey };
        const name = result.session.title ?? result.session.id;
        if (result.status === 'active') {
            if (context.output.json) context.output.result(result, '');
            throw new CommandFailure(
                'conflict',
                `Not continued: ${name} is running. ${result.nextAction} From here: dexto chat send ${shellWord(result.session.id)} <message>.`,
                null
            );
        }
        const what = result.replayed ? 'Already continued with this key' : 'Continued';
        context.output.result(
            result,
            `${what} ${name}: run ${result.run.id}. Follow it: dexto chat follow ${shellWord(result.session.id)}\n${result.session.url}\nIdempotency key: ${idempotencyKey} (the same key and message never start a second turn)`
        );
        return 0;
    },
};

const cancel: Command = {
    path: ['chat', 'cancel'],
    arguments: '<chat_id>',
    summary:
        "Stop a cloud chat's current run; the chat stays and can be messaged again. Requires sessions:write.",
    options: YES_OPTION,
    examples: ['dexto chat cancel "$CHAT_ID" --yes', 'dexto chat cancel "$CHAT_ID" --json --yes'],
    async run(context, input) {
        const sessionId = argument(input, 0, 'chat_id');
        await requireLoginScopes(context, ['sessions:write']);
        await requireConsent(
            consentContext(context),
            flag(input, 'yes'),
            `Stop the current run of the chat ${sessionId}?`
        );
        let raw: unknown;
        try {
            raw = await queryWorkspaceTool(context, 'dexto_chat_cancel', { sessionId });
        } catch (error) {
            // dexto_chat_cancel refuses `unavailable` only for a chat with no active run (a missing
            // one is `not_found`): nothing to stop, which is not a failure.
            if (!(error instanceof WorkspaceToolFailure) || error.data.kind !== 'unavailable')
                throw error;
            context.output.result(
                { cancelled: false, session: { id: sessionId } },
                `No run was active in ${sessionId}.`
            );
            return 0;
        }
        const parsed = ChatCancelResultSchema.safeParse(raw);
        if (!parsed.success)
            throw new CommandFailure(
                'failed',
                "Dexto didn't return a valid chat cancel result.",
                null
            );
        const result = parsed.data;
        context.output.result(
            { cancelled: true, ...result },
            `Stopped the run of ${result.session.title ?? result.session.id}.`
        );
        return 0;
    },
};

const fork: Command = {
    path: ['chat', 'fork'],
    arguments: '<chat_id>',
    summary:
        'Fork your cloud chat from a message, leaving the original unchanged. Requires sessions:write.',
    examples: [
        'dexto chat fork "$CHAT_ID" --yes --json',
        'dexto chat fork "$CHAT_ID" --message "$MESSAGE_ID" --yes',
        'dexto chat fork "$CHAT_ID" --dry-run',
    ],
    jsonOutput: {
        description: 'The new chat, including its id, title and URL.',
        schema: z.toJSONSchema(z.object({ session: ChatSessionSchema }).passthrough()),
    },
    options: {
        message: {
            type: 'string',
            valueName: 'MESSAGE_ID',
            description: 'Fork through this message instead of the latest.',
        },
        'dry-run': { type: 'boolean', description: 'Show the call without sending it.' },
        ...YES_OPTION,
    },
    async run(context, input) {
        const sessionId = argument(input, 0, 'chat_id');
        const messageId = stringOption(input, 'message');
        if (messageId !== undefined && messageId.trim().length === 0)
            throw new UsageError('--message must be a non-empty message id.');
        const call = { sessionId, ...(messageId === undefined ? {} : { messageId }) };
        if (flag(input, 'dry-run')) {
            context.output.result(
                { dryRun: true, tool: 'dexto_chat_fork', arguments: call },
                `Would call dexto_chat_fork with ${JSON.stringify(call)}.`
            );
            return 0;
        }
        await requireLoginScopes(context, ['sessions:write']);
        await requireConsent(
            consentContext(context),
            flag(input, 'yes'),
            `Fork the chat ${sessionId}?`
        );
        let raw: unknown;
        try {
            raw = await queryWorkspaceTool(context, 'dexto_chat_fork', call);
        } catch (error) {
            if (error instanceof WorkspaceToolFailure && error.data.kind === 'conflict')
                throw new CommandFailure('conflict', error.message, null);
            throw error;
        }
        const parsed = z.object({ session: ChatSessionSchema }).passthrough().safeParse(raw);
        if (!parsed.success)
            throw new CommandFailure(
                'failed',
                "Dexto didn't return a valid chat fork result.",
                null
            );
        const result = parsed.data;
        context.output.result(
            result,
            `Forked ${result.session.title ?? result.session.id}.\n${result.session.id}\n${result.session.url}`
        );
        return 0;
    },
};

const start: Command = {
    path: ['chat', 'start'],
    arguments: '<message>',
    summary:
        'Start a cloud chat, optionally attaching your connected computer and choosing a browser profile. Requires sessions:write.',
    options: {
        ...FOLLOW_OPTIONS,
        wait: {
            type: 'boolean',
            description: 'Wait for the answer, artifacts and usage; --json prints NDJSON.',
        },
        computer: {
            type: 'string',
            valueName: 'ID',
            description: 'An online connected computer from chat computers.',
        },
        'browser-profile': {
            type: 'string',
            valueName: 'ID',
            description:
                'An available browser profile from chat browser-profiles. Starts hosted compute.',
        },
        agent: {
            type: 'string',
            valueName: 'ID',
            description: 'Agent profile from chat agents; omitted uses your Dexto.',
        },
        model: {
            type: 'string',
            valueName: 'ID',
            description: 'Model from dexto chat models.',
        },
        route: {
            type: 'string',
            valueName: 'ROUTE',
            description: 'Payment route for the chosen model.',
        },
        title: { type: 'string', valueName: 'TEXT', description: 'Short chat title.' },
        repository: {
            type: 'string',
            valueName: 'VALUE',
            description:
                'Repository context: owner/repository or an HTTPS repository URL. Does not connect or clone it. Example: dexto chat start "Fix the bug" --repository truffle-ai/dexto',
        },
        ...YES_OPTION,
    },
    async run(context, input) {
        const message = argument(input, 0, 'message');
        const deadline = followDeadline(input);
        const choices = Object.entries({
            computer: 'computerId',
            'browser-profile': 'browserProfileId',
            agent: 'agentId',
            model: 'model',
            route: 'route',
            title: 'title',
            repository: 'repository',
        });
        const args: Record<string, string | boolean> = { message };
        for (const [flagName, field] of choices) {
            const value = stringOption(input, flagName);
            if (value !== undefined) args[field] = value;
        }
        if (args.browserProfileId !== undefined || args.computerId !== undefined) {
            await requireConsent(
                consentContext(context),
                flag(input, 'yes'),
                args.browserProfileId !== undefined && args.computerId !== undefined
                    ? 'Give this chat access to your connected computer and start hosted compute billed to your account to load this browser profile?'
                    : args.browserProfileId !== undefined
                      ? 'Start hosted compute billed to your account to load this browser profile?'
                      : 'Give this chat access to your connected computer?'
            );
            if (args.browserProfileId !== undefined) args.confirm = true;
        }
        // Start once. Subsequent bounded reads never retry a billable start.
        const raw = await queryWorkspaceTool(context, 'dexto_chat_start', args);
        if (flag(input, 'wait')) {
            const started = StartedChatSchema.safeParse(raw);
            if (started.success) {
                return followChat(
                    context,
                    started.data.session.id,
                    undefined,
                    deadline,
                    'dexto_chat_wait'
                );
            }
        }
        const parsed = ChatStartResultSchema.safeParse(raw);
        if (!parsed.success)
            throw new CommandFailure(
                'failed',
                "Dexto didn't return a valid chat start result.",
                null
            );
        const result = parsed.data;
        if ('outcome' in result) {
            const kind: FailureKind =
                result.outcome === 'computer_not_found' || result.outcome === 'profile_not_found'
                    ? 'not_found'
                    : result.outcome === 'feature_denied'
                      ? 'needs_permission'
                      : result.outcome === 'profile_busy' || result.outcome === 'computer_offline'
                        ? 'waiting_on_person'
                        : 'failed';
            const fix =
                result.nextAction === null
                    ? null
                    : result.nextAction.tool === 'dexto_chat_computers_list'
                      ? 'dexto chat computers'
                      : 'dexto chat browser-profiles';
            if (flag(input, 'wait')) {
                if (context.output.json)
                    context.runtime.writeOutput(`${safeJson({ ...result, type: 'final' }, 0)}\n`);
                else
                    context.output.result(
                        result,
                        `${LOCATION_MESSAGES[result.outcome]}${fix === null ? '' : `\nNext: ${fix}`}`
                    );
                return EXIT_CODES[kind];
            }
            if (context.output.json) context.output.result(result, '');
            throw new CommandFailure(kind, LOCATION_MESSAGES[result.outcome], fix);
        }
        context.output.result(
            result,
            `Started ${result.session.title ?? result.session.id}\n${result.session.url}\nStatus: ${result.session.status}`
        );
        return 0;
    },
};

const computers: Command = {
    path: ['chat', 'computers'],
    summary: 'List your connected computers and their presence for chat start --computer.',
    async run(context) {
        const parsed = ComputersSchema.safeParse(
            await queryWorkspaceTool(context, 'dexto_chat_computers_list', {})
        );
        if (!parsed.success)
            throw new CommandFailure('failed', "Dexto didn't return a valid computer list.", null);
        const result = parsed.data;
        if (context.output.json) context.output.result(result, '');
        else
            context.output.list({ data: result.computers }, [
                { header: 'id', value: (row) => row.id },
                { header: 'name', value: (row) => row.name },
                { header: 'presence', value: (row) => row.presence },
                { header: 'compatible', value: (row) => (row.compatible ? 'yes' : 'no') },
                {
                    header: 'feature',
                    value: (row) => (row.feature.enabled ? 'enabled' : 'disabled'),
                },
            ]);
    },
};

const agents: Command = {
    path: ['chat', 'agents'],
    summary:
        'List the agent profiles you can chat with, for chat start --agent. Requires agents:read.',
    options: {
        limit: {
            type: 'string',
            valueName: 'N',
            description: 'Most agents to list, 1 to 50 (default 20).',
        },
    },
    async run(context, input) {
        const limit = boundedOption(input, 'limit', 1, 50);
        const parsed = AgentsSchema.safeParse(
            await queryWorkspaceTool(
                context,
                'dexto_agents_list',
                limit === undefined ? {} : { limit }
            )
        );
        if (!parsed.success)
            throw new CommandFailure('failed', "Dexto didn't return a valid agent list.", null);
        const result = parsed.data;
        if (context.output.json) context.output.result(result, '');
        else
            context.output.list({ data: result.agents }, [
                { header: 'id', value: (row) => row.id },
                { header: 'name', value: (row) => row.name },
                { header: 'system', value: (row) => (row.isSystem ? 'yes' : 'no') },
                { header: 'description', value: (row) => row.description ?? '' },
            ]);
    },
};

const browserProfiles: Command = {
    path: ['chat', 'browser-profiles'],
    summary: 'List your browser profiles and availability for chat start --browser-profile.',
    async run(context) {
        const parsed = BrowserProfilesSchema.safeParse(
            await queryWorkspaceTool(context, 'dexto_chat_browser_profiles_list', {})
        );
        if (!parsed.success)
            throw new CommandFailure(
                'failed',
                "Dexto didn't return a valid browser profile list.",
                null
            );
        const result = parsed.data;
        if (context.output.json) context.output.result(result, '');
        else
            context.output.list({ data: result.profiles }, [
                { header: 'id', value: (row) => row.id },
                { header: 'name', value: (row) => row.name },
                { header: 'available', value: (row) => (row.available ? 'yes' : 'in use') },
            ]);
    },
};

export const chatCommands: readonly Command[] = [
    local,
    importChats,
    start,
    follow,
    send,
    continueChat,
    cancel,
    fork,
    computers,
    agents,
    browserProfiles,
    ...chatMoveCommands,
];

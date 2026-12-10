// Operator commands that call one admin MCP tool each, so a command is the same operation as its tool.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CommandFailure } from '../../failure.js';
import { rerunWith } from '../../interaction.js';
import {
    argument,
    boundedOption,
    flag,
    requiredOption,
    stringOption,
    UsageError,
    type Command,
    type CommandContext,
} from '../command.js';
import type { SignInFor } from './account.js';
import { operatorCredential } from './admin-credits.js';

/** The per-person features the admin MCP grants; organization features stay in Admin. */
const PERSON_FEATURES = [
    'connected_computers',
    'macos_soundbar',
    'project_overview_stack',
    'create_organizations',
] as const;

const JsonRpcReplySchema = z.object({
    error: z.object({ code: z.number(), message: z.string() }).optional(),
    result: z
        .object({
            content: z.array(z.object({ text: z.string().optional() })).default([]),
            isError: z.boolean().optional(),
            structuredContent: z.unknown().optional(),
        })
        .optional(),
});

const GrantSchema = z.object({
    dryRun: z.boolean(),
    feature: z.string(),
    grant: z.object({ expiresAt: z.string().nullable(), granted: z.boolean() }),
    user: z.object({ email: z.string(), id: z.string(), name: z.string() }),
});

let nextRequestId = 1;

/** Calls one admin MCP tool as the signed-in operator and returns its structured result. */
async function callAdminTool(
    dir: string,
    signIn: SignInFor,
    context: CommandContext,
    scope: 'admin:access' | 'admin:analytics',
    name: string,
    input: Record<string, unknown>
): Promise<unknown> {
    const { login, token } = await operatorCredential(dir, signIn, context, scope);
    const response = await context.runtime.fetch(login.resource, {
        body: JSON.stringify({
            id: nextRequestId++,
            jsonrpc: '2.0',
            method: 'tools/call',
            params: { arguments: input, name },
        }),
        headers: {
            accept: 'application/json, text/event-stream',
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
        },
        method: 'POST',
        signal: context.runtime.signal,
    });
    if (response.status === 401)
        throw new CommandFailure(
            'needs_sign_in',
            'The operator sign-in was not accepted.',
            'dexto admin login'
        );
    if (response.status === 403)
        throw new CommandFailure(
            'needs_permission',
            'Only Dexto admin operators can use the admin MCP.',
            null
        );
    if (!response.ok)
        throw new CommandFailure('failed', `The admin MCP answered ${response.status}.`, null);
    const reply = JsonRpcReplySchema.parse(await response.json());
    // Arguments the tool's schema rejects are the caller's to fix.
    if (reply.error?.code === -32602) throw new UsageError(reply.error.message);
    if (reply.error !== undefined)
        throw new CommandFailure(
            reply.error.code === -32001 ? 'needs_permission' : 'failed',
            reply.error.message,
            reply.error.code === -32001 ? 'dexto admin login' : null
        );
    const result = reply.result;
    if (result === undefined)
        throw new CommandFailure('failed', 'The admin MCP sent no result.', null);
    if (result.isError === true)
        throw new CommandFailure(
            'failed',
            result.content.map((part) => part.text ?? '').join('\n') || `${name} was refused.`,
            null
        );
    return result.structuredContent;
}

function feature(input: Parameters<Command['run']>[1]): string {
    const value = argument(input, 0, 'feature');
    if (!(PERSON_FEATURES as readonly string[]).includes(value))
        throw new UsageError(`feature must be one of: ${PERSON_FEATURES.join(', ')}.`);
    return value;
}

/**
 * The write's idempotency key. A JSON or non-interactive write must name one, as credit grants do, so
 * an agent's retry reuses it; an interactive write gets a fresh key and the command to retry with it.
 */
function writeKey(context: CommandContext, input: Parameters<Command['run']>[1]): string {
    const requested = stringOption(input, 'idempotency-key');
    const dryRun = flag(input, 'dry-run');
    if (
        !dryRun &&
        requested === undefined &&
        (context.output.json ||
            context.runtime.prompt === null ||
            context.invocation.includes('--yes'))
    )
        throw new UsageError(
            '--idempotency-key is required for non-interactive or JSON changes. Reuse it to retry safely.'
        );
    const key = requested ?? randomUUID();
    if (key.trim().length === 0 || key.length > 200)
        throw new UsageError('--idempotency-key must be 1 to 200 characters.');
    if (!dryRun && requested === undefined)
        context.output.note(
            `If the result is unknown, retry safely: ${rerunWith(context, '--idempotency-key', key)}`
        );
    return key;
}

function grantText(grant: z.output<typeof GrantSchema>, done: string): string {
    const until = grant.grant.expiresAt === null ? '' : ` until ${grant.grant.expiresAt}`;
    const state = grant.grant.granted
        ? `holds ${grant.feature}${until}`
        : `has no ${grant.feature} grant`;
    return `${grant.dryRun ? 'Dry run: ' : done}${grant.user.email} ${state}.`;
}

const PERSON_OPTION = {
    user: {
        type: 'string',
        valueName: 'ID_OR_EMAIL',
        description: "The person's user id or email.",
    },
} as const;

const WRITE_OPTIONS = {
    ...PERSON_OPTION,
    'idempotency-key': {
        type: 'string',
        valueName: 'KEY',
        description:
            'Required with --json or without a terminal. Reuse it to retry safely: a matching retry changes nothing again.',
    },
    'dry-run': {
        type: 'boolean',
        description: 'Check the request and show the current grant without changing it.',
    },
} as const;

const grantJson = {
    description: 'The person and their grant after the call, or now for a dry run.',
    schema: z.toJSONSchema(GrantSchema),
};

export function adminAccessCommands(dir: string, signIn: SignInFor): readonly Command[] {
    const list: Command = {
        path: ['admin', 'access', 'list'],
        arguments: '<feature>',
        summary: "List early-access features and one feature's grants and blocks.",
        examples: ['dexto admin access list project_overview_stack --json'],
        jsonOutput: {
            description: "Every feature's policy and counts; grants and blocks of the one named.",
            schema: z.toJSONSchema(
                z.object({
                    data: z.array(z.unknown()),
                    has_more: z.literal(false),
                    next_after: z.null(),
                })
            ),
        },
        async run(context, input) {
            const result = z.object({ features: z.array(z.unknown()) }).parse(
                await callAdminTool(dir, signIn, context, 'admin:analytics', 'early_access_list', {
                    feature: argument(input, 0, 'feature'),
                })
            );
            context.output.result(
                { data: result.features, has_more: false, next_after: null },
                JSON.stringify(result, null, 2)
            );
        },
    };
    const get: Command = {
        path: ['admin', 'access', 'get'],
        arguments: '<feature>',
        summary: "Read one person's grant of a per-person early-access feature.",
        options: PERSON_OPTION,
        examples: ['dexto admin access get project_overview_stack --user "$EMAIL" --json'],
        jsonOutput: grantJson,
        async run(context, input) {
            const result = GrantSchema.parse(
                await callAdminTool(dir, signIn, context, 'admin:analytics', 'early_access_get', {
                    feature: feature(input),
                    user: requiredOption(input, 'user'),
                })
            );
            context.output.result(result, grantText(result, ''));
        },
    };
    const grant: Command = {
        path: ['admin', 'access', 'grant'],
        arguments: '<feature>',
        summary: 'Grant one person a per-person early-access feature, as Admin does.',
        options: {
            ...WRITE_OPTIONS,
            'expires-at': {
                type: 'string',
                valueName: 'ISO_TIME',
                description: 'When the grant ends, in the future; no end when left out.',
            },
            replace: {
                type: 'boolean',
                description: 'Replace an unexpired grant, such as to change its expiry.',
            },
        },
        examples: [
            'dexto admin access grant project_overview_stack --user "$EMAIL" --dry-run --json',
            'dexto admin access grant macos_soundbar --user "$USER_ID" --expires-at 2027-01-31T00:00:00Z --idempotency-key "$KEY" --json',
        ],
        jsonOutput: grantJson,
        async run(context, input) {
            const result = GrantSchema.parse(
                await callAdminTool(dir, signIn, context, 'admin:access', 'early_access_grant', {
                    dryRun: flag(input, 'dry-run'),
                    expiresAt: stringOption(input, 'expires-at') ?? null,
                    feature: feature(input),
                    idempotencyKey: writeKey(context, input),
                    replace: flag(input, 'replace'),
                    user: requiredOption(input, 'user'),
                })
            );
            context.output.result(result, grantText(result, 'Granted: '));
        },
    };
    const revoke: Command = {
        path: ['admin', 'access', 'revoke'],
        arguments: '<feature>',
        summary:
            "Remove one person's grant of a per-person early-access feature; never lifts a block.",
        options: WRITE_OPTIONS,
        examples: [
            'dexto admin access revoke project_overview_stack --user "$EMAIL" --idempotency-key "$KEY" --json',
        ],
        jsonOutput: grantJson,
        async run(context, input) {
            const result = GrantSchema.parse(
                await callAdminTool(dir, signIn, context, 'admin:access', 'early_access_revoke', {
                    dryRun: flag(input, 'dry-run'),
                    feature: feature(input),
                    idempotencyKey: writeKey(context, input),
                    user: requiredOption(input, 'user'),
                })
            );
            context.output.result(result, grantText(result, 'Removed: '));
        },
    };
    const users: Command = {
        path: ['admin', 'users', 'find'],
        arguments: '<query>',
        summary: 'Find people by name, email or organization, with their sign-up and activity.',
        options: {
            after: {
                type: 'string',
                valueName: 'CURSOR',
                description: 'Continue from the previous page, with the same query.',
            },
            limit: { type: 'string', valueName: 'N', description: 'Return up to 100 people.' },
        },
        examples: ['dexto admin users find "$EMAIL" --json'],
        jsonOutput: {
            description:
                'A page of the people found, as the admin MCP users_list returns them; `since` and `totals` stay beside it.',
            schema: z.toJSONSchema(
                z
                    .object({
                        data: z.array(z.unknown()),
                        has_more: z.boolean(),
                        next_after: z.string().nullable(),
                    })
                    .passthrough()
            ),
        },
        async run(context, input) {
            const after = stringOption(input, 'after');
            const limit = boundedOption(input, 'limit', 1, 100);
            const result = z
                .object({
                    hasMore: z.boolean(),
                    nextCursor: z.string().nullable(),
                    users: z.array(
                        z
                            .object({
                                email: z.string().nullable(),
                                id: z.string(),
                                name: z.string().nullable(),
                            })
                            .passthrough()
                    ),
                })
                .passthrough()
                .parse(
                    await callAdminTool(dir, signIn, context, 'admin:analytics', 'users_list', {
                        owners: 'people',
                        q: argument(input, 0, 'query'),
                        ...(after === undefined ? {} : { cursor: after }),
                        ...(limit === undefined ? {} : { limit }),
                    })
                );
            const { hasMore, nextCursor, users, ...facts } = result;
            context.output.list(
                { ...facts, data: users, has_more: hasMore, next_after: nextCursor },
                [
                    { header: 'id', value: (user) => user.id },
                    { header: 'email', value: (user) => user.email ?? '' },
                    { header: 'name', value: (user) => user.name ?? '' },
                ]
            );
        },
    };
    return [list, get, grant, revoke, users];
}

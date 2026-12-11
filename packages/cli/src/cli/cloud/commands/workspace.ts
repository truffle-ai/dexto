// `workspace`: the tools an agent uses in your Dexto workspace over MCP, called as you.

import { CommandFailure } from '../../failure.js';
import { requireConsent, rerunWith } from '../../interaction.js';

import { z } from 'zod';
import { CloudApiError, unwrap } from '@dexto/cloud-client';
import { readAppScopes } from '../app-scopes.js';
import parity from '../__parity__/cli-mcp-parity.json' with { type: 'json' };

import {
    argument,
    BODY_OPTIONS,
    flag,
    isJsonObject,
    MissingScopeFailure,
    readJsonBody,
    signInCommand,
    stringOption,
    UsageError,
    YES_OPTION,
    type Command,
    type CommandContext,
    type CommandInput,
} from '../command.js';

const ToolSchema = z.object({
    /** `dexto/app`, `dexto/app_kind` and `dexto/level` say which app provides the tool and how it asks. */
    _meta: z.record(z.string(), z.unknown()).optional(),
    description: z.string().optional(),
    inputSchema: z.unknown(),
    name: z.string(),
    title: z.string().optional(),
});

export type WorkspaceTool = z.output<typeof ToolSchema>;

const ToolListSchema = z.object({ tools: z.array(ToolSchema) });

/** The levels at which a call asks the person before it runs. */
export const ASKING_LEVELS: ReadonlySet<string> = new Set(['act', 'approve', 'money']);

/** A tool's level for one call: its action's own level, where the action decides it. */
export function toolCallLevel(tool: WorkspaceTool, input: Record<string, unknown>): string {
    const levels = tool._meta?.['dexto/action_levels'];
    const actionLevel =
        isJsonObject(levels) && typeof input.action === 'string' ? levels[input.action] : undefined;
    if (typeof actionLevel === 'string') return actionLevel;
    const level = tool._meta?.['dexto/level'];
    return typeof level === 'string' ? level : 'act';
}

/**
 * Agrees to a call that asks first, by `--yes` or at the terminal, and returns what to add to its
 * input: `confirm: true` where the tool takes it, the server's sign that the person agreed.
 */
export async function agreeToCall(
    context: CommandContext,
    call: { readonly level: string; readonly schema: unknown; readonly title: string },
    yes: boolean
): Promise<{ confirm?: true }> {
    if (!ASKING_LEVELS.has(call.level)) return {};
    await requireConsent(
        context,
        yes,
        `"${call.title}" asks before it runs (level ${call.level}).`
    );
    return takesConfirm(call.schema) ? { confirm: true } : {};
}

function takesConfirm(schema: unknown): boolean {
    if (!isJsonObject(schema)) return false;
    const variants = [
        schema,
        ...[schema.anyOf, schema.oneOf].flatMap((each) => (Array.isArray(each) ? each : [])),
    ];
    return variants.some(
        (variant) =>
            isJsonObject(variant) &&
            isJsonObject(variant.properties) &&
            'confirm' in variant.properties
    );
}

/** Every workspace tool the sign-in can call, as the Dexto MCP lists them. */
export async function listWorkspaceTools(context: CommandContext): Promise<WorkspaceTool[]> {
    return ToolListSchema.parse(await callMcp(context, 'tools/list', {})).tools;
}

const ToolResultSchema = z.object({
    content: z
        .array(z.object({ text: z.string().optional(), type: z.string() }).passthrough())
        .default([]),
    isError: z.boolean().optional(),
    structuredContent: z.unknown().optional(),
});

const tools: Command = {
    options: {
        search: {
            description: 'Only tools whose name or description has this text.',
            type: 'string',
        },
    },
    path: ['workspace', 'tools'],
    summary: 'List the workspace tools your sign-in can call.',
    async run(context, input) {
        const search = stringOption(input, 'search')?.toLowerCase();
        const listed = (await listWorkspaceTools(context)).filter(
            (tool) =>
                search === undefined ||
                tool.name.toLowerCase().includes(search) ||
                (tool.description ?? '').toLowerCase().includes(search)
        );
        context.output.list({ data: listed }, [
            { header: 'name', value: (tool) => tool.name },
            {
                header: 'title',
                value: (tool) => tool.title ?? tool.description ?? '',
            },
        ]);
    },
};

const describe: Command = {
    arguments: '<tool>',
    path: ['workspace', 'describe'],
    summary: "Show a workspace tool's description and the input it takes.",
    async run(context, input) {
        const name = argument(input, 0, 'tool');
        const tool = (await listWorkspaceTools(context)).find((each) => each.name === name);
        if (tool === undefined) {
            const connection = await context.connection();
            if (connection.kind === 'oauth') {
                const apps = await readAppScopes(context.runtime, connection.login.appUrl);
                const needed = [...apps.values()].flatMap((operations) => operations[name] ?? []);
                const missing = [...new Set(needed)].filter(
                    (scope) => !connection.login.scopes.includes(scope)
                );
                if (missing.length > 0)
                    throw new MissingScopeFailure(
                        context,
                        missing,
                        `Your sign-in can't use ${name} yet: it needs ${missing.join(', ')}.`
                    );
            }
            throw new UsageError(
                `No workspace tool ${name}. List them with dexto workspace tools.`
            );
        }
        if (context.output.json) return context.output.record(tool);
        context.runtime.writeOutput(
            `${tool.title ?? tool.name}\n\n${tool.description ?? ''}\n\nInput:\n${JSON.stringify(tool.inputSchema, null, 2)}\n`
        );
    },
};

const call: Command = {
    arguments: '<tool>',
    options: { ...BODY_OPTIONS, ...YES_OPTION },
    path: ['workspace', 'call'],
    summary:
        'Call a workspace tool with its input as JSON, such as: dexto workspace call dexto_search --data \'{"query":"invoices"}\'',
    async run(context, input) {
        const body = await readJsonBody(context, input);
        if (body !== null && !isJsonObject(body))
            throw new UsageError("A tool's input must be a JSON object.");
        const name = argument(input, 0, 'tool');
        const tool = (await listWorkspaceTools(context)).find((each) => each.name === name);
        // A tool the sign-in isn't listed can't run anyway: the server refuses it and says why.
        const agreed =
            tool === undefined
                ? {}
                : await agreeToCall(
                      context,
                      {
                          level: toolCallLevel(tool, body ?? {}),
                          schema: tool.inputSchema,
                          title: tool.title ?? tool.name,
                      },
                      flag(input, 'yes')
                  );
        return await callWorkspaceTool(context, name, { ...body, ...agreed });
    },
};

/** Calls a workspace tool and prints its result; a tool's own error fails the command. */
export async function callWorkspaceTool(
    context: CommandContext,
    name: string,
    input: unknown
): Promise<number> {
    const result = ToolResultSchema.parse(
        await callMcp(context, 'tools/call', { arguments: input, name })
    );
    if (result.isError === true) throw toolFailure(context, result);
    if (context.output.json) context.output.record(toolValue(result));
    else {
        const text = result.content
            .map((part) => part.text)
            .filter((part): part is string => part !== undefined);
        context.runtime.writeOutput(
            text.length > 0
                ? `${text.join('\n')}\n`
                : `${JSON.stringify(result.structuredContent ?? result.content, null, 2)}\n`
        );
    }
    return 0;
}

/** A tool result's value: its structured content, else its text as JSON, else the text itself. */
function toolValue(result: z.output<typeof ToolResultSchema>): unknown {
    if (result.structuredContent !== undefined) return result.structuredContent;
    const text = result.content
        .map((part) => part.text)
        .filter((part): part is string => part !== undefined)
        .join('\n');
    try {
        return JSON.parse(text);
    } catch {
        return { text };
    }
}

/** A tool's own error as a failure: not found, a permission to grant, or a failed call. */
function toolFailure(
    context: CommandContext,
    result: z.output<typeof ToolResultSchema>
): CommandFailure {
    const value = toolValue(result);
    const error = isJsonObject(value) && isJsonObject(value.error) ? value.error : null;
    const status = isJsonObject(value) ? (value.status ?? error?.code) : undefined;
    const text = result.content
        .map((part) => part.text)
        .filter((part): part is string => part !== undefined)
        .join('\n');
    const message = cliMessage(
        (isJsonObject(value) && typeof value.message === 'string' && value.message) ||
            (typeof error?.message === 'string' && error.message) ||
            text ||
            'The tool reported an error.'
    );
    if (status === 'not_found') return new CommandFailure('not_found', message, null);
    if (status === 'invalid_input' || status === 'invalid_arguments')
        return new CommandFailure('invalid_input', message, null);
    const scopes =
        isJsonObject(value) && Array.isArray(value.requiredScopes) ? value.requiredScopes : [];
    if (status === 'consent_required' && scopes.length > 0)
        return new MissingScopeFailure(context, scopes.map(String), message);
    return new CommandFailure('failed', message, null);
}

/** The request ids the server keeps as sent; any other is replaced, losing the retry's id. */
const REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/u;

/** A request id the person gave in `--<name>`, checked against what the server keeps. */
export function requestIdOption(input: CommandInput, name: string): string | undefined {
    const value = stringOption(input, name);
    if (value !== undefined && !REQUEST_ID.test(value))
        throw new UsageError(`--${name} takes 1 to 128 letters, digits, ".", "_" or "-".`);
    return value;
}

/**
 * Calls a workspace tool for its value, without printing it; the tool's own error fails.
 * `requestId` names the request to the server, which keys a write's idempotency on it, so the same
 * id sent again repeats the first call's effect instead of acting twice; null lets the server pick.
 */
export async function queryWorkspaceTool(
    context: CommandContext,
    name: string,
    input: unknown,
    requestId: string | null = null,
    options?: { includeUnauthorizedDetails?: boolean; timeoutMs?: number }
): Promise<unknown> {
    let status: number | undefined;
    const call = (signal?: AbortSignal) =>
        callMcp(
            context,
            'tools/call',
            { arguments: input, name },
            requestId,
            options?.includeUnauthorizedDetails ?? false,
            signal,
            (responseStatus) => {
                status = responseStatus;
            }
        );
    const timeoutError = () => {
        if (status === 401)
            return new CommandFailure(
                'needs_sign_in',
                "Your sign-in can't reach the workspace. The 401 response timed out; sign in again to grant it.",
                signInCommand(context, [])
            );
        if (status !== undefined && status >= 400)
            return new CloudApiError({
                status,
                code: `http_${status}`,
                message: `The workspace response timed out after HTTP ${status}. The outcome may be unknown; check before retrying a write.`,
                requestId: null,
                retryable: status >= 500,
                details: null,
                retryAfterSeconds: null,
            });
        return new CommandFailure(
            'failed',
            'The workspace request timed out. Its outcome may be unknown; check before retrying a write.',
            null
        );
    };
    const result = ToolResultSchema.parse(
        options?.timeoutMs === undefined
            ? await call()
            : await withMcpDeadline(context.runtime.signal, options.timeoutMs, call, timeoutError)
    );
    if (result.isError === true) throw toolFailure(context, result);
    return toolValue(result);
}

/** Bound both the request and response body, while preserving interruption. */
async function withMcpDeadline<T>(
    signal: AbortSignal,
    timeoutMs: number,
    call: (signal: AbortSignal) => Promise<T>,
    timeoutError: () => Error
): Promise<T> {
    if (signal.aborted) throw signal.reason;
    const deadline = new AbortController();
    const forwardAbort = () => deadline.abort(signal.reason);
    signal.addEventListener('abort', forwardAbort, { once: true });
    let rejectAbort: (reason: unknown) => void = () => {};
    const aborted = new Promise<never>((_resolve, reject) => {
        rejectAbort = reject;
    });
    const onAbort = () => rejectAbort(deadline.signal.reason);
    deadline.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => deadline.abort(timeoutError()), timeoutMs);
    try {
        return await Promise.race([call(deadline.signal), aborted]);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', forwardAbort);
        deadline.signal.removeEventListener('abort', onAbort);
    }
}

/** Calls a workspace tool for its structured result, without printing it. */
export async function readWorkspaceTool(
    context: CommandContext,
    name: string,
    input: unknown
): Promise<unknown> {
    const result = ToolResultSchema.parse(
        await callMcp(context, 'tools/call', { arguments: input, name })
    );
    if (result.isError === true) return null;
    if (result.structuredContent !== undefined) return result.structuredContent;
    const text = result.content.find((part) => part.text !== undefined)?.text;
    if (text === undefined) return null;
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

const ResourceReadSchema = z.object({
    contents: z.array(z.object({ blob: z.string().optional(), uri: z.string() }).passthrough()),
});

/** Reads one private workspace resource (an `artifact://` URI a tool returned) as its bytes. */
export async function readWorkspaceResourceBytes(
    context: CommandContext,
    uri: string
): Promise<Buffer> {
    const { contents } = ResourceReadSchema.parse(
        await callMcp(context, 'resources/read', { uri })
    );
    const blob = contents.find((content) => content.uri === uri)?.blob;
    if (blob === undefined)
        throw new CommandFailure('failed', `The workspace sent no file for ${uri}.`, null);
    return Buffer.from(blob, 'base64');
}

let nextRequestId = 1;

/**
 * One JSON-RPC request to the Dexto MCP with the person's token. It takes only a person's sign-in:
 * the workspace acts as a person, never as a project key.
 */
async function callMcp(
    context: CommandContext,
    method: string,
    params: unknown,
    requestId: string | null = null,
    includeUnauthorizedDetails = false,
    signal?: AbortSignal,
    observeStatus?: (status: number) => void
): Promise<unknown> {
    const connection = await context.connection();
    // A deadline can finish while connection resolution is still in flight. Do not start that
    // request later.
    signal?.throwIfAborted();
    if (connection.kind !== 'oauth')
        throw new CommandFailure(
            'needs_sign_in',
            "Workspace tools act as you, so an API key can't use them. Sign in as yourself.",
            signInCommand(context, [])
        );
    const response = await context.runtime.fetch(connection.login.resource, {
        body: JSON.stringify({
            id: nextRequestId++,
            jsonrpc: '2.0',
            method,
            params,
        }),
        headers: {
            accept: 'application/json, text/event-stream',
            authorization: `Bearer ${connection.token}`,
            'content-type': 'application/json',
            ...(requestId === null ? {} : { 'x-request-id': requestId }),
        },
        method: 'POST',
        signal: signal ?? context.runtime.signal,
    });
    observeStatus?.(response.status);
    if (response.status === 401) {
        let cause: unknown;
        if (includeUnauthorizedDetails) {
            const body: unknown = await response.json().catch(() => null);
            const description =
                isJsonObject(body) && typeof body.error_description === 'string'
                    ? body.error_description
                    : null;
            const error =
                isJsonObject(body) && typeof body.error === 'string'
                    ? {
                          error: {
                              code: body.error,
                              message: description ?? 'The workspace refused the sign-in.',
                              ...(description === null
                                  ? {}
                                  : { details: { error_description: description } }),
                          },
                      }
                    : body;
            try {
                await unwrap({ response, error });
            } catch (failure) {
                cause = failure;
            }
        }
        throw new CommandFailure(
            'needs_sign_in',
            "Your sign-in can't reach the workspace. Sign in again to grant it.",
            signInCommand(context, []),
            null,
            cause === undefined ? undefined : { cause }
        );
    }
    if (!response.ok) {
        const error: unknown = await response.json().catch(() => null);
        return unwrap({ response, error });
    }
    const text = await response.text();
    const message = parseJsonRpc(
        response.headers.get('content-type')?.includes('text/event-stream') === true
            ? lastEventData(text)
            : text
    );
    if (message.error !== undefined) {
        const failure = refusalFailure(context, message.error);
        if (failure instanceof MissingScopeFailure) throw failure;
        throw new WorkspaceToolFailure(
            failure,
            RefusalDataSchema.safeParse(message.error.data).data ?? RefusalDataSchema.parse({})
        );
    }
    return message.result;
}

/**
 * A refusal as a failure, by the kind, scope and level its `data` names. Servers that send no
 * `data` say it only in the message, so that is read too.
 */
function refusalFailure(
    context: CommandContext,
    error: NonNullable<z.output<typeof JsonRpcResponseSchema>['error']>
): CommandFailure {
    const data = RefusalDataSchema.safeParse(error.data).data ?? RefusalDataSchema.parse({});
    // `scopes` when any one of several would do: asking for the first is enough.
    const scope = data.scope ?? data.scopes?.[0] ?? MISSING_SCOPE.exec(error.message)?.[1];
    if (scope !== undefined)
        return new MissingScopeFailure(
            context,
            [scope],
            data.scopes !== undefined && data.scopes.length > 1
                ? `This needs one of the ${data.scopes.join(', ')} permissions, which your sign-in doesn't have.`
                : `This needs the ${scope} permission, which your sign-in doesn't have.`
        );
    const message = cliMessage(error.message);
    if (data.kind === 'needs_confirmation')
        return new CommandFailure('needs_confirmation', message, rerunWith(context, '--yes'));
    if (
        data.kind === 'not_found' ||
        (data.kind === undefined && /\bnot found\b/iu.test(error.message))
    )
        return new CommandFailure('not_found', message, null);
    if (data.kind === 'not_available') return new CommandFailure('not_available', message, null);
    if (data.kind === 'forbidden' || (data.kind === undefined && error.code === -32003))
        return new CommandFailure('needs_permission', message, null);
    if (
        data.kind === 'invalid_arguments' ||
        data.kind === 'unprocessable' ||
        (data.kind === undefined && error.code === -32602)
    )
        return new CommandFailure('invalid_input', message, null);
    return new CommandFailure('failed', message, null);
}

/** Each workspace tool's CLI command, the first the parity map lists for it. */
const TOOL_COMMANDS: ReadonlyMap<string, string> = (() => {
    const commands = new Map<string, string>();
    for (const [command, tools] of Object.entries(parity.commands))
        for (const tool of tools) if (!commands.has(tool)) commands.set(tool, command);
    return commands;
})();

/**
 * A tool's message, written for MCP callers, in the CLI's words on one line: each tool it names as
 * the command that runs it, and validation's `✖ problem` / `→ at field` lines joined after the
 * first, the field kept.
 */
function cliMessage(message: string): string {
    const [head = '', ...rest] = message
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '');
    const problems: string[] = [];
    for (const line of rest) {
        const at = /^→\s*(.*)$/u.exec(line)?.[1];
        if (at !== undefined && problems.length > 0) problems.push(`${problems.pop()} ${at}`);
        else problems.push(line.replace(/^✖\s*/u, ''));
    }
    const line =
        problems.length === 0 ? head : `${head.replace(/[.:]$/u, '')}: ${problems.join('; ')}`;
    return line.replace(
        /\b(call )?(dexto_\w+)/gu,
        (tool, call: string | undefined, name: string) => {
            const command = TOOL_COMMANDS.get(name);
            if (command === undefined) return tool;
            return `${call === undefined ? '' : 'run '}dexto ${command}`;
        }
    );
}

/** How the Dexto MCP refuses a tool the token's grant doesn't cover. */
const MISSING_SCOPE = /missing required scope: ([\w:.-]+?)\.?$/u;

const RefusalDataSchema = z.object({
    kind: z.string().optional(),
    sessionId: z.string().optional(),
    retryable: z.boolean().default(false),
    resume: z
        .object({
            action: z.literal('save'),
            tool: z.literal('dexto_connection_finish'),
            arguments: z.object({ attemptId: z.string() }),
        })
        .nullable()
        .default(null)
        .catch(null),
    level: z.string().optional(),
    scope: z.string().optional(),
    scopes: z.array(z.string()).optional(),
});

/** Typed recovery metadata is retained without printing raw provider responses. */
export class WorkspaceToolFailure extends CommandFailure {
    constructor(
        failure: CommandFailure,
        readonly data: z.output<typeof RefusalDataSchema>
    ) {
        super(failure.kind, failure.message, failure.fix);
        this.name = 'WorkspaceToolFailure';
    }
}

const JsonRpcResponseSchema = z.object({
    error: z
        .object({ code: z.number(), data: z.unknown().optional(), message: z.string() })
        .optional(),
    result: z.unknown().optional(),
});

function parseJsonRpc(text: string): z.output<typeof JsonRpcResponseSchema> {
    return JsonRpcResponseSchema.parse(JSON.parse(text));
}

function lastEventData(stream: string): string {
    const data = stream
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());
    const last = data.at(-1);
    if (last === undefined) throw new Error('The Dexto MCP sent no reply.');
    return last;
}

export const workspaceCommands: readonly Command[] = [tools, describe, call];

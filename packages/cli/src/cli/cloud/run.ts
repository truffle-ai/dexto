// Runs `dexto cloud …` and the other ported cloud commands: global options, help, the agent
// contract's JSON output and exit codes, and signing in again for a permission a command lacked.

import {
    CommandFailure,
    EXIT_CODE_MEANINGS,
    EXIT_CODES,
    FailureWithDetails,
    type FailureKind,
} from '../failure.js';

import { hostname } from 'node:os';
import { parseArgs } from 'node:util';
import { shellWord } from '../interaction.js';
import { jsonError } from '../output.js';
import { CloudApiError, createCloudClient, unwrap } from '@dexto/cloud-client';
import { dextoSignIn } from '@dexto/agent-management';
import {
    MissingScopeFailure,
    readValue,
    signInCommand,
    UsageError,
    type Command,
    type CommandContext,
    type OptionSpec,
    type SignInContext,
} from './command.js';
import type { SignInFor } from './commands/account.js';
import {
    matchesPinnedConnection,
    namedCloudProject,
    pinConnection,
    type Connection,
    type ConnectionOverrides,
    type PinnedConnection,
} from './connection.js';
import {
    listWorkspaceApps,
    runWorkspaceApp,
    type WorkspaceApp,
} from './commands/workspace-apps.js';
import { createOutput, jsonKeys, printedSchema, type OutputFormat } from './output.js';
import { guardRuntime, unfiltered, type CloudRuntime } from './runtime.js';
import { forStream, safeText, signalOn } from '@dexto/tui/signal-text';
import { jsonResult } from '../output.js';
import { failureLines } from '../screens/fault.js';
import { pageHelpLines, type HelpSection } from '../screens/help.js';

/** One area of commands in help, such as `projects` under `cloud`. */
export interface Group {
    readonly name: string;
    readonly summary: string;
}

/** What the commands run against: injected so tests use a fake server and sign-in. */
export interface CloudHost {
    readonly openLocalAgent?: () => Promise<import('@dexto/core').DextoAgent>;
    readonly syncLocalChat?: (id: string) => Promise<void>;
    readonly commands: readonly Command[];
    /** Help's areas by the words before them, such as `cloud`. */
    readonly groups: Readonly<Record<string, readonly Group[]>>;
    readonly runtime: CloudRuntime;
    /** The connection for these overrides; null when signed out. */
    readonly resolveConnection: (overrides: ConnectionOverrides) => Promise<Connection | null>;
    /** The sign-in context login, logout, whoami and accounts run in. */
    readonly signIn: SignInFor;
    /** Discovers the full request, asks for confirmation, then signs in; false when declined. */
    readonly signInForScopes: (
        overrides: ConnectionOverrides,
        scopes: readonly string[],
        confirm: (scopes: readonly string[]) => Promise<boolean>
    ) => Promise<boolean>;
}

export const GLOBAL_OPTIONS: Readonly<Record<string, OptionSpec>> = {
    'api-base-url': {
        description: 'The API origin (default https://api.dexto.ai, or DEXTO_API_BASE_URL).',
        type: 'string',
        valueName: 'URL',
    },
    'api-key': {
        description:
            'Use this key instead of DEXTO_API_KEY or the saved sign-in; pass - to read it from stdin, or no value to be asked.',
        type: 'string',
        valueName: 'KEY',
    },
    profile: {
        description:
            'The saved sign-in to use for this run (or DEXTO_PROFILE); see dexto accounts list.',
        type: 'string',
        valueName: 'NAME',
    },
    project: {
        description:
            "The Cloud project to act in when you're signed in (or DEXTO_CLOUD_PROJECT); see dexto cloud projects list. Not a Dexto Project: commands take those as --in-project or <project>.",
        type: 'string',
        valueName: 'ID',
    },
    help: { description: 'Show help.', short: 'h', type: 'boolean' },
    json: {
        description:
            "Print JSON, failures included (on stderr). The default when stdout isn't a terminal.",
        type: 'boolean',
    },
    table: {
        description: "Print tables for people even when stdout isn't a terminal.",
        type: 'boolean',
    },
};

const NO_OVERRIDES: ConnectionOverrides = {
    apiBaseUrl: null,
    apiKey: null,
    cloudProject: null,
    profile: null,
};

/** Runs one command line, such as `cloud secrets list --json`; returns its exit code. */
export async function runCloud(host: CloudHost, argv: readonly string[]): Promise<number> {
    return await run(host, argv, true, { pinned: null });
}

interface RunState {
    pinned: PinnedConnection | null;
}

async function run(
    unguarded: CloudHost,
    argv: readonly string[],
    mayGrant: boolean,
    state: RunState
): Promise<number> {
    // Every command prints through the guarded runtime: see guardRuntime.
    const host: CloudHost = { ...unguarded, runtime: guardRuntime(unguarded.runtime) };
    const { runtime } = host;
    let globals: Globals;
    try {
        globals = await extractGlobals(runtime, argv);
    } catch (error) {
        // The format isn't settled yet: JSON as asked, or when no one reads stdout.
        return reportError(
            { overrides: NO_OVERRIDES, runtime },
            argv.includes('--json') || !runtime.stdoutIsTerminal,
            {
                text: groupHelp(host, argv.slice(0, 1)),
                command:
                    argv[0] === 'connect' || argv[0] === 'connections'
                        ? `dexto ${argv[0]} --help`
                        : 'dexto --help',
            },
            error
        );
    }
    const { command, words, rest } = matchCommand(host.commands, globals.rest);
    // `workspace` alone lists the apps; `workspace <app> …` is one of them, its operations from the
    // server. The CLI's own `workspace` commands, such as `tools` and `drive put`, match above.
    if (command === null && words[0] === 'workspace')
        return await runWorkspace(host, globals, argv, mayGrant, state);
    if (command === null) {
        if (!host.commands.some((each) => startsWith(each.path, words)))
            return reportError(
                { overrides: globals.overrides, runtime },
                createOutput(runtime, globals.format).json,
                { text: groupHelp(host, words.slice(0, 1)), command: 'dexto --help' },
                new UsageError(`Unknown command: dexto ${words.join(' ')}`)
            );
        return printHelp(runtime, globals, groupHelp(host, words), groupHelpJson(host, words));
    }
    if (globals.help)
        return printHelp(
            runtime,
            globals,
            commandHelp(command, subcommands(host, command)),
            commandHelpJson(command, subcommands(host, command))
        );

    const output = createOutput(runtime, globals.format);
    const signIn: SignInContext = { overrides: globals.overrides, runtime };
    // The arguments as parsed, for a fix that names the same parents.
    let positionals: readonly string[] = [];
    try {
        const parsed = parseArgs({
            allowPositionals: true,
            args: [...rest],
            options: Object.fromEntries(
                Object.entries(command.options ?? {}).map(([name, spec]) => [
                    name,
                    {
                        type: spec.type,
                        ...(spec.multiple === true ? { multiple: true } : {}),
                        ...(spec.short === undefined ? {} : { short: spec.short }),
                    },
                ])
            ),
            strict: true,
        });
        positionals = parsed.positionals;
        const required = requiredArguments(command);
        if (parsed.positionals.length < required)
            throw new UsageError(`Missing arguments: ${command.arguments ?? ''}`);
        refuseExtraArguments(command, parsed.positionals);
        return (await command.run(contextFor(host, globals, output, state), parsed)) ?? 0;
    } catch (thrown) {
        const error = asMissingScope(signIn, thrown);
        const grant: Grant =
            mayGrant &&
            !globals.yes &&
            error instanceof MissingScopeFailure &&
            runtime.prompt !== null &&
            !output.json
                ? await askToGrant(host, grantOverrides(globals.overrides, state.pinned), error)
                : { granted: false, failure: error };
        if (grant.granted) return await run(host, argv, false, state);
        return reportError(
            signIn,
            output.json,
            {
                text: commandHelp(command, subcommands(host, command)),
                command: `dexto ${command.path.join(' ')} --help`,
            },
            grant.failure,
            listFix(host.commands, command, positionals, globals.overrides, grant.failure)
        );
    }
}

/** How many `<argument>`s a command requires. */
function requiredArguments(command: Command): number {
    return (command.arguments ?? '').match(/<[^>]+>/gu)?.length ?? 0;
}

/**
 * A get, read or status command that names nothing there, or nothing valid, and has no fix of its
 * own: its group's list command, where there is one, shows the ids it takes. A nested list takes
 * its parents' ids first, as the get does (`sessions get <agent_id> <session_id>` lists with
 * `sessions list <agent_id>`), so those carry over.
 */
function listFix(
    commands: readonly Command[],
    command: Command,
    positionals: readonly string[],
    overrides: ConnectionOverrides,
    error: unknown
): string | undefined {
    if (!(error instanceof CommandFailure) || error.fix !== null) return undefined;
    if (error.kind !== 'not_found' && error.kind !== 'invalid_input') return undefined;
    if (!['get', 'read', 'status'].includes(command.path.at(-1) ?? '')) return undefined;
    const path = [...command.path.slice(0, -1), 'list'];
    const list = commands.find((each) => each.path.join(' ') === path.join(' '));
    if (list === undefined) return undefined;
    const parents = requiredArguments(list);
    // The ids it needs must be the get's own leading ones, with the get's id itself left out.
    if (parents >= requiredArguments(command) || parents > positionals.length) return undefined;
    // Listed where the command ran: the same profile, project and API.
    return [
        'dexto',
        ...(overrides.profile === null ? [] : ['--profile', overrides.profile]),
        ...(overrides.cloudProject === null ? [] : ['--project', overrides.cloudProject]),
        ...(overrides.apiBaseUrl === null ? [] : ['--api-base-url', overrides.apiBaseUrl]),
        ...path,
        ...positionals.slice(0, parents),
    ]
        .map(shellWord)
        .join(' ');
}

/** `workspace` or `workspace <app> [operation] [action] [--field value…]`. */
async function runWorkspace(
    host: CloudHost,
    globals: Globals,
    argv: readonly string[],
    mayGrant: boolean,
    state: RunState
): Promise<number> {
    const output = createOutput(host.runtime, globals.format);
    const context = contextFor(host, globals, output, state);
    const args = globals.rest.slice(1);
    try {
        if (args.every((arg) => arg.startsWith('-'))) {
            if (globals.help)
                return printHelp(host.runtime, globals, workspaceHelp(host, null), {
                    apps: null,
                    ...groupHelpJson(host, ['workspace']),
                });
            const apps = await listWorkspaceApps(context);
            return printHelp(host.runtime, globals, workspaceHelp(host, apps), {
                apps,
                ...groupHelpJson(host, ['workspace']),
            });
        }
        const appId = args[0] ?? '';
        return await runWorkspaceApp(
            context,
            args,
            globals.help,
            host.commands
                .filter((each) => each.path[0] === 'workspace' && each.path[1] === appId)
                .map((each) => ({
                    name: each.path.slice(2).join(' '),
                    summary: each.summary,
                    usage: `dexto ${usage(each)}`,
                }))
        );
    } catch (thrown) {
        const error = asMissingScope(context, thrown);
        const grant: Grant =
            mayGrant &&
            !globals.yes &&
            error instanceof MissingScopeFailure &&
            host.runtime.prompt !== null &&
            !output.json
                ? await askToGrant(host, grantOverrides(globals.overrides, state.pinned), error)
                : { granted: false, failure: error };
        if (grant.granted) return await run(host, argv, false, state);
        return reportError(
            context,
            output.json,
            { text: workspaceHelp(host, null), command: 'dexto workspace --help' },
            grant.failure
        );
    }
}

/** The workspace's apps, when listed, and the CLI's own workspace commands. */
function workspaceHelp(host: CloudHost, apps: readonly WorkspaceApp[] | null): string {
    const commands = host.commands.filter((command) => command.path[0] === 'workspace');
    const usages = commands.map((command) => usage(command));
    const width = Math.max(...usages.map((line) => line.length));
    return [
        'Usage: dexto workspace <app> [operation] [--field value…] [--yes]',
        '       dexto workspace <command>',
        '',
        'Use your Dexto workspace as yourself: the apps and tools your agents use over the Dexto MCP.',
        '',
        "Your workspace's apps (dexto workspace <app> lists what each does):",
        ...(apps === null
            ? ['  Run dexto workspace while signed in to list them.']
            : apps.length === 0
              ? ['  None yet.']
              : [`  ${apps.map((app) => safeText(app.id)).join(' · ')}`]),
        '',
        'Commands:',
        ...commands.map(
            (command, index) => `  ${(usages[index] ?? '').padEnd(width)}  ${command.summary}`
        ),
        '',
        'Find what to run: dexto find "<what you want to do>"',
        '',
    ].join('\n');
}

function grantOverrides(
    overrides: ConnectionOverrides,
    pinned: PinnedConnection | null
): ConnectionOverrides {
    return pinned === null ? overrides : { ...overrides, profile: pinned.profile };
}

type Grant = { readonly granted: true } | { readonly granted: false; readonly failure: unknown };

/**
 * At a terminal and without --yes, offers to sign in again for the permission. Otherwise the
 * failure to report: the missing permission when declined, or whatever broke the sign-in. Under
 * --yes the failure stands, with the sign-in that grants it as its fix.
 */
async function askToGrant(
    host: CloudHost,
    overrides: ConnectionOverrides,
    error: MissingScopeFailure
): Promise<Grant> {
    try {
        return (await signInAgainFor(host, overrides, error))
            ? { granted: true }
            : { granted: false, failure: error };
    } catch (failure) {
        return { granted: false, failure };
    }
}

async function signInAgainFor(
    host: CloudHost,
    overrides: ConnectionOverrides,
    error: MissingScopeFailure
): Promise<boolean> {
    const connection = await host.resolveConnection(overrides);
    const signedInAs = connection?.kind === 'oauth' ? connection.login.signedInAs : null;
    return await host.signInForScopes(overrides, error.scopes, async (scopes) => {
        // The same rows the approval page shows, with every scope named before anything opens.
        const rows = dextoSignIn.signInRequestRows({
            account: signedInAs === null ? null : safeText(signedInAs.account.email),
            organization: signedInAs === null ? null : safeText(signedInAs.organization.name),
            code: null,
            scopes: scopes.map(safeText),
            computer: safeText(hostname()),
            listScopes: true,
        });
        const answer =
            (await host.runtime.prompt?.(
                `${error.message} Sign in again to request:\n${dextoSignIn.signInRequestText(rows)}\nContinue? [y/N] `,
                { secret: false }
            )) ?? '';
        return /^y(es)?$/iu.test(answer.trim());
    });
}

function contextFor(
    host: CloudHost,
    globals: Globals,
    output: CommandContext['output'],
    state: RunState
): CommandContext {
    const { overrides } = globals;
    const named = namedCloudProject(overrides, host.runtime.environment);
    let checked: Promise<void> | null = null;
    const connection = async (options?: { readonly pin: true }): Promise<Connection> => {
        const pinned = state.pinned;
        const resolved = await host.resolveConnection(
            pinned === null ? overrides : { ...overrides, profile: pinned.profile }
        );
        if (pinned !== null && (resolved === null || !matchesPinnedConnection(pinned, resolved)))
            throw new CommandFailure(
                'failed',
                'Your Dexto account, project, or server changed during the command. Run it again.',
                null
            );
        if (resolved === null)
            throw new CommandFailure(
                'needs_sign_in',
                'Not signed in. Sign in, or set DEXTO_API_KEY to a developer key from your Cloud project.',
                signInCommand({ overrides, runtime: host.runtime }, [])
            );
        // A key acts in its own project and ignores a named one; only a person's token names one.
        if (named !== null && resolved.kind === 'oauth') {
            checked ??= requireCloudProject(host.runtime, resolved, named);
            await checked;
        }
        if (options?.pin === true && pinned === null && resolved.kind === 'oauth')
            state.pinned = pinConnection(resolved);
        else if (
            pinned?.accountId === null &&
            resolved.kind === 'oauth' &&
            resolved.login.signedInAs !== null
        )
            state.pinned = pinConnection(resolved);
        return resolved;
    };
    return {
        client: async () => {
            const resolved = await connection();
            return createCloudClient({
                apiBaseUrl: resolved.apiBaseUrl,
                token: resolved.token,
                // A key acts in its own project; only a person's token names one.
                cloudProject: resolved.kind === 'oauth' ? resolved.cloudProject : null,
                fetch: host.runtime.fetch,
            });
        },
        connection,
        invocation: globals.invocation,
        output,
        overrides,
        runtime: host.runtime,
        ...(host.openLocalAgent === undefined ? {} : { openLocalAgent: host.openLocalAgent }),
        ...(host.syncLocalChat === undefined ? {} : { syncLocalChat: host.syncLocalChat }),
    };
}

/**
 * Fails when --project or DEXTO_CLOUD_PROJECT names no Cloud project this sign-in acts in,
 * before the command reaches Dexto: a command that acts in no Cloud project would ignore it.
 */
async function requireCloudProject(
    runtime: CloudRuntime,
    connection: Connection,
    named: string
): Promise<void> {
    const client = createCloudClient({
        apiBaseUrl: connection.apiBaseUrl,
        token: connection.token,
        cloudProject: null,
        fetch: runtime.fetch,
    });
    const projects = (await unwrap(await client.GET('/v1/projects'))).data;
    if (projects.some((project) => project.id === named)) return;
    const yours = projects.map((project) => `${project.name} (${project.id})`).join(', ');
    throw new CommandFailure(
        'not_found',
        `No Cloud project ${named}. Your Cloud projects: ${yours === '' ? 'none' : yours}. --project names a Cloud project; for a Dexto Project, use the command's --in-project or <project> instead.`,
        'dexto cloud projects list'
    );
}

/** A `/v1` refusal that names the scope the sign-in lacks; any other error as it is. */
function asMissingScope(context: SignInContext, error: unknown): unknown {
    if (!(error instanceof CloudApiError) || error.status !== 403) return error;
    const details = error.details;
    const scope =
        typeof details === 'object' && details !== null && 'scope' in details
            ? details.scope
            : undefined;
    if (typeof scope !== 'string') return error;
    return new MissingScopeFailure(context, [scope], error.message);
}

interface FailureReport {
    readonly code: FailureKind | 'usage';
    readonly details: unknown;
    /** The API's own error code, such as `budget_exceeded`, when it gave one. */
    readonly apiCode: string | null;
    readonly fix: string | null;
    readonly message: string;
}

/** Help for where a failure happened: its text, and the command that prints it. */
interface Help {
    readonly text: string;
    readonly command: string;
}

/**
 * Prints a failure and returns its exit code: JSON on stderr for agents, otherwise a message with
 * the command's usage (for a usage mistake) or the command that fixes it. On Signal, the fault
 * block, and a usage mistake points at help instead of printing it.
 */
export function reportError(
    context: SignInContext,
    json: boolean,
    help: Help,
    error: unknown,
    fixOverride?: string
): number {
    const { runtime } = context;
    const original = error instanceof FailureWithDetails ? error.failure : error;
    const base = describeFailure(context, asMissingScope(context, original));
    const apiFailure =
        original instanceof CloudApiError
            ? original
            : original instanceof CommandFailure && original.cause instanceof CloudApiError
              ? original.cause
              : null;
    const cause = apiFailure === null ? base.details : apiFailure.details;
    const described =
        error instanceof FailureWithDetails
            ? {
                  ...base,
                  ...(apiFailure === null ? {} : { apiCode: apiFailure.code }),
                  details: {
                      ...error.details,
                      ...(cause === null || cause === undefined ? {} : { cause }),
                  },
              }
            : base;
    const failure = fixOverride === undefined ? described : { ...described, fix: fixOverride };
    if (json) {
        const error = {
            code: failure.code,
            message: failure.message,
            ...(failure.fix === null ? {} : { fix: failure.fix }),
            ...(failure.apiCode === null ? {} : { api_code: failure.apiCode }),
            ...(failure.details === null ? {} : { details: jsonKeys(failure.details) }),
        };
        runtime.writeError(
            /^dexto (?:connect|connections)(?: |$)/u.test(help.command)
                ? `${JSON.stringify({ error })}\n`
                : jsonError(error)
        );
    } else if (signalOn()) {
        // Styled, and its text cleaned by the Signal screen.
        unfiltered(runtime).writeError(
            `${forStream(process.stderr.isTTY === true, failureLines(failure, help.command)).join('\n')}\n`
        );
    } else if (failure.code === 'usage') {
        runtime.writeError(`${failure.message}\n\n${help.text}`);
    } else {
        runtime.writeError(
            `Error${failure.apiCode === null ? '' : ` (${safeText(failure.apiCode)})`}: ${safeText(failure.message)}\n`
        );
        if (failure.details !== null && !(error instanceof CommandFailure))
            runtime.writeError(jsonResult(failure.details));
        if (failure.fix !== null) runtime.writeError(`Run: ${safeText(failure.fix)}\n`);
    }
    return EXIT_CODES[failure.code];
}

function describeFailure(context: SignInContext, error: unknown): FailureReport {
    const report = (
        code: FailureReport['code'],
        message: string,
        fix: string | null,
        apiCode: string | null,
        details: unknown
    ): FailureReport => ({ apiCode, code, details: details ?? null, fix, message });
    if (error instanceof UsageError || isParseArgsError(error))
        return report('usage', error.message, null, null, null);
    if (error instanceof CommandFailure)
        return report(error.kind, error.message, error.fix, null, error.details);
    if (error instanceof CloudApiError) {
        if (error.status === 401)
            return report(
                'needs_sign_in',
                error.message,
                signInCommand(context, []),
                error.code,
                error.details
            );
        return report(
            error.status === 403
                ? // The account doesn't have the feature yet; a new sign-in won't help.
                  error.code === 'feature_flag_denied'
                    ? 'not_available'
                    : 'needs_permission'
                : error.status === 404
                  ? 'not_found'
                  : error.status === 400 || error.status === 413 || error.status === 422
                    ? 'invalid_input'
                    : 'failed',
            error.message,
            null,
            error.code,
            error.details
        );
    }
    if (error instanceof Error) return report('failed', error.message, null, null, null);
    return report('failed', 'The command failed.', null, null, null);
}

interface Globals {
    readonly format: OutputFormat;
    readonly help: boolean;
    /** The words as run, without any key, for commands that suggest running them again. */
    readonly invocation: readonly string[];
    readonly overrides: ConnectionOverrides;
    readonly rest: readonly string[];
    /** `--yes` was passed: never ask anything, fail with the fix instead. */
    readonly yes: boolean;
}

/**
 * Takes the global options out wherever they appear, before the command's own parsing.
 * `--api-key -` reads the key from stdin, and `--api-key` with no value asks for it, so the key
 * needn't sit in the shell history.
 */
async function extractGlobals(runtime: CloudRuntime, argv: readonly string[]): Promise<Globals> {
    const rest: string[] = [];
    let apiBaseUrl: string | null = null;
    let apiKey: string | null = null;
    let cloudProject: string | null = null;
    let profile: string | null = null;
    let help = false;
    let json = false;
    let table = false;
    let yes = false;
    const invocation: string[] = [];
    for (let index = 0; index < argv.length; index += 1) {
        const token = argv[index] ?? '';
        if (token === '--') {
            rest.push(...argv.slice(index));
            invocation.push(...argv.slice(index));
            break;
        }
        const [name, inline] = token.startsWith('--') ? splitOption(token) : [token, null];
        if (
            name === '--api-key' ||
            name === '--api-base-url' ||
            name === '--profile' ||
            name === '--project'
        ) {
            const value = inline ?? argv[index + 1];
            // Never take another option as the value, so `--project --api-key KEY` can't leave
            // the key behind as a word that gets printed back.
            const missing = value === undefined || (inline === null && value.startsWith('-'));
            if (name === '--api-key' && (missing || value === '-')) {
                if (value === '-') index += 1;
                apiKey = await readValue({ runtime }, 'Dexto API key: ', true);
                continue;
            }
            if (missing) throw new UsageError(`Missing value for ${name}.`);
            if (inline === null) index += 1;
            if (name === '--api-key') apiKey = value;
            else {
                invocation.push(name, value);
                if (name === '--project') cloudProject = value;
                else if (name === '--profile') profile = value;
                else apiBaseUrl = value;
            }
            continue;
        }
        // Authorization codes belong in command input, never in a suggested rerun.
        if (name === '--code') {
            const value = inline ?? argv[index + 1];
            if (value === undefined || (inline === null && value.startsWith('-') && value !== '-'))
                throw new UsageError('Missing value for --code. Use --code - to read stdin.');
            if (value !== '-')
                throw new UsageError('Read the authorization code from stdin with --code -.');
            rest.push(token);
            if (inline === null) {
                rest.push(value);
                index += 1;
            }
            continue;
        }
        // `--yes` stays for the command to read as well.
        if (token === '--yes') yes = true;
        if (token === '--json') json = true;
        else if (token === '--table') table = true;
        else if (token === '--help' || token === '-h') help = true;
        else rest.push(token);
        if (token !== '--help' && token !== '-h') invocation.push(token);
    }
    if (json && table) throw new UsageError('Pass --json or --table, not both.');
    return {
        format: json ? 'json' : table ? 'table' : 'auto',
        help,
        invocation,
        overrides: { apiBaseUrl, apiKey, cloudProject, profile },
        rest,
        yes,
    };
}

function splitOption(token: string): [string, string | null] {
    const equals = token.indexOf('=');
    return equals === -1 ? [token, null] : [token.slice(0, equals), token.slice(equals + 1)];
}

/**
 * Fails on a word past the command's last argument, which would otherwise be dropped silently.
 * A command whose last argument takes several words (`<x...>`) takes any number.
 */
function refuseExtraArguments(command: Command, positionals: readonly string[]): void {
    const declared = (command.arguments ?? '').match(/<[^>]+>|\[[^\]]+\]/gu) ?? [];
    if (declared.at(-1)?.includes('...') === true) return;
    const extra = positionals[declared.length];
    if (extra === undefined) return;
    throw new UsageError(
        `Unexpected argument: ${extra}.${
            command.options?.data !== undefined && /^\s*[[{]/u.test(extra)
                ? " Pass the request body with --data '<json>'."
                : ` Usage: dexto ${usage(command)}`
        }`
    );
}

/** The longest command whose path the leading words spell. */
function matchCommand(
    commands: readonly Command[],
    tokens: readonly string[]
): { command: Command | null; rest: readonly string[]; words: readonly string[] } {
    const words: string[] = [];
    for (const token of tokens) {
        if (token.startsWith('-')) break;
        const next = [...words, token];
        if (!commands.some((command) => startsWith(command.path, next))) break;
        words.push(token);
    }
    for (let length = words.length; length > 0; length -= 1) {
        const prefix = words.slice(0, length);
        const command = commands.find(
            (each) => each.path.length === length && startsWith(each.path, prefix)
        );
        if (command !== undefined) return { command, rest: tokens.slice(length), words: prefix };
    }
    const rest = tokens.slice(words.length);
    // A word after a group that names none of its commands, such as `cloud chat`, is unknown.
    const unknown = rest[0] !== undefined && !rest[0].startsWith('-') ? [rest[0]] : [];
    return {
        command: null,
        rest,
        words:
            words.length === 0
                ? tokens.filter((token) => !token.startsWith('-'))
                : [...words, ...unknown],
    };
}

function startsWith(path: readonly string[], prefix: readonly string[]): boolean {
    return prefix.every((word, index) => path[index] === word);
}

/** Help as text for people, or as JSON where the output is JSON. */
function printHelp(runtime: CloudRuntime, globals: Globals, text: string, json: unknown): number {
    if (createOutput(runtime, globals.format).json)
        runtime.writeOutput(
            `${JSON.stringify(json, null, globals.rest[0] === 'connect' || globals.rest[0] === 'connections' ? undefined : 2)}\n`
        );
    // Signal help is styled by its own screen.
    else if (signalOn()) unfiltered(runtime).writeOutput(text);
    else runtime.writeOutput(text);
    return 0;
}

/** A layer's own areas when it has them, otherwise its commands with their usage. */
function groupHelp(host: CloudHost, words: readonly string[]): string {
    const areas = host.groups[words.join(' ')];
    if (signalOn()) {
        const rows =
            areas?.map((group) => ({ term: group.name, description: group.summary })) ??
            host.commands
                .filter((command) => startsWith(command.path, words))
                .map((command) => ({ term: usage(command), description: command.summary }));
        return signalPage(`dexto ${words.join(' ')} <command>`, '', [
            { title: 'commands', rows },
            ...(areas === undefined ? [] : [optionSection('global options', GLOBAL_OPTIONS)]),
        ]);
    }
    if (areas !== undefined) {
        const width = Math.max(...areas.map((group) => group.name.length));
        return [
            `Usage: dexto ${words.join(' ')} <command>`,
            '',
            'Commands:',
            ...areas.map((group) => `  ${group.name.padEnd(width)}  ${group.summary}`),
            '',
            'Global options:',
            ...optionLines(GLOBAL_OPTIONS),
            '',
            "Output is JSON when stdout isn't a terminal; a failure's JSON on stderr names the command",
            'that fixes it. Exit codes: 0 done, 1 failed, 2 usage, 3 needs sign-in or permission,',
            '4 needs --yes (pass it only once your person has agreed), 5 not found, 6 waiting on a',
            'person (such as an approval).',
            '',
        ].join('\n');
    }
    return [
        `Usage: dexto ${words.join(' ')} <command>`,
        '',
        'Commands:',
        ...commandLines(host.commands.filter((command) => startsWith(command.path, words))),
        '',
    ].join('\n');
}

function groupHelpJson(host: CloudHost, words: readonly string[]): Record<string, unknown> {
    return {
        commands: commandsJson(host.commands.filter((command) => startsWith(command.path, words))),
        exit_codes: EXIT_CODE_MEANINGS,
        usage: `dexto ${words.join(' ')} <command>`,
    };
}

/** Each command's usage and summary, in aligned columns. */
function commandLines(commands: readonly Command[]): string[] {
    const usages = commands.map((command) => usage(command));
    const width = Math.max(...usages.map((line) => line.length));
    return commands.map(
        (command, index) => `  ${(usages[index] ?? '').padEnd(width)}  ${command.summary}`
    );
}

function commandsJson(commands: readonly Command[]): { summary: string; usage: string }[] {
    return commands.map((command) => ({
        summary: command.summary,
        usage: `dexto ${usage(command)}`,
    }));
}

/** The commands under this one, such as `import list` under `import`, so help can reach them. */
function subcommands(host: CloudHost, command: Command): readonly Command[] {
    return host.commands.filter(
        (each) => each.path.length > command.path.length && startsWith(each.path, command.path)
    );
}

function commandHelp(command: Command, children: readonly Command[]): string {
    if (signalOn())
        return signalPage(
            `dexto ${usage(command)}${command.options === undefined ? '' : ' [options]'}`,
            command.summary,
            [
                ...(command.options === undefined
                    ? []
                    : [optionSection('options', command.options)]),
                ...(command.examples === undefined
                    ? []
                    : [
                          {
                              title: 'examples',
                              rows: command.examples.map((example) => ({
                                  term: example,
                                  description: '',
                              })),
                          },
                      ]),
                ...(command.jsonOutput === undefined
                    ? []
                    : [
                          {
                              title: 'json output',
                              rows: [
                                  {
                                      term: '',
                                      description: JSON.stringify(
                                          printedSchema(command.jsonOutput)
                                      ),
                                  },
                              ],
                          },
                      ]),
                ...(children.length === 0
                    ? []
                    : [
                          {
                              title: 'commands',
                              rows: children.map((child) => ({
                                  term: usage(child),
                                  description: child.summary,
                              })),
                          },
                      ]),
                optionSection('global options', GLOBAL_OPTIONS),
            ]
        );
    return [
        `Usage: dexto ${usage(command)}${command.options === undefined ? '' : ' [options]'}`,
        '',
        command.summary,
        '',
        ...(command.options === undefined ? [] : ['Options:', ...optionLines(command.options), '']),
        ...(command.examples === undefined
            ? []
            : ['Examples:', ...command.examples.map((example) => `  ${example}`), '']),
        ...(command.jsonOutput === undefined
            ? []
            : ['JSON output:', JSON.stringify(printedSchema(command.jsonOutput), null, 2), '']),
        ...(children.length === 0 ? [] : ['Commands:', ...commandLines(children), '']),
        'Global options:',
        ...optionLines(GLOBAL_OPTIONS),
        '',
    ].join('\n');
}

function commandHelpJson(command: Command, children: readonly Command[]): unknown {
    return {
        options: Object.entries({ ...command.options, ...GLOBAL_OPTIONS }).map(([name, spec]) => ({
            description: spec.description,
            name: `--${name}`,
            type: spec.type,
            ...(spec.multiple === true ? { multiple: true } : {}),
        })),
        summary: command.summary,
        usage: `dexto ${usage(command)}`,
        ...(command.examples === undefined ? {} : { examples: command.examples }),
        ...(command.jsonOutput === undefined
            ? {}
            : { json_output: printedSchema(command.jsonOutput) }),
        ...(children.length === 0 ? {} : { commands: commandsJson(children) }),
    };
}

function usage(command: Command): string {
    return [...command.path, ...(command.arguments === undefined ? [] : [command.arguments])].join(
        ' '
    );
}

function signalPage(usageLine: string, summary: string, sections: readonly HelpSection[]): string {
    return `${pageHelpLines(usageLine, summary, sections).join('\n')}\n`;
}

function optionSection(title: string, options: Readonly<Record<string, OptionSpec>>): HelpSection {
    return {
        title,
        rows: Object.entries(options).map(([name, spec]) => ({
            term: `${spec.short === undefined ? '' : `-${spec.short}, `}--${name}${
                spec.type === 'string' ? ` ${spec.valueName ?? 'VALUE'}` : ''
            }`,
            description: spec.description,
        })),
    };
}

function optionLines(options: Readonly<Record<string, OptionSpec>>): string[] {
    const labels = Object.entries(options).map(
        ([name, spec]) =>
            `${spec.short === undefined ? '    ' : `-${spec.short}, `}--${name}${
                spec.type === 'string' ? ` ${spec.valueName ?? 'VALUE'}` : ''
            }${spec.multiple === true ? ' ...' : ''}`
    );
    const width = Math.max(...labels.map((label) => label.length));
    return Object.values(options).map(
        (spec, index) => `  ${(labels[index] ?? '').padEnd(width)}  ${spec.description}`
    );
}

function isParseArgsError(error: unknown): error is Error {
    return (
        error instanceof Error &&
        'code' in error &&
        typeof error.code === 'string' &&
        error.code.startsWith('ERR_PARSE_ARGS_')
    );
}

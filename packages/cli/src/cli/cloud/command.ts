// The shape every cloud command shares: its path, arguments, options and handler.
import { readFile } from 'node:fs/promises';

import type { CloudClient } from '@dexto/cloud-client';

import { CommandFailure } from '../failure.js';
import { isSshSession } from '../auth/ssh.js';
import { shellWord } from '../interaction.js';

import type { Connection, ConnectionOverrides } from './connection.js';
import type { Output } from './output.js';
import type { CloudRuntime } from './runtime.js';

export interface OptionSpec {
    readonly description: string;
    readonly multiple?: true;
    readonly short?: string;
    readonly type: 'boolean' | 'string';
    /** The value's name in help, such as ID; string options only. */
    readonly valueName?: string;
}

export interface Command {
    /** Such as `<agent_id> [message...]`; `<x>` is required, `[x]` optional. */
    readonly arguments?: string;
    readonly examples?: readonly string[];
    readonly jsonOutput?: unknown;
    readonly options?: Readonly<Record<string, OptionSpec>>;
    /** The words that select it, such as ["agents", "sessions", "list"]. */
    readonly path: readonly string[];
    readonly summary: string;
    run(context: CommandContext, input: CommandInput): Promise<number | void>;
}

export interface CommandInput {
    readonly positionals: readonly string[];
    readonly values: Readonly<Record<string, string | boolean | (string | boolean)[] | undefined>>;
}

export interface CommandContext {
    /** Available to local chat commands registered by the CLI runtime. */
    readonly openLocalAgent?: () => Promise<import('@dexto/core').DextoAgent>;
    readonly syncLocalChat?: (id: string) => Promise<void>;
    /** The /v1 client for the resolved credential; fails with how to sign in when there is none. */
    client(): Promise<CloudClient>;
    /** Pin the resolved target for this invocation when a command needs stable consent. */
    connection(options?: { readonly pin: true }): Promise<Connection>;
    /** The words the command was run with, its connection options included and any key left out. */
    readonly invocation: readonly string[];
    readonly output: Output;
    readonly overrides: ConnectionOverrides;
    readonly runtime: CloudRuntime;
}

/** A mistake in how the command was called: printed with the command's usage. */
export class UsageError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'UsageError';
    }
}

/** A permission the sign-in lacks: signing in again for `scope` (one, or several comma-separated) fixes it. */
export class MissingScopeFailure extends CommandFailure {
    /** Every permission the sign-in lacks, each its own OAuth scope. */
    readonly scopes: readonly string[];

    constructor(context: SignInContext, scopes: readonly string[], message: string) {
        if (scopes.length === 0)
            throw new Error('A missing-scope failure names at least one scope.');
        super('needs_permission', message, signInCommand(context, scopes));
        this.name = 'MissingScopeFailure';
        this.scopes = scopes;
    }
}

export function stringOption(input: CommandInput, name: string): string | undefined {
    const value = input.values[name];
    return typeof value === 'string' ? value : undefined;
}

export function requiredOption(input: CommandInput, name: string): string {
    const value = stringOption(input, name);
    if (value === undefined) throw new UsageError(`--${name} is required.`);
    return value;
}

export function listOption(input: CommandInput, name: string): string[] {
    const value = input.values[name];
    return Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string')
        : [];
}

export function flag(input: CommandInput, name: string): boolean {
    return input.values[name] === true;
}

export function integerOption(input: CommandInput, name: string): number | undefined {
    const value = stringOption(input, name);
    if (value === undefined) return undefined;
    const parsed = Number(value);
    if (!Number.isInteger(parsed)) throw new UsageError(`--${name} must be a whole number.`);
    return parsed;
}

/** A whole-number option between `min` and `max`, checked before anything is sent. */
export function boundedOption(
    input: CommandInput,
    name: string,
    min: number,
    max: number
): number | undefined {
    const value = integerOption(input, name);
    if (value !== undefined && (value < min || value > max))
        throw new UsageError(`--${name} must be between ${min} and ${max}.`);
    return value;
}

/** A string option that must be one of `values`, checked before anything is sent. */
export function choiceOption<const T extends string>(
    input: CommandInput,
    name: string,
    values: readonly T[]
): T | undefined {
    const value = stringOption(input, name);
    if (value === undefined) return undefined;
    const found = values.find((each) => each === value);
    if (found === undefined)
        throw new UsageError(`--${name} must be one of: ${values.join(', ')}.`);
    return found;
}

export function argument(input: CommandInput, index: number, name: string): string {
    const value = input.positionals[index];
    if (value === undefined) throw new UsageError(`Missing ${name}.`);
    return value;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * An id argument that is a UUID, such as a chat's, a run's or a Site's. One that can't be an id
 * fails as invalid input before anything is sent, so only a well-formed id can be not found.
 */
export function uuidArgument(input: CommandInput, index: number, name: string): string {
    const value = argument(input, index, name);
    if (!UUID.test(value))
        throw new CommandFailure('invalid_input', `${value} isn't a valid <${name}>.`, null);
    return value;
}

/**
 * A `<chat_id>`: a chat's id, or a link to it or its Project that Dexto reads as given. Anything
 * else fails as invalid input before anything is sent.
 */
export function chatArgument(input: CommandInput, index: number): string {
    const value = argument(input, index, 'chat_id');
    if (!UUID.test(value) && !URL.canParse(value))
        throw new CommandFailure('invalid_input', `${value} isn't a chat's id or link.`, null);
    return value;
}

const PROJECT_PATH = /\/desktop\/apps\/chat\/projects\/([^/?#]+)\/?(?:[?#].*)?$/u;

/** The Project's id, from its id or its page's link, for tools that take only the id. */
export function projectId(project: string): string {
    const trimmed = project.trim();
    const id = UUID.test(trimmed) ? trimmed : PROJECT_PATH.exec(trimmed)?.[1];
    if (id === undefined || !UUID.test(id))
        throw new CommandFailure('invalid_input', `${project} isn't a Project's id or link.`, null);
    return id.toLowerCase();
}

/** The `<project>` argument as given, id or link, once it is checked to be one. */
export function projectArgument(input: CommandInput): string {
    const project = argument(input, 0, 'project');
    projectId(project);
    return project;
}

/** `--limit` and `--after`, which every list takes. */
export const PAGE_OPTIONS = {
    after: {
        description: 'Start after this cursor, from the previous page.',
        type: 'string',
        valueName: 'CURSOR',
    },
    limit: { description: 'How many to return.', type: 'string', valueName: 'N' },
} as const satisfies Record<string, OptionSpec>;

export function pageQuery(input: CommandInput): { after?: string; limit?: number } {
    const after = stringOption(input, 'after');
    const limit = integerOption(input, 'limit');
    return {
        ...(after === undefined ? {} : { after }),
        ...(limit === undefined ? {} : { limit }),
    };
}

/** `--data <json>` and `--file <path|->`, for request bodies too rich for flags. */
export const BODY_OPTIONS = {
    data: { description: 'The request body as JSON.', type: 'string', valueName: 'JSON' },
    file: {
        description: 'Read the request body from a JSON file, or - for stdin.',
        type: 'string',
        valueName: 'PATH',
    },
} as const satisfies Record<string, OptionSpec>;

/** The JSON body from --data or --file; null when neither was given. */
export async function readJsonBody(context: CommandContext, input: CommandInput): Promise<unknown> {
    const data = stringOption(input, 'data');
    const file = stringOption(input, 'file');
    if (data !== undefined && file !== undefined)
        throw new UsageError('Pass --data or --file, not both.');
    const text =
        data ??
        (file === undefined
            ? null
            : file === '-'
              ? await context.runtime.readStdin()
              : await readFile(file, 'utf8'));
    if (text === null) return null;
    try {
        return JSON.parse(text);
    } catch {
        throw new UsageError(`The request body is not valid JSON${file ? ` (${file})` : ''}.`);
    }
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A text file's whole contents, or stdin for `-`, as they are; a file it can't read is named. */
export async function readTextFile(context: CommandContext, file: string): Promise<string> {
    if (file === '-') return await context.runtime.readStdin();
    try {
        return await readFile(file, 'utf8');
    } catch {
        throw new UsageError(`Can't read ${file}: give a text file's path, or - for stdin.`);
    }
}

/** A value the person types, hidden when secret, or piped on stdin. */
export async function readValue(
    context: Pick<CommandContext, 'runtime'>,
    question: string,
    secret: boolean
): Promise<string> {
    const value =
        context.runtime.prompt === null
            ? (await context.runtime.readStdin()).replace(/\r?\n$/u, '')
            : await context.runtime.prompt(question, { secret });
    if (value.length === 0) throw new UsageError('No value was given.');
    return value;
}

export const DRY_RUN_OPTION = {
    'dry-run': {
        description: 'Check the input and show the call, without making it.',
        type: 'boolean',
    },
} as const satisfies Record<string, OptionSpec>;

/** What a write would call, said instead of calling it. */
export function showDryRun(
    context: CommandContext,
    tool: string,
    call: Record<string, unknown>
): void {
    context.output.result(
        { dryRun: true, tool, arguments: call },
        `Would call ${tool} with ${JSON.stringify(call)}.`
    );
}

export const YES_OPTION = {
    yes: {
        description: 'Go ahead without being asked. Pass it only once your person has agreed.',
        type: 'boolean',
    },
} as const satisfies Record<string, OptionSpec>;

/**
 * Whether a sign-in here should use a device code: no one is at this terminal, or it is an SSH
 * session, whose loopback redirect a browser on the person's own device can't reach.
 */
export function signsInWithDevice(runtime: CloudRuntime): boolean {
    return runtime.prompt === null || isSshSession(runtime.environment);
}

/** What saying how to sign in again needs: the process, and the profile `--profile` chose. */
export type SignInContext = Pick<CommandContext, 'overrides' | 'runtime'>;

/** How a cloud command signs in again, using its profile and terminal. */
export function signInCommand(context: SignInContext, scopes: readonly string[]): string {
    return loginCommand(
        { profile: context.overrides.profile, device: signsInWithDevice(context.runtime) },
        scopes
    );
}

/**
 * How to sign in again, to the same app and profile, with a device code where a browser can't
 * finish it.
 */
export function loginCommand(
    input: { readonly profile: string | null; readonly device: boolean },
    scopes: readonly string[]
): string {
    const profile = input.profile;
    return [
        'dexto',
        'login',
        ...(profile === null ? [] : ['--profile', profile]),
        ...(input.device ? ['--device'] : []),
        ...scopes.flatMap((scope) => ['--scope', scope]),
    ]
        .map(shellWord)
        .join(' ');
}

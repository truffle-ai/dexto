import { unwrap, type paths, type V1Response } from '@dexto/cloud-client';
import { CommandFailure } from '../../failure.js';
import {
    argument,
    BODY_OPTIONS,
    flag,
    isJsonObject,
    readJsonBody,
    readTextFile,
    signInCommand,
    stringOption,
    UsageError,
    type Command,
    type CommandContext,
    type CommandInput,
} from '../command.js';
import type { Column } from '../output.js';
import { requireLoginScopes } from './deploys.js';

type Create = paths['/v1/environments']['post']['requestBody']['content']['application/json'];
type Environment = V1Response<'/v1/environments', 'get'>['data'][number];
type Build = NonNullable<Environment['latest_build']>;
const columns: readonly Column<Environment>[] = [
    { header: 'id', value: (row) => row.id },
    { header: 'name', value: (row) => row.name },
    { header: 'visibility', value: (row) => row.visibility },
    { header: 'default', value: (row) => (row.is_default ? 'yes' : '') },
    { header: 'state', value: (row) => row.state },
    { header: 'latest build', value: (row) => label(row.latest_build) },
];
const buildColumns: readonly Column<Build>[] = [
    { header: 'id', value: (row) => row.id },
    { header: '#', value: (row) => String(row.number) },
    { header: 'status', value: (row) => row.status },
    { header: 'trigger', value: (row) => row.trigger },
    { header: 'created', value: (row) => row.created_at },
    { header: 'finished', value: (row) => row.finished_at },
    { header: 'error', value: (row) => row.error },
];
const options = {
    data: {
        ...BODY_OPTIONS.data,
        description:
            'The Environment spec as JSON, e.g. {"repos":[{"repository":"owner/name","ref":"main"}]}.',
    },
    file: {
        ...BODY_OPTIONS.file,
        description: 'Read the Environment spec as JSON from a file, or - for stdin.',
    },
    visibility: { type: 'string', description: 'personal or team' },
    'dry-run': { type: 'boolean', description: 'Show the request without sending it.' },
} as const;

async function person(context: CommandContext) {
    const connection = await context.connection();
    if (connection.kind !== 'oauth') {
        const fix =
            connection.source === 'flag'
                ? 'Drop --api-key'
                : connection.source === 'environment'
                  ? 'Unset DEXTO_API_KEY'
                  : 'This profile is signed in with a key';
        throw new CommandFailure(
            'needs_sign_in',
            `Environments need a person's sign-in, not an API key. ${fix}; sign in as yourself.`,
            signInCommand(context, [])
        );
    }
    return context.client();
}
/** A person's client that may change Environments: their sign-in holds cloud:write. */
async function writer(context: CommandContext) {
    const client = await person(context);
    await requireLoginScopes(context, ['cloud:write']);
    return client;
}
function label(build: Build | null): string {
    return build === null ? 'none' : `#${build.number} ${build.status}`;
}
function visibility(input: CommandInput): 'personal' | 'team' | undefined {
    const value = stringOption(input, 'visibility');
    if (value === undefined || value === 'personal' || value === 'team') return value;
    throw new UsageError('--visibility is personal or team.');
}
async function spec(context: CommandContext, input: CommandInput): Promise<Create['spec'] | null> {
    const value = await readJsonBody(context, input);
    if (value === null) return null;
    if (!isSpec(value)) throw new UsageError('The spec is a JSON object with a "repos" list.');
    return value;
}
function isSpec(value: unknown): value is Create['spec'] {
    return isJsonObject(value) && Array.isArray(value.repos);
}
function dryRun(context: CommandContext, method: string, path: string, body: unknown) {
    context.output.result(
        { dry_run: true, request: { method, path, body } },
        `Would send ${method} ${path}${body === null ? '' : ` ${JSON.stringify(body)}`}.`
    );
}
const list: Command = {
    path: ['cloud', 'environments', 'list'],
    summary: 'List the Environments you can read.',
    async run(context) {
        context.output.list(
            await unwrap(await (await person(context)).GET('/v1/environments')),
            columns
        );
    },
};
const get: Command = {
    path: ['cloud', 'environments', 'get'],
    arguments: '<environment_id>',
    summary: 'Show an Environment.',
    async run(context, input) {
        const environment_id = argument(input, 0, 'environment_id');
        context.output.record(
            await unwrap(
                await (
                    await person(context)
                ).GET('/v1/environments/{environment_id}', { params: { path: { environment_id } } })
            )
        );
    },
};
const create: Command = {
    path: ['cloud', 'environments', 'create'],
    arguments: '<name>',
    options,
    summary: 'Create an Environment and queue its first build.',
    async run(context, input) {
        const value = await spec(context, input);
        if (value === null) throw new UsageError('Pass the spec with --data or --file.');
        const name = argument(input, 0, 'name');
        const v = visibility(input);
        const body = { name, spec: value, ...(v === undefined ? {} : { visibility: v }) };
        if (flag(input, 'dry-run')) return dryRun(context, 'POST', '/v1/environments', body);
        const row = await unwrap(await (await writer(context)).POST('/v1/environments', { body }));
        context.output.result(
            row,
            `Created Environment ${row.id} (${row.name}); build ${label(row.latest_build)}.`
        );
    },
};
const update: Command = {
    path: ['cloud', 'environments', 'update'],
    arguments: '<environment_id>',
    options: {
        ...options,
        name: { type: 'string', description: 'Rename it.' },
        'setup-script': {
            type: 'string',
            valueName: 'PATH',
            description:
                "Replace only the setup script with this file's text, or - for stdin; the rest of the spec stays. A changed script queues a build.",
        },
    },
    summary: 'Change an Environment: its name, visibility, whole spec, or only its setup script.',
    examples: [
        'dexto cloud environments update "$ENVIRONMENT_ID" --setup-script setup.sh --json',
        'dexto cloud environments update "$ENVIRONMENT_ID" --file spec.json --dry-run --json',
    ],
    async run(context, input) {
        const environment_id = argument(input, 0, 'environment_id');
        const name = stringOption(input, 'name');
        const scriptPath = stringOption(input, 'setup-script');
        if (
            scriptPath !== undefined &&
            (stringOption(input, 'data') !== undefined || stringOption(input, 'file') !== undefined)
        )
            throw new UsageError(
                'Pass --setup-script, or a whole spec with --data or --file, not both.'
            );
        const script =
            scriptPath === undefined ? undefined : await readTextFile(context, scriptPath);
        const given = await spec(context, input);
        const v = visibility(input);
        if (name === undefined && given === null && v === undefined && script === undefined)
            throw new UsageError(
                'Pass --name, --visibility, --setup-script, or a spec with --data or --file.'
            );
        const dry = flag(input, 'dry-run');
        const target = { params: { path: { environment_id } } };
        const client =
            script === undefined && dry ? null : await (dry ? person(context) : writer(context));
        let value = given;
        if (script !== undefined && client !== null) {
            // The API replaces the whole spec, so the script goes into the spec saved now.
            const current = await unwrap(
                await client.GET('/v1/environments/{environment_id}', target)
            );
            if (current.spec.setup_script === script && name === undefined && v === undefined) {
                context.output.result(
                    { ...current, unchanged: true },
                    `Environment ${current.id} already has that setup script; nothing changed.`
                );
                return;
            }
            value =
                current.spec.setup_script === script
                    ? null
                    : { ...current.spec, setup_script: script };
        }
        const body = {
            ...(name === undefined ? {} : { name }),
            ...(value === null ? {} : { spec: value }),
            ...(v === undefined ? {} : { visibility: v }),
        };
        if (dry || client === null)
            return dryRun(
                context,
                'PATCH',
                `/v1/environments/${encodeURIComponent(environment_id)}`,
                body
            );
        const row = await unwrap(
            await client.PATCH('/v1/environments/{environment_id}', { ...target, body })
        );
        context.output.result(row, `Updated Environment ${row.id}.`);
    },
};
const rebuild: Command = {
    path: ['cloud', 'environments', 'rebuild'],
    arguments: '<environment_id>',
    options: { 'dry-run': options['dry-run'] },
    summary: 'Queue a build of an Environment.',
    async run(context, input) {
        const environment_id = argument(input, 0, 'environment_id');
        if (flag(input, 'dry-run'))
            return dryRun(
                context,
                'POST',
                `/v1/environments/${encodeURIComponent(environment_id)}/rebuild`,
                null
            );
        const row = await unwrap(
            await (
                await writer(context)
            ).POST('/v1/environments/{environment_id}/rebuild', {
                params: { path: { environment_id } },
            })
        );
        context.output.result(row, `Queued build ${label(row)}.`);
    },
};
const listBuilds: Command = {
    path: ['cloud', 'environments', 'builds', 'list'],
    arguments: '<environment_id>',
    summary: 'List an Environment’s latest builds.',
    async run(context, input) {
        const environment_id = argument(input, 0, 'environment_id');
        context.output.list(
            await unwrap(
                await (
                    await person(context)
                ).GET('/v1/environments/{environment_id}/builds', {
                    params: { path: { environment_id } },
                })
            ),
            buildColumns
        );
    },
};
const getBuild: Command = {
    path: ['cloud', 'environments', 'builds', 'get'],
    arguments: '<environment_id> <build_id>',
    summary: 'Show a build and its log.',
    async run(context, input) {
        const environment_id = argument(input, 0, 'environment_id');
        const build_id = argument(input, 1, 'build_id');
        context.output.record(
            await unwrap(
                await (
                    await person(context)
                ).GET('/v1/environments/{environment_id}/builds/{build_id}', {
                    params: { path: { environment_id, build_id } },
                })
            )
        );
    },
};
export const environmentCommands: readonly Command[] = [
    list,
    get,
    create,
    update,
    rebuild,
    listBuilds,
    getBuild,
];

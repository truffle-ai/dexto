// Private Postgres databases on the account MCP: create one, migrate it, and let a Function use it.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { CommandFailure } from '../../failure.js';
import {
    argument,
    choiceOption,
    flag,
    signInCommand,
    UsageError,
    YES_OPTION,
    type Command,
    type CommandContext,
} from '../command.js';
import { DRY_RUN, writeWorkspaceTool } from './managed-function-writes.js';
import { requireLoginScopes } from './deploys.js';

const create: Command = {
    path: ['workspace', 'postgres', 'create'],
    arguments: '<name>',
    summary:
        'Create, or find again, your private Postgres database by name in the Default Cloud project. Asks first.',
    examples: ['dexto workspace postgres create orders --yes --json'],
    options: { ...DRY_RUN, ...YES_OPTION },
    async run(context, input) {
        const name = argument(input, 0, 'name');
        await writeWorkspaceTool(
            context,
            input,
            'data_resources:write',
            'dexto_postgres_create',
            { name },
            `Create Postgres database ${name}`
        );
    },
};

const migrate: Command = {
    path: ['workspace', 'postgres', 'migrate'],
    arguments: '<resource_id> <migration_id> <file>',
    summary:
        'Apply a named SQL migration from a file, or stdin for -, without BEGIN or COMMIT. Asks first; repeating it is safe.',
    examples: [
        'dexto workspace postgres migrate "$RESOURCE_ID" 001_orders migrations/001_orders.sql --yes --json',
    ],
    options: { ...DRY_RUN, ...YES_OPTION },
    async run(context, input) {
        const resourceId = argument(input, 0, 'resource_id');
        const migrationId = argument(input, 1, 'migration_id');
        const file = argument(input, 2, 'file');
        if (file === '-' && !flag(input, 'dry-run')) {
            const connection = await context.connection({ pin: true });
            if (connection.kind !== 'oauth')
                throw new CommandFailure(
                    'needs_sign_in',
                    "Workspace tools act as you, so an API key can't use them. Sign in as yourself.",
                    signInCommand(context, [])
                );
            await requireLoginScopes(context, ['data_resources:write']);
            if (!flag(input, 'yes'))
                throw new CommandFailure(
                    'needs_confirmation',
                    'Review the migration SQL before supplying it on stdin, then run with --yes.',
                    null
                );
        }
        const sql = await readSql(context, file);
        const source =
            file === '-'
                ? 'stdin'
                : `file ${JSON.stringify(resolve(file))} (SHA-256 ${createHash('sha256').update(sql).digest('hex')})`;
        const title = `Apply migration ${JSON.stringify(migrationId)} to Postgres database ${JSON.stringify(resourceId)} from ${source}. Review the SQL before approving`;
        await writeWorkspaceTool(
            context,
            input,
            'data_resources:write',
            'dexto_postgres_migrate',
            {
                resourceId,
                migrationId,
                sql: flag(input, 'dry-run')
                    ? `[redacted; ${Buffer.byteLength(sql, 'utf8')} bytes]`
                    : sql,
            },
            title
        );
    },
};

const grant: Command = {
    path: ['workspace', 'postgres', 'grant'],
    arguments: '<resource_id> <function_id>',
    summary: 'Give a Function read or write access to your Postgres database. Asks first.',
    examples: [
        'dexto workspace postgres grant "$RESOURCE_ID" "$FUNCTION_ID" --access write --yes --json',
    ],
    options: {
        access: { type: 'string', valueName: 'ACCESS', description: 'read or write.' },
        ...DRY_RUN,
        ...YES_OPTION,
    },
    async run(context, input) {
        const resourceId = argument(input, 0, 'resource_id');
        const functionId = argument(input, 1, 'function_id');
        const access = choiceOption(input, 'access', ['read', 'write']);
        if (access === undefined) throw new UsageError('--access is required.');
        await writeWorkspaceTool(
            context,
            input,
            'data_resources:write',
            'dexto_postgres_grant',
            { resourceId, functionId, access },
            `Grant Function ${functionId} ${access} access to Postgres database ${resourceId}`
        );
    },
};

/** The migration SQL in a file, or in stdin for -. */
async function readSql(context: CommandContext, file: string): Promise<string> {
    const sql =
        file === '-'
            ? await context.runtime.readStdin()
            : await readFile(file, 'utf8').catch(() => {
                  throw new UsageError(`Cannot read ${file}.`);
              });
    if (sql.trim().length === 0)
        throw new UsageError(`${file === '-' ? 'stdin' : file} has no SQL.`);
    return sql;
}

export const postgresCommands: readonly Command[] = [create, migrate, grant];

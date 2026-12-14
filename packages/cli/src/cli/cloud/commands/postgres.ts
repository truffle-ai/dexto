// Private Postgres databases on the account MCP: create one, migrate it, and let a Function use it.
import { readFile } from 'node:fs/promises';
import { requireConsent } from '../../interaction.js';
import {
    argument,
    choiceOption,
    flag,
    UsageError,
    YES_OPTION,
    type Command,
    type CommandContext,
} from '../command.js';
import { DRY_RUN, writeWorkspaceTool } from './managed-function-writes.js';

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
        const title = `Apply migration ${migrationId} to Postgres database ${resourceId}`;
        let approvedInput = input;
        if (
            file === '-' &&
            context.runtime.prompt !== null &&
            !flag(input, 'yes') &&
            !flag(input, 'dry-run')
        ) {
            await requireConsent(
                context,
                false,
                `"${title}" asks before reading SQL from your terminal.`
            );
            approvedInput = { ...input, values: { ...input.values, yes: true } };
        }
        const sql = await readSql(context, file);
        await writeWorkspaceTool(
            context,
            approvedInput,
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

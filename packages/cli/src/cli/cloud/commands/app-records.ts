// `apps records update`: replace one shared App record you can edit, checked against the version
// you last read, over Dexto's `dexto_app_record_update` tool.

import { CommandFailure } from '../../failure.js';

import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import {
    argument,
    BODY_OPTIONS,
    flag,
    readJsonBody,
    stringOption,
    UsageError,
    YES_OPTION,
    type Command,
} from '../command.js';
import { rerunWith } from '../../interaction.js';
import { requireLoginScopes } from './deploys.js';
import {
    agreeToCall,
    listWorkspaceTools,
    queryWorkspaceTool,
    toolCallLevel,
    WorkspaceToolFailure,
} from './workspace.js';

const TOOL = 'dexto_app_record_update';

const ResultSchema = z.object({ version: z.string() }).passthrough();

const update: Command = {
    arguments: '<ref>',
    examples: [
        'dexto apps records update "$RECORD_REF" --file record.json --expected-version "$VERSION" --yes --json',
    ],
    options: {
        data: {
            description: "The record's new value as JSON; it must match the collection's schema.",
            type: 'string',
            valueName: 'JSON',
        },
        file: {
            ...BODY_OPTIONS.file,
            description: "Read the record's new value from a JSON file, or - for stdin.",
        },
        'expected-version': {
            description:
                "The record's edit version from when you last read it (dexto_resolve's edit.version); a newer record fails as a conflict.",
            type: 'string',
            valueName: 'VERSION',
        },
        'request-id': {
            description:
                'A UUID naming this edit; sent again, it repeats the first result instead of editing twice. Picked and printed when not given.',
            type: 'string',
            valueName: 'UUID',
        },
        ...YES_OPTION,
    },
    path: ['apps', 'records', 'update'],
    summary:
        "Replace the value of one App record whose owner gave you editor access, if it hasn't changed since you read it. Asks first. Requires apps:write.",
    async run(context, input) {
        const ref = argument(input, 0, 'ref').trim();
        if (ref.length === 0) throw new UsageError('<ref> is empty.');
        const expectedVersion = stringOption(input, 'expected-version');
        if (expectedVersion === undefined || expectedVersion.length === 0)
            throw new UsageError(
                "Pass the record's edit version from when you last read it with --expected-version."
            );
        const given = stringOption(input, 'request-id');
        if (given !== undefined && !z.string().uuid().safeParse(given).success)
            throw new UsageError('--request-id must be a UUID.');
        const requestId = given ?? randomUUID();
        if (stringOption(input, 'data') === undefined && stringOption(input, 'file') === undefined)
            throw new UsageError("Pass the record's new value as JSON with --data or --file.");
        const call = { ref, value: await readJsonBody(context, input), expectedVersion, requestId };

        await requireLoginScopes(context, ['apps:write']);
        const tool = (await listWorkspaceTools(context)).find((each) => each.name === TOOL);
        if (tool === undefined)
            throw new CommandFailure(
                'failed',
                "This Dexto can't edit shared App records yet.",
                null
            );
        const agreed = await agreeToCall(
            context,
            {
                level: toolCallLevel(tool, call),
                schema: tool.inputSchema,
                title: `Replace the App record ${ref}`,
            },
            flag(input, 'yes')
        );
        let version: string;
        try {
            version = ResultSchema.parse(
                await queryWorkspaceTool(context, TOOL, { ...call, ...agreed })
            ).version;
        } catch (error) {
            if (error instanceof WorkspaceToolFailure && error.data.kind === 'conflict')
                throw new CommandFailure('conflict', error.message, null);
            // A refusal is certain. Anything else may have made the edit: the same request id,
            // sent again, returns that edit's result instead of editing twice.
            if (
                error instanceof WorkspaceToolFailure ||
                (error instanceof CommandFailure && error.kind !== 'failed')
            )
                throw error;
            const lead =
                error instanceof z.ZodError
                    ? "Dexto didn't return a valid App record update result."
                    : error instanceof Error
                      ? error.message
                      : String(error);
            throw new CommandFailure(
                'failed',
                `${lead} The record may have changed: run it again with the same request id to find out.`,
                given === undefined
                    ? rerunWith(context, '--request-id', requestId)
                    : rerunWith(context)
            );
        }
        context.output.result(
            { ref, version, requestId },
            `Updated ${ref}. New version: ${version}\nRequest id: ${requestId} (the same id never edits twice)`
        );
        return 0;
    },
};

export const appRecordCommands: readonly Command[] = [update];

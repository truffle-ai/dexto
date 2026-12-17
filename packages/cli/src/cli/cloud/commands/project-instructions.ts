// `projects instructions set`: a Project's instructions are the AGENTS.md in its Project folder,
// which its chats and coordinator read before they work. Setting them saves a new version of it.

import { createHash, randomUUID } from 'node:crypto';

import { z } from 'zod';

import { CommandFailure } from '../../failure.js';
import { requireConsent } from '../../interaction.js';
import {
    argument,
    flag,
    readTextFile,
    stringOption,
    UsageError,
    YES_OPTION,
    type Command,
} from '../command.js';
import { requireLoginScopes } from './deploys.js';
import { queryWorkspaceTool } from './workspace.js';

/** The file Cloud reads a Project's instructions from, directly in its Project folder. */
const AGENTS_FILE = 'AGENTS.md';

const ProjectReadSchema = z
    .object({
        project: z.object({ id: z.string(), name: z.string() }).passthrough(),
        files: z
            .union([
                z.object({ folderId: z.string() }),
                z.object({ folderId: z.null(), unavailable: z.string() }),
            ])
            .nullable(),
    })
    .passthrough();

const ItemSchema = z
    .object({
        id: z.string(),
        kind: z.string(),
        name: z.string(),
        revision: z.number(),
        sha256: z.string().nullable().default(null),
        trashedAt: z.string().nullable().default(null),
        createdAt: z.string(),
    })
    .passthrough();
type DriveItem = z.output<typeof ItemSchema>;

const PageSchema = z.object({ items: z.array(ItemSchema), nextOffset: z.number().nullable() });
const WrittenSchema = z.object({ item: ItemSchema });

function parsed<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
    const result = schema.safeParse(value);
    if (!result.success)
        throw new CommandFailure('failed', `Dexto didn't return a valid ${what}.`, null);
    return result.data;
}

/**
 * The folder's AGENTS.md that Projects read: the oldest one not in the trash, when someone made a
 * second one.
 */
async function findAgentsFile(
    context: Parameters<Command['run']>[0],
    folderId: string
): Promise<DriveItem | null> {
    const files: DriveItem[] = [];
    for (let offset: number | null = 0; offset !== null; ) {
        const page: z.output<typeof PageSchema> = parsed(
            PageSchema,
            await queryWorkspaceTool(context, 'dexto_drive', {
                action: 'list',
                parentId: folderId,
                offset,
            }),
            'Project folder listing'
        );
        files.push(
            ...page.items.filter(
                (item) =>
                    item.kind === 'file' && item.name === AGENTS_FILE && item.trashedAt === null
            )
        );
        offset = page.nextOffset;
    }
    const [oldest] = files.sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
    );
    return oldest ?? null;
}

const set: Command = {
    path: ['projects', 'instructions', 'set'],
    arguments: '<project>',
    summary:
        "Replace a Project's instructions, the AGENTS.md in its Project folder, with a file's text. The earlier text stays as a version.",
    examples: [
        'dexto projects instructions set "$PROJECT" --file AGENTS.md --yes --json',
        'cat AGENTS.md | dexto projects instructions set "$PROJECT" --file - --dry-run --json',
    ],
    options: {
        file: {
            type: 'string',
            valueName: 'PATH',
            description: 'The instructions as Markdown, or - for stdin. Required.',
        },
        'dry-run': {
            type: 'boolean',
            description: 'Show the write without changing the instructions.',
        },
        ...YES_OPTION,
    },
    async run(context, input) {
        const project = argument(input, 0, 'project');
        const path = stringOption(input, 'file');
        if (path === undefined) throw new UsageError('--file is required: a path, or - for stdin.');
        const text = await readTextFile(context, path);
        if (text.trim() === '') throw new UsageError(`${path} is empty; instructions need text.`);
        await requireLoginScopes(context, ['projects:read', 'drive:read', 'drive:write']);

        const read = parsed(
            ProjectReadSchema,
            await queryWorkspaceTool(context, 'dexto_project_get', { project }),
            'Project'
        );
        const named = { id: read.project.id, name: read.project.name };
        if (read.files === null)
            throw new CommandFailure(
                'failed',
                `${named.name} has no Project folder you can write to; only its owner sets its instructions.`,
                null
            );
        if (read.files.folderId === null)
            throw new CommandFailure('failed', read.files.unavailable, null);
        const folderId = read.files.folderId;

        const existing = await findAgentsFile(context, folderId);
        const sha256 = createHash('sha256').update(text).digest('hex');
        if (existing?.sha256 === sha256) {
            context.output.result(
                { status: 'unchanged', project: named, file: existing },
                `${named.name}'s instructions already have that text; nothing changed.`
            );
            return;
        }
        const write = {
            action: 'write',
            requestId: randomUUID(),
            name: AGENTS_FILE,
            parentId: folderId,
            ...(existing === null
                ? {}
                : { targetId: existing.id, expectedRevision: existing.revision }),
            mimeType: 'text/markdown',
            text,
        };
        if (flag(input, 'dry-run')) {
            context.output.result(
                { dryRun: true, tool: 'dexto_drive', arguments: write },
                `Would ${existing === null ? 'create' : 'replace'} ${AGENTS_FILE} in ${named.name}'s Project folder.`
            );
            return;
        }
        await requireConsent(
            context,
            flag(input, 'yes'),
            `Replace the instructions of the Project ${named.name}? Its chats follow them from their next turn.`
        );
        const { item } = parsed(
            WrittenSchema,
            await queryWorkspaceTool(context, 'dexto_drive', write),
            'saved instructions file'
        );
        const status = existing === null ? 'created' : 'updated';
        context.output.result(
            { status, project: named, file: item },
            `${status === 'created' ? 'Saved' : 'Replaced'} ${named.name}'s instructions (${AGENTS_FILE}, ${item.id}).`
        );
    },
};

export const projectInstructionCommands: readonly Command[] = [set];

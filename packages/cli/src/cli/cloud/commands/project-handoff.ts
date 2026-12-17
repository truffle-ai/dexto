// `projects handoff`: hands a brief and its materials to a Project's coordinator, over the Dexto MCP.

import { stat } from 'node:fs/promises';

import type { dextoSignIn } from '@dexto/agent-management';
import { z } from 'zod';

import { CommandFailure } from '../../failure.js';
import { requireConsent } from '../../interaction.js';
import {
    argument,
    DRY_RUN_OPTION,
    flag,
    listOption,
    readTextFile,
    requiredOption,
    showDryRun,
    UsageError,
    YES_OPTION,
    type Command,
    type CommandContext,
    type CommandInput,
} from '../command.js';
import { requireLoginScopes } from './deploys.js';
import { putFolderFile } from './drive.js';
import { queryWorkspaceTool } from './workspace.js';

const TOOL = 'dexto_project_handoff';
/** The most materials one handoff takes (the tool's `materials.maxItems`). */
const MAX_MATERIALS = 11;
/** A `--file` value naming a file already in Drive rather than a local one. */
const DRIVE_FILE = /^drive:(.+)$/u;

type Material =
    | { readonly kind: 'file' | 'output' | 'chat'; readonly id: string }
    | { readonly kind: 'link'; readonly url: string };

/** A file material still to upload, or one ready to send. */
type Given = { readonly kind: 'local'; readonly path: string } | Material;

const HandoffResultSchema = z
    .object({
        handoff: z
            .object({
                id: z.string(),
                materials: z.array(
                    z
                        .object({
                            kind: z.string(),
                            name: z.string().optional(),
                            notCopied: z.string().optional(),
                        })
                        .passthrough()
                ),
            })
            .passthrough(),
        project: z.object({ id: z.string(), name: z.string() }).passthrough(),
    })
    .passthrough();

/** The brief as given, or a file's text for `@path` (`@-` reads stdin). */
async function readBrief(context: CommandContext, input: CommandInput): Promise<string> {
    const given = requiredOption(input, 'brief');
    const brief = given.startsWith('@') ? await readTextFile(context, given.slice(1)) : given;
    if (brief.trim().length === 0) throw new UsageError('The brief is empty.');
    return brief;
}

/** The materials in flag order, local files checked to exist before anything is sent. */
async function givenMaterials(input: CommandInput): Promise<Given[]> {
    const files: Given[] = [];
    for (const value of listOption(input, 'file')) {
        const drive = DRIVE_FILE.exec(value)?.[1];
        if (drive !== undefined) {
            files.push({ kind: 'file', id: drive });
            continue;
        }
        const info = await stat(value).catch(() => null);
        if (info === null || !info.isFile())
            throw new UsageError(`Can't read ${value}: give a file's path, or drive:<id>.`);
        files.push({ kind: 'local', path: value });
    }
    const materials: Given[] = [
        ...files,
        ...listOption(input, 'output').map((id) => ({ kind: 'output' as const, id })),
        ...listOption(input, 'chat').map((id) => ({ kind: 'chat' as const, id })),
        ...listOption(input, 'link').map((url) => ({ kind: 'link' as const, url })),
    ];
    if (materials.length > MAX_MATERIALS)
        throw new UsageError(
            `A handoff takes up to ${MAX_MATERIALS} materials; ${materials.length} were given.`
        );
    return materials;
}

/** Uploads a local file to the top of Drive, versioning a same-named file, and returns its id. */
async function uploaded(context: CommandContext, localPath: string): Promise<Material> {
    const item = await putFolderFile(context, localPath, null);
    if (typeof item.id !== 'string')
        throw new CommandFailure('failed', `Drive didn't return ${localPath}'s file.`, null);
    context.output.note(`Uploaded ${localPath} to your Drive as drive:${item.id}.`);
    return { kind: 'file', id: item.id };
}

const handoff: Command = {
    path: ['projects', 'handoff'],
    arguments: '<project>',
    summary:
        "Hand work to a Project's coordinator: a brief, with files and chat outputs copied into the Project folder and chats and links linked.",
    examples: [
        'dexto projects handoff "$PROJECT_ID" --brief @brief.md --file ./notes.pdf --chat "$CHAT_ID" --yes',
        'dexto projects handoff "$PROJECT_ID" --brief "Ship the pricing page" --link https://example.com/spec --dry-run',
    ],
    options: {
        brief: {
            type: 'string',
            valueName: 'TEXT|@FILE',
            description:
                'Markdown the coordinator acts on; @path reads a file, @- reads stdin. Required.',
        },
        file: {
            type: 'string',
            multiple: true,
            valueName: 'PATH',
            description:
                'A local file, uploaded to the top of your Drive first, or drive:<id> for one already there. Repeatable.',
        },
        output: {
            type: 'string',
            multiple: true,
            valueName: 'ID',
            description: 'A chat output, from dexto chat outputs list. Repeatable.',
        },
        chat: {
            type: 'string',
            multiple: true,
            valueName: 'ID',
            description: 'One of your chats, linked rather than copied. Repeatable.',
        },
        link: {
            type: 'string',
            multiple: true,
            valueName: 'URL',
            description: 'A web page, document or repository. Repeatable.',
        },
        ...DRY_RUN_OPTION,
        ...YES_OPTION,
    },
    async run(context, input) {
        const project = argument(input, 0, 'project');
        const brief = await readBrief(context, input);
        const given = await givenMaterials(input);
        if (flag(input, 'dry-run')) {
            showDryRun(context, TOOL, { project, brief, materials: given });
            return;
        }
        // The tool's own scopes: Drive to write the brief and read files, sessions to read chats.
        const scopes: dextoSignIn.CliLoginScope[] = ['projects:write', 'drive:write'];
        if (listOption(input, 'file').length > 0) scopes.push('drive:read');
        if (listOption(input, 'output').length + listOption(input, 'chat').length > 0)
            scopes.push('sessions:read');
        await requireLoginScopes(context, scopes);
        await requireConsent(
            context,
            flag(input, 'yes'),
            `Hand this brief and ${given.length} material${given.length === 1 ? '' : 's'} to the Project ${project}, whose coordinator acts on it?`
        );
        const materials: Material[] = [];
        for (const material of given)
            materials.push(
                material.kind === 'local' ? await uploaded(context, material.path) : material
            );
        const raw = await queryWorkspaceTool(context, TOOL, { project, brief, materials });
        const result = HandoffResultSchema.safeParse(raw);
        if (!result.success)
            throw new CommandFailure('failed', "Dexto didn't return a valid handoff.", null);
        const { handoff: delivered, project: target } = result.data;
        const notCopied = delivered.materials
            .filter((material) => material.notCopied !== undefined)
            .map(
                (material) => `Not copied: ${material.name ?? material.kind}: ${material.notCopied}`
            );
        context.output.result(
            result.data,
            [`Handed to ${target.name} (${target.id}).`, ...notCopied].join('\n')
        );
    },
};

export const projectHandoffCommands: readonly Command[] = [handoff];

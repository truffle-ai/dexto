// Local files sent with a cloud chat message: each is uploaded through dexto_upload_prepare
// (purpose chat) before the message, so a failed upload leaves nothing started or sent.

import { openAsBlob } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { CommandFailure } from '../../failure.js';
import { listOption, UsageError, type CommandContext, type CommandInput } from '../command.js';
import { sendBytes } from '../transfer.js';
import { contentTypeFor, hashFile } from './files.js';
import { queryWorkspaceTool } from './workspace.js';

export const ATTACH_OPTION = {
    attach: {
        description: 'Attach a local file to the message. Repeat for several files.',
        multiple: true,
        type: 'string',
        valueName: 'PATH',
    },
} as const;

const PreparedSchema = z.object({
    headers: z.record(z.string(), z.string()),
    method: z.string(),
    path: z.string(),
    url: z.string(),
});

/** The --attach files, checked before anything is sent: each must be a non-empty file. */
export async function attachedFiles(input: CommandInput): Promise<string[]> {
    const files = listOption(input, 'attach');
    for (const file of files) {
        const info = await stat(file).catch(() => null);
        if (info === null) throw new CommandFailure('not_found', `No file at ${file}.`, null);
        if (!info.isFile()) throw new UsageError(`--attach takes a file: ${file} is not one.`);
        if (info.size === 0) throw new UsageError(`--attach file ${file} is empty.`);
    }
    return files;
}

/**
 * Uploads each file for the chat and returns the upload paths for `uploads`, in order. The signed
 * target stays inside this function: it is never printed or returned.
 */
export async function uploadChatAttachments(
    context: CommandContext,
    files: readonly string[]
): Promise<string[]> {
    const paths: string[] = [];
    for (const file of files) {
        const name = path.basename(file);
        const body = await openAsBlob(file);
        const prepared = PreparedSchema.safeParse(
            await queryWorkspaceTool(context, 'dexto_upload_prepare', {
                filename: name,
                mimeType: contentTypeFor(file),
                purpose: 'chat',
                sha256: await hashFile(file),
                sizeBytes: body.size,
            })
        );
        if (!prepared.success)
            throw new CommandFailure('failed', `Dexto didn't say where to upload ${name}.`, null);
        const { headers, method, url } = prepared.data;
        try {
            await sendBytes(context, { headers, method, url }, body);
        } catch (error) {
            if (!(error instanceof CommandFailure)) throw error;
            throw new CommandFailure(
                error.kind,
                `Could not upload ${name}: ${error.message}`,
                error.fix
            );
        }
        paths.push(prepared.data.path);
    }
    return paths;
}

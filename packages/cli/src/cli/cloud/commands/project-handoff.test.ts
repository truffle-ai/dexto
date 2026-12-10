import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dextoAccounts } from '@dexto/agent-management';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveConnection } from '../connection.js';
import { cloudCommands, CLOUD_GROUPS } from '../host.js';
import { runCloud, type CloudHost } from '../run.js';
import type { CloudRuntime } from '../runtime.js';

const MCP = 'https://app.dexto.ai/mcp';
const UPLOAD = 'https://uploads.dexto.ai/put/1';
const PROJECT_ID = '3f0c9a52-1b7e-4c1a-9d55-0a4f7e2b8c11';
const CHAT_ID = '9b1d7c40-2f3e-4a8b-8c6d-1e2f3a4b5c6d';
const OUTPUT_ID = '7a2c4e60-1b3d-4f5a-9b7c-8d9e0f1a2b3c';
const DRIVE_ID = '5e6f7a80-9b0c-4d1e-8f2a-3b4c5d6e7f80';
const UPLOADED_ID = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const ALL_SCOPES = ['projects:write', 'drive:read', 'drive:write', 'sessions:read'];

/** A reply the stubbed MCP sends as a JSON-RPC error instead of a result. */
class RpcError {
    constructor(readonly error: { code: number; message: string; data?: unknown }) {}
}

const unusedSignIn = async (): Promise<never> => {
    throw new Error('No sign-ins in tests');
};

const handedOver = {
    handoff: {
        briefFileId: 'brief-1',
        filesFolderId: 'folder-1',
        id: 'handoff-1',
        materials: [
            { kind: 'file', name: 'notes.md', driveItemId: 'copy-1' },
            { kind: 'output', name: 'report.html', notCopied: 'The output was deleted.' },
            { kind: 'chat', id: CHAT_ID },
            { kind: 'link', url: 'https://example.com/spec' },
        ],
        origin: { kind: 'cli' },
    },
    project: { id: PROJECT_ID, name: 'Roadmap' },
};

/** `handedOver` as the CLI prints it, with snake_case keys. */
const printedHandoff = {
    handoff: {
        brief_file_id: 'brief-1',
        files_folder_id: 'folder-1',
        id: 'handoff-1',
        materials: [
            { kind: 'file', name: 'notes.md', drive_item_id: 'copy-1' },
            { kind: 'output', name: 'report.html', not_copied: 'The output was deleted.' },
            { kind: 'chat', id: CHAT_ID },
            { kind: 'link', url: 'https://example.com/spec' },
        ],
        origin: { kind: 'cli' },
    },
    project: { id: PROJECT_ID, name: 'Roadmap' },
};

describe('projects handoff', () => {
    let dir: string;
    let notes: string;
    let stdout: string;
    let stderr: string;
    let calls: { name: string; arguments: unknown }[];
    let replies: unknown[];
    let uploads: string[];
    let host: CloudHost;

    async function signIn(scopes: string[]) {
        await dextoAccounts.writeLogin(dir, 'default', {
            kind: 'oauth',
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            clientId: 'dexto-cli',
            appUrl: 'https://app.dexto.ai',
            apiBaseUrl: 'https://api.dexto.ai',
            resource: MCP,
            tokenEndpoint: 'https://app.dexto.ai/api/oauth/token',
            scopes,
            savedAt: '2026-11-01T00:00:00.000Z',
            signedInAs: null,
            cloudProject: null,
        });
    }

    async function cli(...args: string[]): Promise<number> {
        return await runCloud(host, ['projects', 'handoff', ...args, '--json']);
    }

    const output = () => JSON.parse(stdout);

    beforeEach(async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), 'dexto-handoff-'));
        dir = path.join(root, 'accounts');
        notes = path.join(root, 'notes.md');
        await writeFile(notes, '# Notes\n');
        stdout = '';
        stderr = '';
        calls = [];
        replies = [];
        uploads = [];
        await signIn(ALL_SCOPES);
        const runtime: CloudRuntime = {
            color: false,
            environment: {},
            homeDirectory: os.tmpdir(),
            fetch: async (input, init) => {
                const request = new globalThis.Request(input, init);
                if (request.url === UPLOAD) {
                    uploads.push(await request.text());
                    return Response.json({
                        item: { id: UPLOADED_ID, kind: 'file', name: 'notes.md' },
                    });
                }
                if (request.url !== MCP)
                    return Response.json({ resource: MCP, dexto_app_scopes: {} });
                const message = await request.json();
                calls.push(message.params);
                const value = replies.shift();
                if (value === undefined) throw new Error('Unexpected MCP call');
                if (value instanceof RpcError)
                    return Response.json({ jsonrpc: '2.0', id: message.id, error: value.error });
                return Response.json({
                    jsonrpc: '2.0',
                    id: message.id,
                    result: { content: [], structuredContent: value },
                });
            },
            prompt: null,
            readStdin: async () => 'Brief from stdin',
            runProcess: async () => ({ exitCode: 0, output: '' }),
            signal: new AbortController().signal,
            sleep: async () => undefined,
            stdoutIsTerminal: false,
            writeBytes: async () => undefined,
            writeError: (text) => {
                stderr += text;
            },
            writeOutput: (text) => {
                stdout += text;
            },
        };
        host = {
            commands: cloudCommands(dir, unusedSignIn),
            signIn: unusedSignIn,
            groups: CLOUD_GROUPS,
            runtime,
            resolveConnection: (overrides) =>
                resolveConnection({
                    dir,
                    environment: runtime.environment,
                    overrides,
                    refresh: async (login: dextoAccounts.OAuthLogin) => login,
                }),
            signInForScopes: async () => false,
        };
    });

    afterEach(async () => {
        await rm(path.dirname(dir), { recursive: true, force: true });
    });

    it('uploads local files first, then hands the brief and every material to the tool', async () => {
        replies = [
            { items: [], nextOffset: null },
            { upload: { method: 'PUT', url: UPLOAD } },
            handedOver,
        ];
        const code = await cli(
            PROJECT_ID,
            '--brief',
            'Ship the pricing page',
            '--file',
            notes,
            '--file',
            `drive:${DRIVE_ID}`,
            '--output',
            OUTPUT_ID,
            '--chat',
            CHAT_ID,
            '--link',
            'https://example.com/spec',
            '--yes'
        );
        expect(code, stderr).toBe(0);
        expect(calls.map((call) => call.name)).toEqual([
            'dexto_drive',
            'dexto_drive',
            'dexto_project_handoff',
        ]);
        expect(calls[0]?.arguments).toEqual({ action: 'list', offset: 0, parentId: null });
        expect(calls[1]?.arguments).toMatchObject({
            action: 'upload',
            name: 'notes.md',
            parentId: null,
            size: 8,
        });
        expect(uploads).toEqual(['# Notes\n']);
        expect(calls[2]?.arguments).toEqual({
            project: PROJECT_ID,
            brief: 'Ship the pricing page',
            materials: [
                { kind: 'file', id: UPLOADED_ID },
                { kind: 'file', id: DRIVE_ID },
                { kind: 'output', id: OUTPUT_ID },
                { kind: 'chat', id: CHAT_ID },
                { kind: 'link', url: 'https://example.com/spec' },
            ],
        });
        expect(output()).toEqual(printedHandoff);
    });

    it('reads the brief from a file or stdin and says which materials were not copied', async () => {
        await writeFile(notes, 'Brief from a file');
        replies = [handedOver];
        expect(await cli(PROJECT_ID, '--brief', `@${notes}`, '--yes'), stderr).toBe(0);
        expect(calls[0]?.arguments).toEqual({
            project: PROJECT_ID,
            brief: 'Brief from a file',
            materials: [],
        });
        replies = [handedOver];
        stdout = '';
        // At a terminal the result is text, naming the materials that weren't copied.
        host = { ...host, runtime: { ...host.runtime, stdoutIsTerminal: true } };
        expect(
            await runCloud(host, ['projects', 'handoff', PROJECT_ID, '--brief', '@-', '--yes'])
        ).toBe(0);
        expect(calls[1]?.arguments).toMatchObject({ brief: 'Brief from stdin' });
        expect(stdout).toContain('Handed to Roadmap');
        expect(stdout).toContain('Not copied: report.html: The output was deleted.');
    });

    it('shows the call on a dry run without uploading or handing anything over', async () => {
        expect(
            await cli(PROJECT_ID, '--brief', 'Plan it', '--file', notes, '--dry-run'),
            stderr
        ).toBe(0);
        expect(output()).toEqual({
            dry_run: true,
            tool: 'dexto_project_handoff',
            arguments: {
                project: PROJECT_ID,
                brief: 'Plan it',
                materials: [{ kind: 'local', path: notes }],
            },
        });
        expect(calls).toEqual([]);
        expect(uploads).toEqual([]);
    });

    it('needs --yes when no one can be asked, and refuses bad input before calling Dexto', async () => {
        expect(await cli(PROJECT_ID, '--brief', 'Plan it')).toBe(4);
        expect(stderr + stdout).toContain('--yes');
        expect(await cli(PROJECT_ID, '--yes')).toBe(2);
        expect(await cli(PROJECT_ID, '--brief', '  ', '--yes')).toBe(2);
        expect(await cli(PROJECT_ID, '--brief', 'x', '--file', '/no/such/file', '--yes')).toBe(2);
        const links = Array.from({ length: 12 }, (_, index) => [
            '--link',
            `https://example.com/${index}`,
        ]).flat();
        expect(await cli(PROJECT_ID, '--brief', 'x', ...links, '--yes')).toBe(2);
        expect(stderr + stdout).toContain('up to 11 materials');
        expect(calls).toEqual([]);
    });

    it('asks for the permissions its materials need before calling Dexto', async () => {
        await signIn(['projects:write', 'drive:write']);
        expect(await cli(PROJECT_ID, '--brief', 'x', '--chat', CHAT_ID, '--yes')).toBe(3);
        expect(stderr).toContain('sessions:read');
        await signIn(['drive:write']);
        expect(await cli(PROJECT_ID, '--brief', 'x', '--yes')).toBe(3);
        expect(stderr).toContain('projects:write');
        expect(calls).toEqual([]);
    });

    it("passes the tool's refusal through", async () => {
        replies = [
            new RpcError({
                code: -32602,
                message: 'No Project with that id.',
                data: { kind: 'not_found' },
            }),
        ];
        expect(await cli(PROJECT_ID, '--brief', 'x', '--yes')).not.toBe(0);
        expect(stderr + stdout).toContain('No Project with that id.');
        expect(calls).toHaveLength(1);
    });
});

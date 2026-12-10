import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandFailure } from '../../failure.js';
import { MissingScopeFailure, UsageError, type CommandContext } from '../command.js';
import { skillCommands } from './skills.js';

const query = vi.hoisted(() => vi.fn());
vi.mock('./workspace.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./workspace.js')>()),
    queryWorkspaceTool: query,
}));

const verify = skillCommands.find((command) => command.path.join(' ') === 'skills verify');
const deliverable = {
    contract: { delivers: 'a Site and an agent', release: '3', skill: 'build-and-ship' },
    left: [],
    options: [
        { id: 'web', status: 'passed', produced: { url: 'https://notes.dexto.dev' } },
        { id: 'agents', status: 'passed', produced: { mcp: 'https://notes.dexto.dev/mcp' } },
    ],
    request: { options: ['web', 'agents'], summary: 'A notes app.' },
};
const verification = {
    checkedAt: '2026-12-07T10:00:00.000Z',
    options: [
        {
            against: 'https://notes.dexto.dev',
            checked: ['The page loads', 'The title says Notes'],
            id: 'web',
            status: 'passed',
        },
        {
            against: 'https://notes.dexto.dev/mcp',
            checked: [],
            id: 'agents',
            reason: 'The MCP endpoint answered 404.',
            status: 'failed',
        },
    ],
    release: '3',
    skill: 'build-and-ship',
};

let directory = '';

function contextWith(options: { scopes?: readonly string[]; json?: boolean; stdin?: string } = {}) {
    const output = { json: options.json ?? true, result: vi.fn() };
    const context = {
        connection: async () => ({
            kind: 'oauth',
            login: { scopes: options.scopes ?? ['cloud:write'] },
        }),
        output,
        invocation: ['dexto', 'skills', 'verify', '--deliverable', '-'],
        overrides: { profile: null },
        runtime: {
            environment: {},
            prompt: null,
            readStdin: async () => options.stdin ?? JSON.stringify(deliverable),
        },
    } as unknown as CommandContext;
    return { context, output };
}

beforeEach(async () => {
    query.mockReset();
    directory = await mkdtemp(path.join(os.tmpdir(), 'dexto-skills-verify-'));
});
afterEach(async () => {
    await rm(directory, { force: true, recursive: true });
});

describe('dexto skills verify', () => {
    it('sends the deliverable file, the named options and confirm, and prints the result as JSON', async () => {
        const file = path.join(directory, 'deliverable.json');
        await writeFile(file, JSON.stringify(deliverable));
        const { context, output } = contextWith();
        const passed = { ...verification, options: [verification.options[0]] };
        query.mockResolvedValueOnce(passed);

        const code = await verify?.run(context, {
            positionals: [],
            values: { deliverable: file, option: ['web'], yes: true },
        });

        expect(query).toHaveBeenCalledWith(context, 'dexto_contract_verify', {
            confirm: true,
            deliverable,
            options: ['web'],
        });
        expect(output.result).toHaveBeenCalledWith(passed, expect.any(String));
        expect(code).toBe(0);
    });

    it("leaves options to the deliverable's request, prints each option's result and exits 1 on a failure", async () => {
        const { context, output } = contextWith({ json: false });
        query.mockResolvedValueOnce(verification);

        const code = await verify?.run(context, {
            positionals: [],
            values: { deliverable: '-', yes: true },
        });

        expect(query).toHaveBeenCalledWith(context, 'dexto_contract_verify', {
            confirm: true,
            deliverable,
        });
        expect(output.result.mock.calls[0]?.[1]).toBe(
            [
                'Checked with build-and-ship 3:',
                'web: passed',
                '  against https://notes.dexto.dev',
                '  The page loads',
                '  The title says Notes',
                'agents: failed (The MCP endpoint answered 404.)',
                '  against https://notes.dexto.dev/mcp',
            ].join('\n')
        );
        expect(code).toBe(1);
    });

    it('refuses without --yes when no one can be asked, before calling the tool', async () => {
        const { context } = contextWith();
        const run = verify?.run(context, { positionals: [], values: { deliverable: '-' } });
        await expect(run).rejects.toBeInstanceOf(CommandFailure);
        await expect(run).rejects.toMatchObject({ kind: 'needs_confirmation' });
        expect(query).not.toHaveBeenCalled();
    });

    it('needs cloud:write', async () => {
        const { context } = contextWith({ scopes: ['skills:read'] });
        await expect(
            verify?.run(context, { positionals: [], values: { deliverable: '-', yes: true } })
        ).rejects.toBeInstanceOf(MissingScopeFailure);
        expect(query).not.toHaveBeenCalled();
    });

    it('fails with the tool’s own refusal', async () => {
        const { context } = contextWith();
        const refusal = new CommandFailure(
            'not_found',
            'You have no release of build-and-ship.',
            null
        );
        query.mockRejectedValueOnce(refusal);
        await expect(
            verify?.run(context, { positionals: [], values: { deliverable: '-', yes: true } })
        ).rejects.toBe(refusal);
    });

    it('refuses a deliverable that is not one JSON object', async () => {
        for (const stdin of ['not json', '[]']) {
            const { context } = contextWith({ stdin });
            await expect(
                verify?.run(context, { positionals: [], values: { deliverable: '-', yes: true } })
            ).rejects.toBeInstanceOf(UsageError);
        }
        const { context } = contextWith();
        await expect(
            verify?.run(context, { positionals: [], values: { yes: true } })
        ).rejects.toThrow('--deliverable is required.');
        expect(query).not.toHaveBeenCalled();
    });
});

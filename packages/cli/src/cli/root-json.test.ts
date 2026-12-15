import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

it.each([[['--json']], [['-p', 'x', '--json']]])(
    'refuses the interactive chat with --json as a JSON usage error: %j',
    async (args) => {
        const entry = fileURLToPath(new URL('../index.ts', import.meta.url));
        const tsx = createRequire(import.meta.url).resolve('tsx');
        const home = await mkdtemp(path.join(tmpdir(), 'dexto-root-json-'));
        try {
            const result = await promisify(execFile)(
                process.execPath,
                ['--import', tsx, entry, ...args],
                { env: { ...process.env, HOME: home, USERPROFILE: home } }
            ).catch((error: { code: number; stdout: string; stderr: string }) => error);
            expect('code' in result ? result.code : 0).toBe(2);
            expect(result.stdout).toBe('');
            expect(JSON.parse(result.stderr)).toEqual({
                error: {
                    code: 'usage',
                    message: 'The interactive chat has no JSON output.',
                    fix: 'dexto run "<prompt>" --json',
                },
            });
        } finally {
            await rm(home, { recursive: true, force: true });
        }
    },
    60_000
);

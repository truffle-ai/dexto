import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { deploymentKind } from './deploys.js';

it('selects the deployer from one root manifest', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'dexto-deploy-'));
    try {
        const manifest = join(folder, 'dexto.json');
        await writeFile(manifest, JSON.stringify({ slug: 'example', agent: {} }));
        await expect(deploymentKind(folder)).resolves.toBe('agent');
        await writeFile(
            manifest,
            JSON.stringify({ slug: 'example', function: {}, assets: 'dist' })
        );
        await expect(deploymentKind(folder)).resolves.toBe('site');
        await writeFile(manifest, JSON.stringify({ slug: 'example', function: {} }));
        await expect(deploymentKind(folder)).resolves.toBe('function');
        await writeFile(manifest, JSON.stringify({ slug: 'example', agent: {}, assets: 'dist' }));
        await expect(deploymentKind(folder)).rejects.toThrow('agent block');
        await writeFile(manifest, JSON.stringify({ slug: 'example', assets: 'dist' }));
        await writeFile(join(folder, 'plugin.json'), '{}');
        await expect(deploymentKind(folder)).rejects.toThrow('dexto apps deploy');
    } finally {
        await rm(folder, { recursive: true, force: true });
    }
});

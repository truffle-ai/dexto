#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';

// Keep in sync with engines.node. Undici requires 20.18.1 and zlib.crc32 is
// absent from Node 21 and the first two Node 22 releases. Check before importing
// any application code so unsupported runtimes see the upgrade instructions.
const [major = 0, minor = 0, patch = 0] = process.versions.node.split('.').map(Number);
const supported =
    (major === 20 && (minor > 18 || (minor === 18 && patch >= 1))) ||
    (major === 22 && minor >= 2) ||
    major > 22;
if (!supported) {
    process.stderr.write(
        `Dexto requires Node.js 20.18.1+ (20.x) or 22.2.0+. You are running ${process.version}.\n` +
            'Upgrade to a current Node.js LTS release, then reinstall Dexto: npm install -g dexto\n'
    );
    process.exit(1);
}

/**
 * Standalone binaries are distributed with a sibling `dist/` directory.
 * When present, set package root so shared path resolvers can find bundled assets.
 */
if (!process.env.DEXTO_PACKAGE_ROOT) {
    const executableDir = dirname(process.execPath);
    if (existsSync(join(executableDir, 'dist'))) {
        process.env.DEXTO_PACKAGE_ROOT = executableDir;
    }
}

// Ensure layered env vars are loaded before the main CLI module executes.
const { applyLayeredEnvironmentLoading } = await import('./utils/env.js');
await applyLayeredEnvironmentLoading();

await import('./index-main.js');

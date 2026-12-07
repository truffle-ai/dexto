import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dextoAccounts } from '@dexto/agent-management';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveConnection } from '../connection.js';
import { cloudCommands, CLOUD_GROUPS } from '../host.js';
import { runCloud, type CloudHost } from '../run.js';
import type { CloudRuntime } from '../runtime.js';

const unusedSignIn = async (): Promise<never> => {
    throw new Error('unexpected sign-in');
};
describe('cloud environments', () => {
    let dir: string;
    let output: string;
    let errors: string;
    let requests: globalThis.Request[];
    let host: CloudHost;
    let environment: Record<string, string>;
    beforeEach(async () => {
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-env-')), 'accounts');
        await dextoAccounts.writeLogin(dir, 'default', {
            kind: 'oauth',
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
            clientId: 'dexto-cli',
            appUrl: 'https://app.dexto.ai',
            apiBaseUrl: 'https://api.dexto.ai',
            resource: 'https://app.dexto.ai/mcp',
            tokenEndpoint: 'https://app.dexto.ai/api/oauth/token',
            scopes: ['cloud:read', 'cloud:write'],
            savedAt: '2026-11-01T00:00:00.000Z',
            signedInAs: null,
            cloudProject: null,
        });
        output = '';
        errors = '';
        requests = [];
        environment = {};
        const runtime: CloudRuntime = {
            color: false,
            environment,
            homeDirectory: os.tmpdir(),
            fetch: async (input, init) => {
                const request = new globalThis.Request(input, init);
                requests.push(request);
                if (request.method === 'POST')
                    return Response.json(
                        { id: 'env-1', name: 'dev', latest_build: null },
                        { status: 201 }
                    );
                return Response.json({
                    object: 'list',
                    data: [],
                    has_more: false,
                    next_after: null,
                });
            },
            prompt: null,
            readStdin: async () => '',
            runProcess: async () => ({ exitCode: 0, output: '' }),
            signal: new AbortController().signal,
            sleep: async () => undefined,
            stdoutIsTerminal: false,
            writeBytes: async () => undefined,
            writeError: (text) => {
                errors += text;
            },
            writeOutput: (text) => {
                output += text;
            },
        };
        host = {
            commands: cloudCommands(dir, unusedSignIn),
            groups: CLOUD_GROUPS,
            signIn: unusedSignIn,
            runtime,
            resolveConnection: (overrides) =>
                resolveConnection({ dir, environment, overrides, refresh: async (login) => login }),
            signInForScopes: async () => false,
        };
    });
    afterEach(async () => {
        await rm(path.dirname(dir), { recursive: true, force: true });
    });
    it('explains that create takes an Environment spec', async () => {
        expect(await runCloud(host, ['cloud', 'environments', 'create', '--help', '--json'])).toBe(
            0
        );
        expect(output).toContain('The Environment spec as JSON');
        expect(output).toContain('owner/name');
        expect(requests).toHaveLength(0);
    });
    it('lists using the person’s OAuth credential and returns JSON', async () => {
        expect(await runCloud(host, ['cloud', 'environments', 'list', '--json'])).toBe(0);
        expect(requests).toHaveLength(1);
        expect(requests[0]?.url).toBe('https://api.dexto.ai/v1/environments');
        expect(requests[0]?.headers.get('authorization')).toBe('Bearer access-1');
        expect(JSON.parse(output)).toEqual({
            object: 'list',
            data: [],
            has_more: false,
            next_after: null,
        });
    });
    it('shows a dry run without sending it', async () => {
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'create',
                'dev',
                '--data',
                '{"repos":[]}',
                '--dry-run',
                '--json',
            ])
        ).toBe(0);
        expect(requests).toHaveLength(0);
        expect(JSON.parse(output)).toEqual({
            dry_run: true,
            request: {
                method: 'POST',
                path: '/v1/environments',
                body: { name: 'dev', spec: { repos: [] } },
            },
        });
    });
    it('sends a spec and visibility when creating', async () => {
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'create',
                'dev',
                '--data',
                '{"repos":[]}',
                '--visibility',
                'team',
                '--json',
            ])
        ).toBe(0);
        expect(requests[0]?.method).toBe('POST');
        expect(await requests[0]?.json()).toEqual({
            name: 'dev',
            spec: { repos: [] },
            visibility: 'team',
        });
    });
    it('addresses a specific build', async () => {
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'builds',
                'get',
                'env-1',
                'build-1',
                '--json',
            ])
        ).toBe(0);
        expect(requests[0]?.url).toBe('https://api.dexto.ai/v1/environments/env-1/builds/build-1');
    });
    it('shows encoded update and rebuild requests without sending them', async () => {
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'update',
                'env/1',
                '--name',
                'new',
                '--dry-run',
                '--json',
            ])
        ).toBe(0);
        expect(JSON.parse(output)).toEqual({
            dry_run: true,
            request: { method: 'PATCH', path: '/v1/environments/env%2F1', body: { name: 'new' } },
        });
        output = '';
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'rebuild',
                'env/1',
                '--dry-run',
                '--json',
            ])
        ).toBe(0);
        expect(JSON.parse(output)).toEqual({
            dry_run: true,
            request: { method: 'POST', path: '/v1/environments/env%2F1/rebuild', body: null },
        });
        expect(requests).toHaveLength(0);
    });
    it('refuses API keys before sending a request', async () => {
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'list',
                '--api-key',
                'dxt_key',
                '--json',
            ])
        ).not.toBe(0);
        expect(requests).toHaveLength(0);
        expect(JSON.parse(errors).error.code).toBe('needs_sign_in');
    });
});

describe('cloud environments update --setup-script', () => {
    const SPEC = {
        network: { mode: 'full' },
        repos: [{ repository: 'acme/web', ref: 'main' }],
        services: [],
        setup_script: 'pnpm install',
        tools: [],
        variables: ['APP_ENV=local'],
    };
    let dir: string;
    let output: string;
    let errors: string;
    let requests: { method: string; url: string; body: unknown }[];
    let stdin: string;
    let host: CloudHost;

    async function signIn(scopes: string[]) {
        await dextoAccounts.writeLogin(dir, 'default', {
            kind: 'oauth',
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
            clientId: 'dexto-cli',
            appUrl: 'https://app.dexto.ai',
            apiBaseUrl: 'https://api.dexto.ai',
            resource: 'https://app.dexto.ai/mcp',
            tokenEndpoint: 'https://app.dexto.ai/api/oauth/token',
            scopes,
            savedAt: '2026-11-01T00:00:00.000Z',
            signedInAs: null,
            cloudProject: null,
        });
    }

    async function scriptFile(text: string): Promise<string> {
        const file = path.join(path.dirname(dir), 'setup.sh');
        await writeFile(file, text);
        return file;
    }

    beforeEach(async () => {
        dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dexto-env-script-')), 'accounts');
        await signIn(['cloud:read', 'cloud:write']);
        output = '';
        errors = '';
        requests = [];
        stdin = '';
        const environment: Record<string, string> = {};
        const runtime: CloudRuntime = {
            color: false,
            environment,
            homeDirectory: os.tmpdir(),
            fetch: async (input, init) => {
                const request = new globalThis.Request(input, init);
                const body = request.method === 'PATCH' ? await request.json() : null;
                requests.push({ method: request.method, url: request.url, body });
                const spec = request.method === 'PATCH' && isRecord(body) ? body.spec : SPEC;
                return Response.json({ id: 'env-1', name: 'dev', spec, latest_build: null });
            },
            prompt: null,
            readStdin: async () => stdin,
            runProcess: async () => ({ exitCode: 0, output: '' }),
            signal: new AbortController().signal,
            sleep: async () => undefined,
            stdoutIsTerminal: false,
            writeBytes: async () => undefined,
            writeError: (text) => {
                errors += text;
            },
            writeOutput: (text) => {
                output += text;
            },
        };
        host = {
            commands: cloudCommands(dir, unusedSignIn),
            groups: CLOUD_GROUPS,
            signIn: unusedSignIn,
            runtime,
            resolveConnection: (overrides) =>
                resolveConnection({ dir, environment, overrides, refresh: async (login) => login }),
            signInForScopes: async () => false,
        };
    });
    afterEach(async () => {
        await rm(path.dirname(dir), { recursive: true, force: true });
    });

    it('replaces only the setup script, keeping the rest of the spec', async () => {
        const file = await scriptFile('pnpm install\npnpm build\n');
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'update',
                'env-1',
                '--setup-script',
                file,
                '--json',
            ]),
            errors
        ).toBe(0);
        expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
            'GET https://api.dexto.ai/v1/environments/env-1',
            'PATCH https://api.dexto.ai/v1/environments/env-1',
        ]);
        expect(requests[1]?.body).toEqual({
            spec: { ...SPEC, setup_script: 'pnpm install\npnpm build\n' },
        });
        expect(JSON.parse(output).spec.setup_script).toBe('pnpm install\npnpm build\n');
    });

    it('reads the script from stdin with -', async () => {
        stdin = 'make setup\n';
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'update',
                'env-1',
                '--setup-script',
                '-',
                '--json',
            ]),
            errors
        ).toBe(0);
        expect(requests[1]?.body).toEqual({ spec: { ...SPEC, setup_script: 'make setup\n' } });
    });

    it('sends nothing when the script is already the one saved, so no build is queued', async () => {
        const file = await scriptFile('pnpm install');
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'update',
                'env-1',
                '--setup-script',
                file,
                '--json',
            ]),
            errors
        ).toBe(0);
        expect(requests.map((request) => request.method)).toEqual(['GET']);
        expect(JSON.parse(output)).toMatchObject({ id: 'env-1', unchanged: true });
    });

    it('shows the whole-spec PATCH on a dry run without sending it', async () => {
        const file = await scriptFile('make setup\n');
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'update',
                'env-1',
                '--setup-script',
                file,
                '--name',
                'web',
                '--dry-run',
                '--json',
            ]),
            errors
        ).toBe(0);
        expect(requests.map((request) => request.method)).toEqual(['GET']);
        expect(JSON.parse(output)).toEqual({
            dry_run: true,
            request: {
                method: 'PATCH',
                path: '/v1/environments/env-1',
                body: { name: 'web', spec: { ...SPEC, setup_script: 'make setup\n' } },
            },
        });
    });

    it('refuses a setup script together with a whole spec', async () => {
        const file = await scriptFile('make setup\n');
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'update',
                'env-1',
                '--setup-script',
                file,
                '--data',
                '{"repos":[]}',
                '--json',
            ])
        ).not.toBe(0);
        expect(requests).toHaveLength(0);
        expect(JSON.parse(errors).error.message).toContain('--setup-script');
    });

    it('names a missing script file without sending anything', async () => {
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'update',
                'env-1',
                '--setup-script',
                path.join(path.dirname(dir), 'missing.sh'),
                '--json',
            ])
        ).not.toBe(0);
        expect(requests).toHaveLength(0);
        expect(JSON.parse(errors).error.message).toContain('missing.sh');
    });

    it('asks for cloud:write before reading or changing anything', async () => {
        await signIn(['cloud:read']);
        const file = await scriptFile('make setup\n');
        expect(
            await runCloud(host, [
                'cloud',
                'environments',
                'update',
                'env-1',
                '--setup-script',
                file,
                '--json',
            ])
        ).not.toBe(0);
        expect(requests).toHaveLength(0);
        expect(JSON.parse(errors).error.message).toContain('cloud:write');
    });
});

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

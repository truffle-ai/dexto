// Deploy a Cloud folder according to its manifest, or choose a deployer explicitly.

import { CommandFailure } from '../../failure.js';
import { requireConsent } from '../../interaction.js';

import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { dextoSignIn } from '@dexto/agent-management';
import { z } from 'zod';

import {
    argument,
    flag,
    isJsonObject,
    MissingScopeFailure,
    stringOption,
    UsageError,
    type Command,
    type CommandContext,
    type OptionSpec,
    YES_OPTION,
} from '../command.js';
import type { Column } from '../output.js';
import { callV1, v1Failure } from '../v1.js';

type Kind = 'function' | 'site';

const PACKER = path.join('.dexto', 'pack.mjs');
const PROVIDERS = ['cloudflare-workers', 'aws-lambda'] as const;

const PackageScriptsSchema = z.object({ scripts: z.object({ pack: z.string() }) });

const SiteSchema = z.object({
    id: z.string(),
    slug: z.string(),
    url: z.string(),
    visibility: z.string(),
});
const FunctionSchema = z.object({
    access: z.string(),
    id: z.string(),
    slug: z.string(),
    status: z.string(),
    url: z.string().nullable(),
});
const DeployedSiteSchema = z.object({
    deployment: z.object({ id: z.string() }),
    promoted: z.boolean(),
    site: z.object({ id: z.string(), slug: z.string() }),
    url: z.string(),
});
const DeployedFunctionSchema = z.object({
    deployment: z.object({ id: z.string(), preview_url: z.string() }),
    dexto: z.object({ configured: z.boolean(), scopes: z.array(z.string()) }).nullable(),
    function: z.object({ id: z.string(), slug: z.string() }),
    promoted: z.boolean(),
    url: z.string().nullable(),
});

const DRY_RUN = {
    'dry-run': {
        description:
            'Validate local files and built assets without running project pack scripts or publishing.',
        type: 'boolean',
    },
} as const satisfies Record<string, OptionSpec>;

const AGENT_DEPLOY_OPTIONS = {
    ...DRY_RUN,
    'agent-id': {
        description:
            'Bind an existing Agent to the manifest slug. Deploys normally use the Cloud project binding.',
        type: 'string',
        valueName: 'AGENT_ID',
    },
} as const satisfies Record<string, OptionSpec>;

const DEPLOY_OPTIONS = {
    ...DRY_RUN,
    'no-promote': {
        description: 'Deploy a preview to promote later, instead of making it live.',
        type: 'boolean',
    },
    provider: {
        description: `Where its Function runs: ${PROVIDERS.join(' or ')}. Omit for the default.`,
        type: 'string',
        valueName: 'PROVIDER',
    },
} as const satisfies Record<string, OptionSpec>;

const deploySite: Command = {
    arguments: '[dir]',
    options: DEPLOY_OPTIONS,
    examples: ['dexto cloud sites deploy ./site --no-promote --json'],
    path: ['cloud', 'sites', 'deploy'],
    summary:
        'Pack the Site in dir (default: here) and deploy it to the Cloud project; it goes live unless --no-promote.',
    async run(context, input) {
        if (!flag(input, 'dry-run'))
            await requireLoginScopes(context, ['sites:write', 'cloud:write']);
        // Options are checked before packing, which can build and rewrite project files.
        const query = deployQuery(input, {});
        const packed = await pack(context, input.positionals[0], 'site', flag(input, 'dry-run'));
        if (showedPackagePlan(context, input, 'site', packed)) return;
        const deployed = DeployedSiteSchema.parse(
            await callV1(context, 'POST', `/v1/sites/deployments?${query}`, packed)
        );
        context.output.result(
            deployed,
            deployed.promoted
                ? `Deployed ${deployed.site.slug} to ${deployed.url} (deployment ${deployed.deployment.id}).`
                : `Deployed a preview of ${deployed.site.slug} at ${deployed.url}. Make it live with: dexto cloud api POST /v1/sites/${deployed.site.id}/deployments/${deployed.deployment.id}/promote`
        );
    },
};

const deployFunction: Command = {
    arguments: '[dir]',
    options: {
        ...DEPLOY_OPTIONS,
        public: {
            description: 'Let anyone on the internet reach it. Functions are private by default.',
            type: 'boolean',
        },
    },
    examples: ['dexto cloud functions deploy ./function --no-promote --json'],
    path: ['cloud', 'functions', 'deploy'],
    summary:
        'Pack the Function in dir (default: here) with its packer and deploy it to the Cloud project; it goes live unless --no-promote.',
    async run(context, input) {
        if (!flag(input, 'dry-run'))
            await requireLoginScopes(context, ['functions:write', 'cloud:write']);
        // Options are checked before packing, which can build and rewrite project files.
        const query = deployQuery(input, {
            access: flag(input, 'public') ? 'public' : 'private',
        });
        const packed = await pack(
            context,
            input.positionals[0],
            'function',
            flag(input, 'dry-run')
        );
        if (showedPackagePlan(context, input, 'function', packed)) return;
        const deployed = DeployedFunctionSchema.parse(
            await callV1(context, 'POST', `/v1/functions/deployments?${query}`, packed)
        );
        const key =
            deployed.dexto === null || deployed.dexto.configured
                ? ''
                : ` Its Dexto key was not bound: your sign-in lacks ${deployed.dexto.scopes.join(', ')}.`;
        context.output.result(
            deployed,
            deployed.promoted
                ? `Deployed ${deployed.function.slug}${deployed.url === null ? '' : ` to ${deployed.url}`} (deployment ${deployed.deployment.id}).${key}`
                : `Deployed ${deployed.function.slug} without making it live; preview at ${deployed.deployment.preview_url}. Make it live with: dexto cloud api POST /v1/functions/${deployed.function.id}/deployments/${deployed.deployment.id}/promote${key}`
        );
    },
};

const deployAgent: Command = {
    arguments: '[dir]',
    path: ['cloud', 'agents', 'deploy'],
    options: AGENT_DEPLOY_OPTIONS,
    summary:
        'Deploy an Agent bundle, its private Functions, and its optional Site from dexto.json.',
    examples: [
        'dexto cloud agents deploy ./my-agent --dry-run',
        'dexto cloud agents deploy ./my-agent --json',
    ],
    async run(context, input) {
        const folder = path.resolve(input.positionals[0] ?? '.');
        const agentId = stringOption(input, 'agent-id');
        if (agentId !== undefined && !z.uuid().safeParse(agentId).success)
            throw new UsageError('--agent-id must be an Agent ID.');
        const tooling = await import('../../assets/cloud-deploy/agent-bundle.mjs');
        const bundle = await tooling.pack(folder).catch((error: unknown) => {
            throw new CommandFailure(
                'invalid_input',
                error instanceof Error ? error.message : String(error),
                null
            );
        });
        const plan = tooling.planAgentBundle(bundle);
        if (flag(input, 'dry-run')) {
            const operations = plan.localOperations.map(({ name }) => name);
            context.output.result(
                { kind: 'agent', ...plan },
                `Would deploy Agent ${plan.slug}${operations.length === 0 ? '' : ` with Functions: ${operations.join(', ')}`}${plan.site === null ? '' : ` and Site ${plan.site}`}.`
            );
            return;
        }

        const scopes: dextoSignIn.CliLoginScope[] = ['cloud:write'];
        if (plan.localOperations.length > 0) scopes.push('functions:write');
        if (plan.site !== null)
            scopes.push('sites:write', ...tooling.PROJECT_DEPLOYMENT_KEY_SCOPES);
        if (plan.app) scopes.push('apps:write');
        await requireLoginScopes(context, scopes);
        const connection = await context.connection({ pin: true });
        if (connection.kind === 'oauth' && connection.cloudProject === null)
            throw new UsageError(
                'Choose a Cloud project with --project or dexto cloud projects use.'
            );
        const deployed = await tooling.deployAgentBundle(bundle, {
            stateDirectory: path.join(folder, '.dexto', 'agent-bundles'),
            apiKey: connection.token,
            origin: new URL(connection.apiBaseUrl).origin,
            ...(connection.kind === 'oauth' && connection.cloudProject !== null
                ? { cloudProject: connection.cloudProject }
                : {}),
            ...(agentId === undefined ? {} : { agentId }),
            async fetch(url, init) {
                const signal = context.runtime.signal;
                const response = await context.runtime.fetch(url, {
                    ...init,
                    redirect: 'error',
                    signal: init?.signal == null ? signal : AbortSignal.any([init.signal, signal]),
                });
                if (!response.ok) throw v1Failure(context, response.status, await response.text());
                return response;
            },
        });
        context.output.result(
            { kind: 'agent', ...deployed },
            `Deployed Agent ${deployed.agentId} (version ${deployed.version}) to ${deployed.endpoint}.${deployed.siteUrl === null ? '' : ` Site: ${deployed.siteUrl}`}${deployed.app === undefined ? '' : ` App: ${deployed.app.appId}.`}`
        );
    },
};

const deployFolder: Command = {
    arguments: '[dir]',
    path: ['cloud', 'deploy'],
    options: {
        ...AGENT_DEPLOY_OPTIONS,
        ...deployFunction.options,
    },
    summary: 'Deploy an Agent, Site, or Function folder according to its dexto.json manifest.',
    examples: ['dexto cloud deploy ./my-agent --dry-run', 'dexto cloud deploy ./my-site --json'],
    async run(context, input) {
        const folder = path.resolve(input.positionals[0] ?? '.');
        const kind = await deploymentKind(folder);
        const deployers = { agent: deployAgent, site: deploySite, function: deployFunction };
        const deployer = deployers[kind];
        for (const option of ['agent-id', 'no-promote', 'provider', 'public']) {
            if (input.values[option] !== undefined && deployer.options?.[option] === undefined)
                throw new UsageError(`--${option} is unavailable for a ${kind} deployment.`);
        }
        return await deployer.run(context, input);
    },
};

export async function deploymentKind(folder: string): Promise<Kind | 'agent'> {
    if (await exists(path.join(folder, 'plugin.json')))
        throw new UsageError(
            'This folder declares an installable Dexto App. Package it and use dexto apps deploy.'
        );
    const file = path.join(folder, 'dexto.json');
    const contents = await readFile(file, 'utf8').catch((error: unknown) => {
        if (isJsonObject(error) && error.code === 'ENOENT')
            throw new UsageError(
                `No dexto.json in ${folder}. Pass the folder that contains the manifest.`
            );
        throw error;
    });
    const config = parseJson(contents, file);
    if (!isJsonObject(config)) throw new UsageError(`${file} must contain a JSON object.`);
    if ('container' in config)
        throw new UsageError(
            'This folder declares a container Application. Package it and use dexto applications deploy.'
        );
    if ('agent' in config) {
        if ('assets' in config || 'function' in config)
            throw new UsageError(
                'Keep the agent block at the root and put its Site and Functions in site/ and functions/.'
            );
        return 'agent';
    }
    if ('assets' in config) return 'site';
    if ('function' in config) return 'function';
    throw new UsageError(`${file} needs an agent, assets, or function field.`);
}

function showedPackagePlan(
    context: CommandContext,
    input: Parameters<Command['run']>[1],
    kind: Kind,
    packed: string
): boolean {
    if (!flag(input, 'dry-run')) return false;
    const { slug } = z.object({ slug: z.string() }).parse(JSON.parse(packed));
    context.output.result({ kind, slug }, `Would deploy ${kind} ${slug}.`);
    return true;
}

const SITE_COLUMNS: readonly Column<z.output<typeof SiteSchema>>[] = [
    { header: 'id', value: (site) => site.id },
    { header: 'slug', value: (site) => site.slug },
    { header: 'visibility', value: (site) => site.visibility },
    { header: 'url', value: (site) => site.url },
];

const FUNCTION_COLUMNS: readonly Column<z.output<typeof FunctionSchema>>[] = [
    { header: 'id', value: (deployed) => deployed.id },
    { header: 'slug', value: (deployed) => deployed.slug },
    { header: 'status', value: (deployed) => deployed.status },
    { header: 'access', value: (deployed) => deployed.access },
    { header: 'url', value: (deployed) => deployed.url },
];

const listSites: Command = {
    examples: ['dexto cloud sites list --json'],
    path: ['cloud', 'sites', 'list'],
    summary: "List the Cloud project's Sites.",
    async run(context) {
        await requireLoginScopes(context, ['sites:read']);
        const page = z
            .object({ data: z.array(SiteSchema) })
            .parse(await callV1(context, 'GET', '/v1/sites', null));
        context.output.list(page, SITE_COLUMNS);
    },
};

const deleteSite: Command = {
    arguments: '<site>',
    options: YES_OPTION,
    examples: ['dexto cloud sites delete "$SITE_ID" --yes --json'],
    path: ['cloud', 'sites', 'delete'],
    summary:
        'Delete a Site of the Cloud project, by id or slug, with its deployments and data; its slug is free again. Asks first.',
    async run(context, input) {
        // The Site is found by listing, which takes sites:read, before it is deleted.
        await requireLoginScopes(context, ['sites:read', 'sites:write', 'cloud:write']);
        const wanted = argument(input, 0, 'site');
        const sites = z
            .object({ data: z.array(SiteSchema) })
            .parse(await callV1(context, 'GET', '/v1/sites', null)).data;
        const site = sites.find((each) => each.id === wanted || each.slug === wanted);
        if (site === undefined)
            throw new CommandFailure(
                'not_found',
                `The Cloud project has no Site ${wanted}.`,
                'dexto cloud sites list'
            );
        await requireConsent(
            context,
            flag(input, 'yes'),
            `This deletes ${site.slug} (${site.url}) with its deployments and data. It can't be undone.`
        );
        await callV1(context, 'DELETE', `/v1/sites/${encodeURIComponent(site.id)}`, null);
        context.output.result(
            { deleted: true, id: site.id, slug: site.slug },
            `Deleted ${site.slug}. Its slug is free to deploy again.`
        );
    },
};

const listFunctions: Command = {
    examples: ['dexto cloud functions list --json'],
    path: ['cloud', 'functions', 'list'],
    summary: "List the Cloud project's Functions.",
    async run(context) {
        await requireLoginScopes(context, ['functions:read']);
        const page = z
            .object({ data: z.array(FunctionSchema) })
            .parse(await callV1(context, 'GET', '/v1/functions', null));
        context.output.list(page, FUNCTION_COLUMNS);
    },
};

/**
 * A person's sign-in needs the kind's permission, and to deploy also `cloud:write`, which the API
 * checks first; asking for every missing one at once lets a single sign-in cover the command. A
 * deploy spends credits, so running one is asking for `cloud:write`. At a terminal the CLI then
 * offers to sign in again for them. A key's permissions are checked by the API.
 */
export async function requireLoginScopes(
    context: CommandContext,
    scopes: readonly dextoSignIn.CliLoginScope[]
): Promise<void> {
    const connection = await context.connection();
    if (connection.kind !== 'oauth') return;
    const missing = scopes.filter((scope) => !connection.login.scopes.includes(scope));
    if (missing.length === 0) return;
    throw new MissingScopeFailure(
        context,
        missing,
        missing.length === 1
            ? `This needs the ${missing[0]} permission, which your sign-in lacks.`
            : `This needs the ${missing.join(' and ')} permissions, which your sign-in lacks.`
    );
}

function deployQuery(
    input: Parameters<Command['run']>[1],
    extra: Record<string, string>
): URLSearchParams {
    const provider = stringOption(input, 'provider');
    if (provider !== undefined && !PROVIDERS.some((each) => each === provider))
        throw new UsageError(`--provider must be ${PROVIDERS.join(' or ')}.`);
    return new URLSearchParams({
        ...extra,
        promote: flag(input, 'no-promote') ? 'false' : 'true',
        ...(provider === undefined ? {} : { provider }),
    });
}

/** Projects can override packing with a build script. Otherwise use the shared Dexto packer. */
async function pack(
    context: CommandContext,
    dir: string | undefined,
    kind: Kind,
    dryRun: boolean
): Promise<string> {
    const projectDir = path.resolve(dir ?? '.');
    const packer = dryRun ? null : await projectPacker(projectDir);
    context.output.note(`Packing ${projectDir} with ${packer?.name ?? 'the Dexto packer'}…`);
    const outputDir = await mkdtemp(path.join(tmpdir(), 'dexto-pack-'));
    const outputPath = path.join(outputDir, 'deploy-request.json');
    try {
        if (packer === null) {
            const { packProject } = await import('../../assets/cloud-deploy/agent-bundle.mjs');
            await packProject({
                expectedKind: kind,
                projectDir,
                outputPath,
                writeProjectFiles: false,
            }).catch((error: unknown) => {
                throw new UsageError(error instanceof Error ? error.message : String(error));
            });
        } else {
            const result = await context.runtime.runProcess(
                packer.command,
                [...packer.args, '--out', outputPath],
                { cwd: projectDir }
            );
            if (result.exitCode !== 0)
                throw new CommandFailure(
                    'invalid_input',
                    `Packing failed:\n${result.output.trim()}`,
                    null
                );
        }
        const text = await readFile(outputPath, 'utf8').catch(() => {
            throw new CommandFailure(
                'failed',
                `The packer wrote no deploy request to ${outputPath}.`,
                null
            );
        });
        const packedKind = packageKind(text);
        if (packedKind !== kind)
            throw new UsageError(
                `${projectDir} packs a ${packedKind}. Deploy it with dexto cloud ${packedKind}s deploy.`
            );
        return text;
    } finally {
        await rm(outputDir, { force: true, recursive: true });
    }
}

type Packer = { name: string; command: string; args: readonly string[] };

async function projectPacker(projectDir: string): Promise<Packer | null> {
    if (await exists(path.join(projectDir, PACKER)))
        return { name: PACKER, command: 'node', args: [PACKER, '.'] };
    const manifest = await readFile(path.join(projectDir, 'package.json'), 'utf8').catch(
        () => null
    );
    if (manifest === null) return null;
    const hasPackScript = PackageScriptsSchema.safeParse(
        parseJson(manifest, path.join(projectDir, 'package.json'))
    ).success;
    return hasPackScript
        ? { name: 'pnpm run pack', command: 'pnpm', args: ['run', 'pack', '.'] }
        : null;
}

function parseJson(text: string, file: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        throw new UsageError(`${file} must be valid JSON.`);
    }
}

/** A Site's deploy request has pages (`assets`); a Function's has none. */
function packageKind(text: string): Kind {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && 'assets' in parsed
        ? 'site'
        : 'function';
}

async function exists(file: string): Promise<boolean> {
    try {
        await access(file);
        return true;
    } catch {
        return false;
    }
}

export const deployCommands: readonly Command[] = [
    deployFolder,
    deployAgent,
    deploySite,
    listSites,
    deleteSite,
    deployFunction,
    listFunctions,
];

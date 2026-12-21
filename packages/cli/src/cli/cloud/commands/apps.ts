// `apps`: inspect the Dexto Apps your sign-in reaches, the agent services they offer and the
// retained data of Apps you uninstalled, remove that data for good, and deploy a packaged App or
// check it against the installed one, over Dexto's typed App tools. Running, opening and
// installing stay with those tools (`workspace <app> <operation>` runs App actions).

import { CommandFailure } from '../../failure.js';

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';
import { requireConsent, rerunWith } from '../../interaction.js';
import {
    argument,
    BODY_OPTIONS,
    DRY_RUN_OPTION,
    readJsonBody,
    showDryRun,
    flag,
    integerOption,
    requiredOption,
    stringOption,
    UsageError,
    YES_OPTION,
    type Command,
    type CommandContext,
} from '../command.js';
import type { Column } from '../output.js';
import { sendBytes } from '../transfer.js';
import { requireLoginScopes } from './deploys.js';
import { formatBytes } from './files.js';
import { agreeToCall, listWorkspaceTools, queryWorkspaceTool, toolCallLevel } from './workspace.js';

const SCOPES = ['apps:read'] as const;

/** A package file the CLI uploads: its upload purpose, how large it can be, and its name. */
export interface PackageKind {
    readonly label: string;
    readonly maxBytes: number;
    readonly purpose: 'app-package' | 'application-package' | 'function-package';
}
const APP_PACKAGE: PackageKind = {
    label: 'a Dexto App package',
    maxBytes: 40 * 1024 * 1024,
    purpose: 'app-package',
};

const AppSchema = z
    .object({
        actionsAvailable: z.array(z.string()),
        delivery: z.string(),
        id: z.string(),
        title: z.string(),
    })
    .passthrough();
const ListSchema = z.object({ apps: z.array(AppSchema) }).passthrough();
const ActionSchema = z
    .object({ execution: z.string(), level: z.string(), title: z.string(), toolName: z.string() })
    .passthrough();
const DetailSchema = z
    .object({
        actions: z.array(ActionSchema),
        app: z
            .object({ id: z.string(), launchUrl: z.string().optional(), title: z.string() })
            .passthrough(),
    })
    .passthrough();
const RetainedSchema = z
    .object({
        appId: z.string(),
        authorityRevision: z.number().int(),
        dataDeletedOn: z.string(),
        installId: z.string(),
        title: z.string(),
    })
    .passthrough();
const UninstalledSchema = z.object({ apps: z.array(RetainedSchema) }).passthrough();

type App = z.output<typeof AppSchema>;
type Action = z.output<typeof ActionSchema>;
type Retained = z.output<typeof RetainedSchema>;

const APP_COLUMNS: readonly Column<App>[] = [
    { header: 'id', value: (app) => app.id },
    { header: 'title', value: (app) => app.title },
    { header: 'delivery', value: (app) => app.delivery },
    { header: 'actions', value: (app) => String(app.actionsAvailable.length) },
];
const ACTION_COLUMNS: readonly Column<Action>[] = [
    { header: 'action', value: (action) => action.toolName },
    { header: 'title', value: (action) => action.title },
    { header: 'execution', value: (action) => action.execution },
    { header: 'level', value: (action) => action.level },
];
const RETAINED_COLUMNS: readonly Column<Retained>[] = [
    { header: 'id', value: (app) => app.appId },
    { header: 'title', value: (app) => app.title },
    { header: 'data deleted on', value: (app) => app.dataDeletedOn },
    { header: 'install', value: (app) => app.installId },
    { header: 'revision', value: (app) => String(app.authorityRevision) },
];

const list: Command = {
    path: ['apps', 'list'],
    summary: 'List the Dexto Apps available to you in this organization.',
    examples: ['dexto apps list --json'],
    async run(context) {
        await requireLoginScopes(context, SCOPES);
        const { apps, ...facts } = ListSchema.parse(
            await queryWorkspaceTool(context, 'dexto_apps_list', {})
        );
        context.output.list({ ...facts, data: apps }, APP_COLUMNS);
    },
};

const get: Command = {
    arguments: '<app_id>',
    path: ['apps', 'get'],
    summary: "Show one available App: its actions' input schemas, execution and launch URL.",
    examples: ['dexto apps get "$APP_ID" --json'],
    async run(context, input) {
        const appId = argument(input, 0, 'app_id');
        await requireLoginScopes(context, SCOPES);
        const result = DetailSchema.parse(
            await queryWorkspaceTool(context, 'dexto_app_get', { appId })
        );
        // JSON keeps the tool's whole response, input schemas included; people get the App and
        // a table of its actions.
        if (context.output.json) return context.output.record(result);
        context.output.record(result.app);
        if (result.actions.length > 0)
            context.output.list({ data: result.actions }, ACTION_COLUMNS);
    },
};

const uninstalled: Command = {
    path: ['apps', 'uninstalled'],
    summary: 'List Apps you uninstalled whose data Dexto still keeps, and when it is deleted.',
    examples: ['dexto apps uninstalled --json'],
    async run(context) {
        await requireLoginScopes(context, SCOPES);
        const { apps, ...facts } = UninstalledSchema.parse(
            await queryWorkspaceTool(context, 'dexto_apps_uninstalled_list', {})
        );
        context.output.list({ ...facts, data: apps }, RETAINED_COLUMNS);
    },
};

const ServiceSchema = z
    .object({
        appId: z.string(),
        collectionRef: z.string().optional(),
        deploymentId: z.string(),
        description: z.string(),
        id: z.string(),
        installId: z.string(),
        title: z.string(),
    })
    .passthrough();
const ExportSchema = z
    .object({
        appId: z.string(),
        installId: z.string(),
        deploymentId: z.string(),
        serviceId: z.string(),
        operation: z.string(),
        interaction: z.string(),
        contractVersion: z.number(),
        authorityRevision: z.number(),
        metadata: z.object({ collectionRef: z.string().optional() }).passthrough(),
    })
    .passthrough();
const ServicesSchema = z
    .object({
        services: z.array(ServiceSchema),
        serviceExports: z.array(ExportSchema).optional(),
    })
    .passthrough();

const EXPORT_COLUMNS: readonly Column<z.output<typeof ExportSchema>>[] = [
    { header: 'service', maxLength: 100, value: (entry) => entry.serviceId },
    { header: 'operation', maxLength: 128, value: (entry) => entry.operation },
    { header: 'version', value: (entry) => entry.contractVersion },
    { header: 'interaction', value: (entry) => entry.interaction },
    { header: 'app', value: (entry) => entry.appId },
    { header: 'install', value: (entry) => entry.installId },
    { header: 'deployment', value: (entry) => entry.deploymentId },
    { header: 'revision', value: (entry) => entry.authorityRevision },
    { header: 'collection', maxLength: 512, value: (entry) => entry.metadata.collectionRef ?? '' },
];

const SERVICE_COLUMNS: readonly Column<z.output<typeof ServiceSchema>>[] = [
    { header: 'service', maxLength: 100, value: (service) => service.id },
    { header: 'app', value: (service) => service.title },
    { header: 'install', value: (service) => service.installId },
    { header: 'deployment', value: (service) => service.deploymentId },
    { header: 'collection', maxLength: 512, value: (service) => service.collectionRef ?? '' },
    { header: 'description', value: (service) => service.description },
];

const services: Command = {
    path: ['apps', 'services'],
    summary:
        'List installed App services and versioned operations. Project tasks can request delegated operations.',
    examples: ['dexto apps services --json', 'dexto apps services --service writing.draft --json'],
    options: {
        service: {
            type: 'string',
            valueName: 'ID',
            description: 'Only this service, such as writing.draft.',
        },
    },
    async run(context, input) {
        const serviceId = stringOption(input, 'service');
        await requireLoginScopes(context, SCOPES);
        const result = ServicesSchema.parse(
            await queryWorkspaceTool(
                context,
                'dexto_agent_services_list',
                serviceId === undefined ? {} : { serviceId }
            )
        );
        // JSON keeps each service's input schema; people get a table of where to send requests.
        const { services, ...facts } = result;
        if (context.output.json || !facts.serviceExports?.length) {
            return context.output.list({ ...facts, data: services }, SERVICE_COLUMNS);
        }
        if (services.length) context.output.list({ data: services }, SERVICE_COLUMNS);
        context.output.list({ data: facts.serviceExports }, EXPORT_COLUMNS);
    },
};

const PreparedSchema = z.object({
    headers: z.record(z.string(), z.string()),
    method: z.string(),
    path: z.string(),
    url: z.string(),
});
const DeployedSchema = z.object({ status: z.string() }).passthrough();
const VerifiedSchema = z.object({ matchesPackage: z.boolean(), status: z.string() }).passthrough();

const PACKAGE_ARGUMENTS = '<app_id> <package>';
const PACKAGE_HELP =
    '<package> is the deploy-request.json the dexto-apps packer writes (by default <app>/.dexto/deploy-request.json); <app_id> is the appId it names.';

const deploy: Command = {
    arguments: PACKAGE_ARGUMENTS,
    options: YES_OPTION,
    path: ['apps', 'deploy'],
    summary: `Deploy a packaged Dexto App into your Apps, installed and active. ${PACKAGE_HELP} Requires apps:write.`,
    examples: ['dexto apps deploy notes ./notes/.dexto/deploy-request.json --yes --json'],
    async run(context, input) {
        await requireLoginScopes(context, ['apps:write']);
        const appId = argument(input, 0, 'app_id');
        const bytes = await readPackage(argument(input, 1, 'package'), APP_PACKAGE);
        const tool = (await listWorkspaceTools(context)).find(
            (each) => each.name === 'dexto_app_deploy'
        );
        if (tool === undefined)
            throw new CommandFailure('failed', "This Dexto can't deploy Dexto Apps yet.", null);
        // Agreeing comes before the upload, so a refusal leaves nothing behind.
        const agreed = await agreeToCall(
            context,
            {
                level: toolCallLevel(tool, { appId }),
                schema: tool.inputSchema,
                title: `Deploy Dexto App ${appId}`,
            },
            flag(input, 'yes')
        );
        const uploadPath = await uploadPackage(context, bytes, APP_PACKAGE);
        // Dexto checks the package, then takes the upload: one upload makes one deploy.
        const value = await queryWorkspaceTool(context, 'dexto_app_deploy', {
            appId,
            uploadPath,
            ...agreed,
        });
        context.output.result(value, `Deployed ${appId}: ${DeployedSchema.parse(value).status}.`);
    },
};

const verify: Command = {
    arguments: PACKAGE_ARGUMENTS,
    path: ['apps', 'verify'],
    summary: `Check the installed Dexto App against a package without deploying it. ${PACKAGE_HELP} Requires apps:read.`,
    examples: ['dexto apps verify notes ./notes/.dexto/deploy-request.json --json'],
    async run(context, input) {
        await requireLoginScopes(context, SCOPES);
        const appId = argument(input, 0, 'app_id');
        const uploadPath = await uploadPackage(
            context,
            await readPackage(argument(input, 1, 'package'), APP_PACKAGE),
            APP_PACKAGE
        );
        // Verifying reads the upload and takes nothing; it never deploys.
        const value = await queryWorkspaceTool(context, 'dexto_app_deployment_verify', {
            appId,
            uploadPath,
        });
        const { matchesPackage, status } = VerifiedSchema.parse(value);
        context.output.result(
            value,
            matchesPackage
                ? `The installed ${appId} matches the package (${status}).`
                : `The installed ${appId} does not match the package (${status}).`
        );
    },
};

const directRequest = z
    .object({
        tool: z.literal('dexto_app_service_call'),
        arguments: z
            .object({
                installId: z.string().uuid(),
                deploymentId: z.string().uuid(),
                authorityRevision: z.number().int().nonnegative(),
                ref: z
                    .object({
                        serviceId: z.string().min(1),
                        operation: z.string().min(1),
                        contractVersion: z.number().int().positive(),
                    })
                    .strict(),
                input: z.json().refine((value) => JSON.stringify(value).length <= 2048),
            })
            .strict(),
    })
    .strict();

const proposalReceipt = z.object({
    sessionId: z.string().uuid(),
    proposalId: z.string().uuid(),
    reviewUrl: z.url({ protocol: /^https?$/ }),
    expiresAt: z.string(),
});

const proposeService: Command = {
    path: ['apps', 'services', 'propose'],
    summary:
        'Give the owner a review link for one direct service call. This never sends a message, approves access or runs the service.',
    examples: [
        'dexto apps services propose --session "$SESSION_ID" --request-id "$REQUEST_ID" --file request.json --json',
    ],
    jsonOutput: {
        description:
            'The pending proposal ID, target session, owner review URL and expiry. No service result or permission is returned.',
        schema: z.toJSONSchema(proposalReceipt),
    },
    options: {
        ...BODY_OPTIONS,
        ...DRY_RUN_OPTION,
        session: {
            type: 'string',
            valueName: 'UUID',
            description: "The owner's private Dexto session.",
        },
        'request-id': {
            type: 'string',
            valueName: 'UUID',
            description: 'Keep this UUID for retries of the same proposal.',
        },
    },
    async run(context, input) {
        const sessionId = requiredOption(input, 'session').toLowerCase();
        const requestId = requiredOption(input, 'request-id');
        if (
            !z.string().uuid().safeParse(sessionId).success ||
            !z.string().uuid().safeParse(requestId).success
        )
            throw new UsageError('Pass UUIDs for --session and --request-id.');
        const parsed = directRequest.safeParse(await readJsonBody(context, input));
        if (!parsed.success)
            throw new UsageError(
                'Pass a direct service request from serviceInvocation with --file or --data. Use tool dexto_app_service_call with the selected export and at most 2048 characters of JSON input.'
            );
        const args = { sessionId, requestId, request: parsed.data };
        const tool = 'dexto_app_service_propose';
        if (flag(input, 'dry-run')) return showDryRun(context, tool, args);
        await requireLoginScopes(context, [
            'apps:read',
            'apps:execute',
            'sessions:read',
            'sessions:write',
        ]);
        const result = proposalReceipt
            .extend({ sessionId: z.literal(sessionId) })
            .parse(await queryWorkspaceTool(context, tool, args));
        context.output.result(
            result,
            `Ask the owner to review this request in Dexto before ${result.expiresAt}.\n${result.reviewUrl}`
        );
    },
};

/** A package file's bytes, checked against what its upload can be. */
export async function readPackage(
    given: string,
    kind: PackageKind
): Promise<Uint8Array<ArrayBuffer>> {
    const file = path.resolve(given);
    const found = await stat(file).catch(() => null);
    if (found === null || !found.isFile())
        throw new UsageError(`${file} isn't a file. Pass the package's deploy-request.json.`);
    if (found.size > kind.maxBytes)
        throw new UsageError(
            `${file} is ${formatBytes(found.size)}; ${kind.label} can be up to ${formatBytes(kind.maxBytes)}.`
        );
    const bytes = new Uint8Array(await readFile(file));
    if (bytes.byteLength > kind.maxBytes)
        throw new UsageError(
            `${file} is ${formatBytes(bytes.byteLength)}; ${kind.label} can be up to ${formatBytes(kind.maxBytes)}.`
        );
    return bytes;
}

/** Uploads a package for its purpose and returns the path the deploy tools take. */
export async function uploadPackage(
    context: CommandContext,
    bytes: Uint8Array<ArrayBuffer>,
    kind: PackageKind
): Promise<string> {
    const prepared = PreparedSchema.safeParse(
        await queryWorkspaceTool(context, 'dexto_upload_prepare', {
            filename: 'deploy-request.json',
            mimeType: 'application/json',
            purpose: kind.purpose,
            sha256: createHash('sha256').update(bytes).digest('hex'),
            sizeBytes: bytes.byteLength,
        })
    );
    if (!prepared.success)
        throw new CommandFailure('failed', "Dexto didn't say where to upload the package.", null);
    const { headers, method, url } = prepared.data;
    await sendBytes(context, { headers, method, url }, new globalThis.Blob([bytes]));
    return prepared.data.path;
}

const REMOVE_TOOL = 'dexto_app_data_remove';

/**
 * The retained install whose data is removed, read fresh from `dexto apps uninstalled`. Dexto
 * removes data only for the exact install and authority revision a person reviewed, so a pinned
 * --install-id or --authority-revision must still match the listing.
 */
async function reviewedRetainedInstall(
    context: CommandContext,
    appId: string,
    installId: string | undefined,
    authorityRevision: number | undefined
): Promise<Retained> {
    const { apps } = UninstalledSchema.parse(
        await queryWorkspaceTool(context, 'dexto_apps_uninstalled_list', {})
    );
    const matches = apps.filter(
        (app) => app.appId === appId && (installId === undefined || app.installId === installId)
    );
    const [match] = matches;
    if (match === undefined)
        throw new CommandFailure(
            'not_found',
            `Dexto keeps no data for uninstalled App ${appId}${installId ? ` install ${installId}` : ''}.`,
            'Run `dexto apps uninstalled --json` to see the Apps whose data Dexto keeps.'
        );
    if (matches.length > 1)
        throw new UsageError(
            `App ${appId} has data kept from ${matches.length} installs. Pass --install-id: ${matches.map((app) => app.installId).join(', ')}.`
        );
    if (authorityRevision !== undefined && authorityRevision !== match.authorityRevision)
        throw new CommandFailure(
            'conflict',
            `App ${appId} changed since it was reviewed: authority revision is ${match.authorityRevision}, not ${authorityRevision}.`,
            'Run `dexto apps uninstalled --json` again and confirm the removal afresh.'
        );
    return match;
}

const removeData: Command = {
    arguments: '<app_id>',
    options: {
        'authority-revision': {
            description:
                'The authority revision your person reviewed, from `dexto apps uninstalled`. Required with --yes; a later revision is refused.',
            type: 'string',
            valueName: 'N',
        },
        'confirm-app-id': {
            description: 'The same App id again, confirming whose data is removed for good.',
            type: 'string',
        },
        'install-id': {
            description:
                'The retained install your person reviewed, from `dexto apps uninstalled`. Required with --yes, and when the App has several.',
            type: 'string',
            valueName: 'ID',
        },
        'dry-run': {
            description: 'Check the input and show the call, without making it.',
            type: 'boolean',
        },
        ...YES_OPTION,
    },
    path: ['apps', 'remove-data'],
    summary:
        "Permanently remove an uninstalled App's retained data. Pass its id twice: as app_id and --confirm-app-id. With --yes, also pass the --install-id and --authority-revision your person reviewed in `dexto apps uninstalled`.",
    examples: [
        'dexto apps remove-data "$APP_ID" --confirm-app-id "$APP_ID" --dry-run --json',
        'dexto apps remove-data "$APP_ID" --confirm-app-id "$APP_ID" --install-id "$INSTALL_ID" --authority-revision "$REVISION" --yes --json',
    ],
    async run(context, input) {
        const appId = argument(input, 0, 'app_id');
        const confirmAppId = requiredOption(input, 'confirm-app-id');
        if (confirmAppId !== appId) throw new UsageError('--confirm-app-id must equal app_id.');
        const installId = stringOption(input, 'install-id');
        const authorityRevision = integerOption(input, 'authority-revision');
        const dryRun = flag(input, 'dry-run');
        const yes = flag(input, 'yes');
        // --yes stands for a person's earlier agreement, so it must name the install they reviewed:
        // a fresh lookup alone could reach a later install of the same App.
        if (yes && !dryRun && (installId === undefined || authorityRevision === undefined))
            throw new UsageError(
                '--yes needs the reviewed --install-id and --authority-revision from `dexto apps uninstalled`.'
            );
        await requireLoginScopes(context, dryRun ? SCOPES : [...SCOPES, 'apps:write']);
        const install = await reviewedRetainedInstall(context, appId, installId, authorityRevision);
        const call = {
            appId,
            confirmAppId,
            installId: install.installId,
            authorityRevision: install.authorityRevision,
        };
        if (dryRun)
            return context.output.result(
                { dryRun: true, tool: REMOVE_TOOL, arguments: call },
                `Would call ${REMOVE_TOOL} with ${JSON.stringify(call)}.`
            );
        const what = `Permanently remove the retained data of uninstalled App ${appId}: install ${install.installId} at authority revision ${install.authorityRevision}, otherwise deleted on ${install.dataDeletedOn}.`;
        // With nobody to ask, the rerun must carry the pins that --yes requires.
        if (!yes && context.runtime.prompt === null)
            throw new CommandFailure(
                'needs_confirmation',
                `${what} Run it again with --yes once your person has agreed.`,
                rerunWith(
                    context,
                    ...(installId === undefined ? ['--install-id', install.installId] : []),
                    ...(authorityRevision === undefined
                        ? ['--authority-revision', String(install.authorityRevision)]
                        : []),
                    '--yes'
                )
            );
        await requireConsent(context, yes, what);
        const result = await queryWorkspaceTool(context, REMOVE_TOOL, call);
        context.output.result(result, `Removed the retained data of App ${appId}.`);
    },
};

export const appCommands: readonly Command[] = [
    list,
    get,
    uninstalled,
    removeData,
    services,
    proposeService,
    deploy,
    verify,
];

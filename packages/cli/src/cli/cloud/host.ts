// The cloud commands on this machine: the sign-in under ~/.dexto/accounts and Dexto's public API.

import { dextoGateway } from '@dexto/agent-management';
import { getDextoGlobalPath } from '@dexto/core';
import type { Command } from './command.js';
import { accountCommands, type SignInFor } from './commands/account.js';
import { agentCommands } from './commands/agents.js';
import { apiCommands } from './commands/api.js';
import { appRecordCommands } from './commands/app-records.js';
import { appCommands } from './commands/apps.js';
import { applicationCommands } from './commands/applications.js';
import { artifactCommands } from './commands/artifacts.js';
import { autobotCommands } from './commands/autobots.js';
import { capabilityCommands } from './commands/capabilities.js';
import { contactCommands } from './commands/contacts.js';
import { gigProposalCommands } from './commands/gig-proposals.js';
import { marketplaceCommands } from './commands/marketplace.js';
import { networkCommands } from './commands/network.js';
import { publicArtifactCommands } from './commands/public-artifacts.js';
import { notificationCommands } from './commands/notifications.js';
import { connectionCommands } from './commands/connections.js';
import { subscriptionCommands } from './commands/subscriptions.js';
import { channelCommands } from './commands/channels.js';
import { messageCommands } from './commands/messages.js';
import { issueCommands } from './commands/issues.js';
import { chatCommands } from './commands/chats.js';
import { importCommands } from './commands/import.js';
import { creditCommands } from './commands/credits.js';
import { adminAccessCommands } from './commands/admin-access.js';
import { adminCreditCommands } from './commands/admin-credits.js';
import { chatOutputsCommand } from './commands/chat-outputs.js';
import { chatReadCommands } from './commands/chat-read.js';
import { chatDeleteCommand } from './commands/chat-delete.js';
import { chatQueueCommands } from './commands/chat-queue.js';
import { chatShareCommand } from './commands/chat-share.js';
import { chatProjectCommands } from './commands/chat-projects.js';
import { projectTaskCommands } from './commands/project-tasks.js';
import { projectHandoffCommands } from './commands/project-handoff.js';
import { askCommands } from './commands/asks.js';
import { projectInstructionCommands } from './commands/project-instructions.js';
import { computerKeyCommands } from './commands/computer-keys.js';
import { automationCommands } from './commands/automations.js';
import { dataDeletionCommands } from './commands/data-deletions.js';
import { deployCommands } from './commands/deploys.js';
import { docsCommands } from './commands/docs.js';
import { environmentCommands } from './commands/environments.js';
import { driveCommands } from './commands/drive.js';
import { feedbackCommands } from './commands/feedback.js';
import { findCommands } from './commands/find.js';
import { resolveCommands } from './commands/resolve.js';
import { gigPublishCommands } from './commands/gig-publish.js';
import { gigCommands } from './commands/gigs.js';
import { loopCommands } from './commands/loops.js';
import { profileCommands } from './commands/profile.js';
import { publishCommands } from './commands/publish.js';
import { shareCommands } from './commands/share.js';
import { skillLibraryCommands } from './commands/skill-library.js';
import { skillCommands } from './commands/skills.js';
import { traceCommands } from './commands/traces.js';
import { fileCommands } from './commands/files.js';
import { gpuCommands } from './commands/gpus.js';
import { modelCommands } from './commands/models.js';
import { mcpServerCommands } from './commands/mcp-servers.js';
import { projectCommands, projectsUse } from './commands/projects.js';
import { sandboxCommands } from './commands/sandboxes.js';
import { secretCommands } from './commands/secrets.js';
import { siteRecordCommands } from './commands/site-records.js';
import { webCommands } from './commands/web.js';
import { workspaceCommands } from './commands/workspace.js';
import { workspaceFunctionCommands } from './commands/workspace-functions.js';
import { managedFunctionCommands } from './commands/managed-function-writes.js';
import { postgresCommands } from './commands/postgres.js';
import { resolveConnection } from './connection.js';
import { isHeld } from './held-commands.js';
import type { CloudHost, Group } from './run.js';
import { nodeCloudRuntime } from './runtime.js';
import { DEXTO_CREDITS_URL } from '../auth/constants.js';
import { terminalSignInScreen } from '../screens/sign-in.js';

/** Help's areas: what `dexto cloud` builds with. */
export const CLOUD_GROUPS: Readonly<Record<string, readonly Group[]>> = {
    cloud: [
        { name: 'projects', summary: 'List, create and choose Cloud projects' },
        { name: 'agents', summary: 'Define agents, chat with them, read their sessions and runs' },
        { name: 'automations', summary: 'Run agents on a schedule or a webhook' },
        { name: 'environments', summary: 'Manage Environments and their builds' },
        { name: 'files', summary: "Upload, download, share and delete the project's files" },
        { name: 'sandboxes', summary: 'Create sandboxes, run commands in them and move files' },
        { name: 'secrets', summary: 'Credentials agents use without seeing them' },
        { name: 'sites', summary: 'Deploy, list and delete Sites, packed with their own packer' },
        { name: 'functions', summary: 'Deploy and list Functions, packed with their own packer' },
        { name: 'models', summary: 'Run text and media models, and see media runs' },
        { name: 'search', summary: 'Search the web' },
        { name: 'fetch', summary: 'Read web pages' },
        { name: 'data-deletions', summary: "Delete an end user's or agent's data" },
        { name: 'api', summary: 'Call any /v1 operation directly' },
    ],
};

/** Every released cloud command; `dir` is where sign-ins are saved. */
export function cloudCommands(dir: string, signIn: SignInFor): readonly Command[] {
    return builtCloudCommands(dir, signIn).filter((command) => !isHeld(command));
}

/** Every built cloud command, held ones included: for tests of commands held from a release. */
export function builtCloudCommands(dir: string, signIn: SignInFor): readonly Command[] {
    return [
        ...accountCommands(signIn, DEXTO_CREDITS_URL),
        ...creditCommands,
        ...adminCreditCommands(dir, signIn),
        ...adminAccessCommands(dir, signIn),
        ...projectCommands,
        projectsUse(dir),
        ...agentCommands,
        ...automationCommands,
        ...environmentCommands,
        ...fileCommands,
        ...sandboxCommands,
        ...secretCommands,
        ...deployCommands,
        ...modelCommands,
        ...webCommands,
        ...dataDeletionCommands,
        ...apiCommands,
        ...workspaceCommands,
        ...mcpServerCommands,
        ...workspaceFunctionCommands,
        ...managedFunctionCommands,
        ...postgresCommands,
        ...gigPublishCommands,
        ...computerKeyCommands,
        ...shareCommands,
        ...driveCommands,
        ...feedbackCommands,
        ...appCommands,
        ...appRecordCommands,
        ...applicationCommands,
        ...artifactCommands,
        ...gigCommands,
        ...autobotCommands,
        ...capabilityCommands,
        ...contactCommands,
        ...gigProposalCommands,
        ...networkCommands,
        ...publicArtifactCommands,
        ...notificationCommands,
        ...gpuCommands,
        ...marketplaceCommands,
        ...siteRecordCommands,
        ...findCommands,
        ...resolveCommands,
        ...docsCommands,
        ...loopCommands,
        ...profileCommands,
        ...publishCommands,
        ...skillCommands,
        ...skillLibraryCommands,
        ...traceCommands,
        ...channelCommands,
        ...messageCommands,
        ...issueCommands,
        ...chatCommands,
        ...chatReadCommands,
        ...importCommands,
        chatOutputsCommand,
        chatDeleteCommand,
        ...chatQueueCommands,
        chatShareCommand,
        ...chatProjectCommands,
        ...projectTaskCommands,
        ...askCommands,
        ...projectInstructionCommands,
        ...projectHandoffCommands,
        ...connectionCommands,
        ...subscriptionCommands,
    ];
}

export function nodeCloudHost(signal: AbortSignal): CloudHost {
    const dir = getDextoGlobalPath('accounts');
    const runtime = nodeCloudRuntime(signal);
    const gateway = dextoGateway.defaultDextoGatewayOptions();
    const signIn: SignInFor = async (io) =>
        (await import('../commands/auth/sign-in-context.js')).nodeSignInContext(io);
    return {
        commands: cloudCommands(dir, signIn),
        signIn,
        groups: CLOUD_GROUPS,
        runtime,
        resolveConnection: (overrides) =>
            resolveConnection({
                dir,
                environment: runtime.environment,
                overrides,
                refresh: gateway.refresh,
            }),
        signInForScopes: async (overrides, scopes, confirm) => {
            const { login } = await import('../commands/auth/sign-in-commands.js');
            // The sign-in's own words go to stderr: stdout is the command that runs again.
            const toStderr = (text: string) => runtime.writeError(`${text}\n`);
            // This local error distinguishes declining this prompt from an OAuth/network failure.
            const declined = new Error('Permission request declined.');
            try {
                await login(
                    await signIn({
                        result: (_value, text) => toStderr(text),
                        note: toStderr,
                        screen: terminalSignInScreen(runtime.writeError, toStderr, false),
                        confirm: async () => false,
                        signal,
                    }),
                    {
                        profile: overrides.profile,
                        org: null,
                        device: false,
                        browser: true,
                        scopes: [...scopes],
                        apiKey: null,
                    },
                    async (scopes) => {
                        if (!(await confirm(scopes))) throw declined;
                    }
                );
            } catch (error) {
                if (error === declined) return false;
                throw error;
            }
            return true;
        },
    };
}

import type { Command } from 'commander';
import { withAnalytics, safeExit } from '../../../analytics/wrapper.js';

/** The top-level words the cloud command engine owns, and what each is for. */
export const ENGINE_WORDS = {
    admin: 'Operator sign-in, early access, people and credit grants',
    apps: 'Inspect the Dexto Apps available to you and the data kept for uninstalled Apps',
    applications: 'Inspect your managed Applications, their releases and release logs',
    artifacts: 'Publish, list and open organization Artifacts',
    autobots:
        'List and hire AutoBots, the specialists that run their own work with you, and message them',
    import: 'Import local Claude Code and Codex chats',
    connect: 'Sign in to a model subscription or connect a service in Dexto Cloud',
    channels: 'List and read your Dexto channels, and send messages to them',
    messages: 'List and read your Dexto direct conversations',
    issues: 'File bugs and requests to the Projects in your organization that take issues, and follow them',
    connections: 'List, inspect and disconnect model subscriptions',
    subscriptions:
        'Your Claude and ChatGPT subscription accounts: list, add, rename, turn on or off, sign in again and remove',
    login: 'Sign in to Dexto with your browser or a device code, or save an API key for CI',
    logout: 'End the sign-in on the server and forget it here',
    whoami: 'Show who Dexto commands act as',
    accounts: 'List, switch and remove saved sign-ins, one per account and organization',
    models: 'Models Dexto serves on your sign-in',
    notifications: 'List and read your Dexto notifications, and mark them read',
    asks: 'Answer an ask that waits on you, by its id',
    gpus: 'Inspect, provision, start, stop and delete your managed GPU sandboxes, and run processes in them',
    marketplace:
        'Find, install and publish Dexto Marketplace listings: AutoBot templates, Dexto Apps and Skills',
    billing: "Show the organization's credit balance and recent spending",
    credits: 'Show the credit balance and top it up',
    cloud: 'Build in Dexto Cloud: projects, agents, files, sandboxes and more',
    projects:
        'Your Dexto Projects: list and change them, message their coordinators, start their chats',
    workspace: 'Use your Dexto workspace as yourself: its apps and tools, over the Dexto MCP',
    find: 'Find the command for something you want to do in Dexto',
    resolve: 'Open a Dexto address or link: what it names, as you may reach it',
    docs: "Search Dexto's public documentation and read a page as Markdown",
    feedback:
        'Report a Dexto bug as you, with what happened, what you expected and how to reproduce it',
    loops: "List and inspect your account's, agents' and Projects' Loops and their runs",
    publish: 'Publish a file, folder or .zip as a link anyone with it can open',
    profile: 'Show and change your Dexto profile: handle, name, bio and who can see it',
    skills: 'Read, check, author, install, version and publish your Dexto Skills; push a local Skill or sync the library here',
    trace: "List your run traces and show one run's trace from Dexto",
    span: "List one run's spans from Dexto",
} as const;

/**
 * These words run on the cloud command engine, which reads its own arguments and global options
 * (--json, --api-key, --profile, --project). Analytics records only the command name, never its
 * arguments, which can hold a key.
 */
export function registerCloudCommand(program: Command): void {
    for (const [word, description] of Object.entries(ENGINE_WORDS))
        program
            .command(word)
            .description(description)
            .helpOption(false)
            .passThroughOptions()
            .allowUnknownOption()
            .allowExcessArguments()
            .argument('[args...]')
            .action((args: string[]) => runEngineCommand(word, [word, ...args]));
}

/** Runs `argv` on the cloud command engine and exits with its code, recorded as `name`.
 * An alias may supply its own help examples while retaining the underlying command's behavior. */
export async function runEngineCommand(
    name: string,
    argv: string[],
    examples?: readonly string[]
): Promise<void> {
    await withAnalytics(name, async () => {
        const [{ runCloud }, { nodeCloudHost }] = await Promise.all([
            import('../../cloud/run.js'),
            import('../../cloud/host.js'),
        ]);
        const host = nodeCloudHost(new AbortController().signal);
        const commands =
            examples === undefined
                ? host.commands
                : host.commands.map((command) =>
                      command.path.length === 1 && command.path[0] === argv[0]
                          ? { ...command, examples: [...(command.examples ?? []), ...examples] }
                          : command
                  );
        safeExit(name, await runCloud({ ...host, commands }, argv));
    })();
}

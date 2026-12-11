import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Command, Option } from 'commander';
import * as p from '@clack/prompts';
import { withAnalytics, safeExit, ExitSignal } from './analytics/wrapper.js';
import type { UpdateInfo } from './cli/utils/version-check.js';
import { handleHeadlessApproval } from './cli/approval/headless-approval-handler.js';

function readVersionFromPackageJson(packageJsonPath: string): string | undefined {
    if (!existsSync(packageJsonPath)) {
        return undefined;
    }

    try {
        const content = readFileSync(packageJsonPath, 'utf-8');
        const pkg = JSON.parse(content) as { version?: unknown };
        if (typeof pkg.version === 'string' && pkg.version.length > 0) {
            return pkg.version;
        }
    } catch {
        // Ignore parse/read errors and fall back.
    }

    return undefined;
}

function resolveCliVersion(): string {
    // Regular npm installs: package.json is next to dist/.
    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const localPackageJsonPath = path.resolve(scriptDir, '..', 'package.json');
    const localVersion = readVersionFromPackageJson(localPackageJsonPath);
    if (localVersion) {
        return localVersion;
    }

    // Standalone release archives ship package.json next to the executable.
    const packageRoot = getDextoPackageRoot();
    if (packageRoot) {
        const packageJsonPath = path.join(packageRoot, 'package.json');
        const packageVersion = readVersionFromPackageJson(packageJsonPath);
        if (packageVersion) {
            return packageVersion;
        }
    }

    return process.env.DEXTO_CLI_VERSION || '0.0.0';
}

const cliVersion = resolveCliVersion();

// Set CLI version for Dexto Gateway usage tracking
process.env.DEXTO_CLI_VERSION = cliVersion;

import { logger, startLlmRegistryAutoUpdate, DextoAgent, isPath } from '@dexto/core';
import {
    LLM_PROVIDERS,
    getAllSupportedModels,
    getProviderFromModel,
    LlmCatalogError,
    type LLMProvider,
} from '@dexto/llm';
import {
    applyImageDefaults,
    cleanNullValues,
    AgentConfigSchema,
    loadImage,
    resolveServicesFromConfig,
    toDextoAgentOptions,
    type AgentConfig,
    type DextoImage,
    type ValidatedAgentConfig,
} from '@dexto/agent-config';
import {
    registerConfiguredSkillPrompts,
    getDextoPackageRoot,
    resolveAgentPath,
    loadAgentConfig,
    findDextoProjectRoot,
    globalPreferencesExist,
    loadGlobalPreferences,
    saveGlobalPreferences,
    createInitialPreferences,
    resolveBundledScript,
    enrichAgentConfig,
    isDextoAuthEnabled,
    createModelAuthResolver,
    dextoGateway,
    dextoMcp,
    resolveApiKeyForProvider,
    getPrimaryApiKeyEnvVar,
} from '@dexto/agent-management';
import { validateCliOptions, handleCliOptionsError } from './cli/utils/options.js';
import { validateAgentConfig } from './cli/utils/config-validation.js';
import {
    applyCLIOverrides,
    getPermissionsModeDeprecationWarning,
    applyStartupLLMFallback,
    applyUserPreferences,
    hasUsableCredentials,
} from './config/cli-overrides.js';
import { CommandFailure } from './cli/failure.js';
import { registerRunCommand } from './cli/commands/run/register.js';
import { registerAcpCommand } from './cli/commands/acp/register.js';
import { registerReviewCommand } from './cli/commands/review/register.js';
import { gitIn, readBundledReviewSkill } from './cli/commands/review/review.js';
import { registerSessionCommand } from './cli/commands/session/register.js';
import { registerCloudCommand } from './cli/commands/cloud/register.js';
import { helpJson, jsonHelpCommand } from './cli/help-json.js';
import { jsonError } from './cli/output.js';
import { routeUsageErrors } from './cli/usage-errors.js';
import type { BootstrapAgentMode } from './cli/commands/register-context.js';
import type { CLIConfigOverrides } from './config/cli-overrides.js';
import type { UpgradeCommandOptions } from './cli/commands/upgrade.js';
import type { UninstallCliCommandOptions } from './cli/commands/uninstall.js';
import { ensureImageImporterConfigured } from './cli/utils/image-importer.js';

/** What a signed-in first run starts on: the model 1.x setup recommended for Dexto models. */
const FIRST_RUN_DEXTO_MODEL = 'anthropic/claude-haiku-4.5';

const program = new Command();
/** Usage failures print the JSON error: asked for, or stdout isn't a terminal (the contract). */
const jsonOutput = process.argv.includes('--json') || process.stdout.isTTY !== true;
// Every command but the interactive CLI, which shows its own, and `upgrade` itself tells a person
// at a terminal that this CLI is out of date (DEXTO-3134). Never in a JSON mode, whose stderr holds
// only its failure. A fresh cache answers at once; a stale one is refreshed here, held to 1.5 s,
// since most commands end in process.exit, which would cut a background refresh short. A failed
// lookup is cached too, so this waits at most once a day.
program.hook('preAction', async (_program, actionCommand) => {
    if (actionCommand === program || actionCommand.name() === 'upgrade') return;
    const argv = process.argv.slice(2);
    if (
        process.stdout.isTTY !== true ||
        process.stderr.isTTY !== true ||
        argv.includes('--json') ||
        argv.includes('--stream-json')
    )
        return;
    const { checkForUpdates, displayUpdateNotification, readCachedUpdate } = await import(
        './cli/utils/version-check.js'
    );
    const cached = await readCachedUpdate(cliVersion);
    const update = cached.stale
        ? await checkForUpdates(cliVersion, { timeoutMs: 1500 })
        : cached.update;
    if (update !== null) displayUpdateNotification(update);
});

/** An early failure: the Signal fault block, or the emoji lines it replaces until Signal ships. */
async function printFailure(
    message: string,
    fix: string | null,
    legacy: readonly string[],
    details: string | null = null
): Promise<void> {
    const { printFault } = await import('./cli/screens/fault.js');
    printFault({ message, details, fix }, legacy);
}

/**
 * Before the first chat with no provider key and no sign-in: the Signal first-run screen, or the
 * emoji lines it replaces, pointing at `dexto login`.
 */
async function printSignInFirst(): Promise<void> {
    if (process.env.DEXTO_PALETTE !== 'signal') {
        await printFailure('Sign in or set a provider key to start Dexto.', 'dexto login', [
            '❌ Sign in or set a provider key to start Dexto.',
            '💡 Run `dexto login` to use Dexto models, or set a provider key such as ANTHROPIC_API_KEY.',
        ]);
        return;
    }
    const { firstRunLines, readFirstRunFacts } = await import('./cli/screens/first-run.js');
    const facts = await readFirstRunFacts(cliVersion, null);
    process.stdout.write(`${firstRunLines(facts).join('\n')}\n`);
}

// Signal help (DEXTO_PALETTE=signal) for the root and every command added below, which copy it.
if (process.env.DEXTO_PALETTE === 'signal') {
    const { commanderHelpLines, rootHelpLines } = await import('./cli/screens/help.js');
    program.configureHelp({
        formatHelp: (command, helper) =>
            `${(command === program ? rootHelpLines(program, helper, cliVersion) : commanderHelpLines(command, helper)).join('\n')}\n`,
    });
}

let earlierSignInsCarriedOver = false;
let cloudSkillsSynced = false;
let versionCheckPromise: Promise<UpdateInfo | null> | null = null;
let llmRegistryAutoUpdateStarted = false;

async function ensureDextoSignInsCarriedOver(): Promise<void> {
    if (earlierSignInsCarriedOver) return;
    const { carryOverEarlierSignIns } = await import('./cli/commands/auth/sign-in-context.js');
    await carryOverEarlierSignIns();
    earlierSignInsCarriedOver = true;
}

/** Puts the person's Dexto Skills library where the session's skill discovery finds it. */
async function syncCloudSkillsOnce(): Promise<void> {
    if (cloudSkillsSynced) return;
    cloudSkillsSynced = true;
    const { syncCloudSkillsAtStart } = await import('./cli/cloud/skills-sync.js');
    await syncCloudSkillsAtStart();
}

async function getVersionCheckResult(): Promise<UpdateInfo | null> {
    if (!versionCheckPromise) {
        const { checkForUpdates } = await import('./cli/utils/version-check.js');
        versionCheckPromise = checkForUpdates(cliVersion);
    }
    return versionCheckPromise;
}

function ensureLlmRegistryAutoUpdateStarted(): void {
    if (llmRegistryAutoUpdateStarted) {
        return;
    }
    startLlmRegistryAutoUpdate();
    llmRegistryAutoUpdateStarted = true;
}

// 1) GLOBAL OPTIONS
program
    .name('dexto')
    .version(cliVersion, '-v, --version', 'output the current version')
    .option('-a, --agent <id|path>', 'Agent ID or path to agent config file')
    .option('-p, --prompt <text>', 'Start the interactive CLI and immediately run the prompt')
    .option('-s, --strict', 'Require all server connections to succeed')
    .option('--no-verbose', 'Disable verbose output')
    .option('--no-interactive', 'Disable interactive prompts and API key setup')
    .option('-m, --model <model>', 'Specify the LLM model to use')
    .addOption(
        new Option(
            '--permissions-mode <mode>',
            "Override the local agent's configured approval mode"
        ).choices(['full-access', 'asks-you', 'manual', 'auto-approve'])
    )
    .option(
        '--auto-approve',
        'Select Full access permissions (alias for --permissions-mode full-access; mandatory approvals still apply)'
    )
    .option(
        '--bypass-permissions',
        'Select Full access permissions (alias for --permissions-mode full-access)'
    )
    .option('--no-elicitation', 'Disable elicitation (agent cannot prompt user for input)')
    .option('-c, --continue', 'Continue most recent session')
    .option('-r, --resume <sessionId>', 'Resume a session by ID')
    // Only so `dexto bogus --json` reports `bogus`, not the option; the chat itself has no JSON.
    .addOption(new Option('--json').hideHelp())
    .enablePositionalOptions();

// 7) `upgrade` SUB-COMMAND
program
    .command('upgrade [version]')
    .description('Upgrade dexto, or install a given version')
    .option('--dry-run', 'Print commands without executing them')
    .option('--force', 'Force reinstall during upgrade')
    .action(
        withAnalytics(
            'upgrade',
            async (version: string | undefined, options: Partial<UpgradeCommandOptions>) => {
                try {
                    const { handleUpgradeCommand } = await import('./cli/commands/upgrade.js');
                    await handleUpgradeCommand(version, options);
                    safeExit('upgrade', 0);
                } catch (err) {
                    if (err instanceof ExitSignal) throw err;
                    await printFailure(`dexto upgrade command failed: ${err}`, null, [
                        `❌ dexto upgrade command failed: ${err}`,
                    ]);
                    safeExit('upgrade', 1, 'error');
                }
            }
        )
    );

// 8) `uninstall` SUB-COMMAND (CLI self uninstall)
program
    .command('uninstall')
    .description('Remove dexto from this machine')
    .option('--purge', 'Also remove ~/.dexto completely')
    .option('--dry-run', 'Print actions without deleting files')
    .action(
        withAnalytics('uninstall', async (options: Partial<UninstallCliCommandOptions>) => {
            try {
                const { handleUninstallCliCommand } = await import('./cli/commands/uninstall.js');
                await handleUninstallCliCommand(options);
                safeExit('uninstall', 0);
            } catch (err) {
                if (err instanceof ExitSignal) throw err;
                await printFailure(`dexto uninstall command failed: ${err}`, null, [
                    `❌ dexto uninstall command failed: ${err}`,
                ]);
                safeExit('uninstall', 1, 'error');
            }
        })
    );

// Printed to stderr so headless JSON output and MCP stdio stay clean.
function printPermissionsModeDeprecation(config: AgentConfig): void {
    const warning = getPermissionsModeDeprecationWarning(config);
    if (warning !== null) {
        console.warn(`⚠️  ${warning}`);
    }
}

// Helper to bootstrap a minimal agent for non-interactive commands
/**
 * The config with the person's saved model choice, once setup has saved one. Unreadable
 * preferences are skipped, as in the interactive CLI.
 */
async function withSavedModel(config: AgentConfig): Promise<AgentConfig> {
    if (!globalPreferencesExist()) return config;
    const preferences = await loadGlobalPreferences().catch(() => null);
    if (!preferences?.setup.completed) return config;
    return applyUserPreferences(config, preferences);
}

async function bootstrapAgentFromGlobalOpts(options: {
    mode: BootstrapAgentMode;
    modelOverride?: string;
}) {
    const { mode, modelOverride } = options;
    const isHeadlessRun = mode === 'headless-run' || mode === 'acp';
    await ensureDextoSignInsCarriedOver();
    await syncCloudSkillsOnce();
    await ensureImageImporterConfigured();
    const globalOpts = program.opts();
    const effectiveModel = modelOverride ?? globalOpts.model;
    const dextoModel = effectiveModel?.startsWith('dexto/')
        ? effectiveModel.slice('dexto/'.length)
        : undefined;
    let inferredProvider: LLMProvider | undefined;
    let inferredApiKey: string | undefined;

    // Non-interactive subcommands bypass the main mode action, so replicate
    // model -> provider/apiKey inference here.
    if (dextoModel !== undefined) {
        if (!dextoModel) {
            throw new CommandFailure('invalid_input', 'Choose a Dexto model.', 'dexto models list');
        }
        const access = await dextoGateway.dextoModelAccess(
            dextoGateway.defaultDextoGatewayOptions()
        );
        if (access.status === 'signed_out') {
            throw new CommandFailure(
                'needs_sign_in',
                'Dexto models need a sign-in or API key.',
                'dexto login'
            );
        }
        if (access.status === 'needs_scope') {
            throw new CommandFailure(
                'needs_permission',
                'This sign-in needs permission to spend credits on Dexto models.',
                'dexto login --scope cloud:write'
            );
        }
        if (access.status === 'needs_project') {
            throw new CommandFailure(
                'needs_permission',
                'This sign-in needs a Cloud project to bill for Dexto models.',
                null
            );
        }
    } else if (effectiveModel) {
        if (effectiveModel.includes('/')) {
            throw new Error(
                `Model '${effectiveModel}' looks like an OpenRouter-format ID (provider/model). Please set provider/model explicitly in agent config for this command.`
            );
        }

        try {
            inferredProvider = getProviderFromModel(effectiveModel);
        } catch (error) {
            if (error instanceof LlmCatalogError && error.code === 'MODEL_UNKNOWN') {
                throw new CommandFailure('invalid_input', error.message, 'dexto models list');
            }
            throw error;
        }
        const apiKey = resolveApiKeyForProvider(inferredProvider);
        if (!apiKey) {
            throw new CommandFailure(
                'needs_sign_in',
                `Set ${getPrimaryApiKeyEnvVar(inferredProvider)} to use ${effectiveModel}.`,
                null
            );
        }

        inferredApiKey = apiKey;
    }

    const resolvedPath = await resolveAgentPath(globalOpts.agent);
    const workspaceRoot = findDextoProjectRoot(process.cwd()) ?? process.cwd();
    const rawConfig = await loadAgentConfig(resolvedPath);
    let mergedConfig = applyCLIOverrides(rawConfig, {
        ...globalOpts,
        ...(modelOverride ? { model: modelOverride } : {}),
    });
    // An ACP client starts on the person's saved model, for any agent, as the TUI does; an
    // explicit --model wins.
    if (mode === 'acp' && !effectiveModel) {
        mergedConfig = await withSavedModel(mergedConfig);
    }
    // A fresh default run can use the Dexto credential just like first-run interactive chat.
    // Explicit agents, saved choices, project configuration, and provider keys keep their model.
    const useDextoDefault =
        mode === 'headless-run' &&
        !effectiveModel &&
        !globalOpts.agent &&
        isDextoAuthEnabled() &&
        (await (await import('./cli/utils/setup-utils.js')).requiresSetup()) &&
        !hasUsableCredentials(mergedConfig.llm.provider, mergedConfig.llm) &&
        !LLM_PROVIDERS.some(
            (provider) => provider !== 'dexto-nova' && resolveApiKeyForProvider(provider)
        ) &&
        (await dextoGateway.dextoModelAccess(dextoGateway.defaultDextoGatewayOptions())).status ===
            'ready';
    printPermissionsModeDeprecation(mergedConfig);
    if (dextoModel !== undefined || useDextoDefault) {
        const selectedModel = dextoModel ?? FIRST_RUN_DEXTO_MODEL;
        if (rawConfig.llm.provider !== 'dexto-nova' || rawConfig.llm.model !== selectedModel) {
            delete mergedConfig.llm.reasoning;
        }
        mergedConfig.llm.provider = 'dexto-nova';
        mergedConfig.llm.model = selectedModel;
        delete mergedConfig.llm.apiKey;
        delete mergedConfig.llm.baseURL;
    } else if (effectiveModel) {
        mergedConfig.llm.model = effectiveModel;
    }
    if (inferredProvider && inferredApiKey) {
        mergedConfig.llm.provider = inferredProvider;
        mergedConfig.llm.apiKey = inferredApiKey;
    }

    // Load image first to apply defaults and resolve DI services
    // Priority: Agent config > Environment variable > Default
    const imageName =
        mergedConfig.image || // image field in agent config
        process.env.DEXTO_IMAGE || // DEXTO_IMAGE env var
        '@dexto/image-local'; // Default for convenience

    let image: DextoImage;
    try {
        image = await loadImage(imageName);
    } catch (err) {
        // `dexto run` reports its own failure, once.
        if (isHeadlessRun) {
            throw new Error(`Failed to load image '${imageName}'`, { cause: err });
        }
        await printFailure(`Failed to load image '${imageName}'`, null, [
            `❌ Failed to load image '${imageName}'`,
            ...(err instanceof Error ? [err.message] : []),
        ]);
        safeExit('bootstrap', 1, 'image-load-failed');
    }

    const configWithImageDefaults = applyImageDefaults(mergedConfig, image.defaults);

    // Enrich config with per-agent paths BEFORE validation
    const enrichedConfig = enrichAgentConfig(configWithImageDefaults, resolvedPath, {
        // Headless run keeps output deterministic and noise-free.
        // Other non-interactive commands keep visible logs.
        logLevel: isHeadlessRun ? 'error' : 'info',
        workspaceRoot,
    });
    // Signed in: the session gets the Dexto MCP's tools beside the person's own servers.
    enrichedConfig.mcpServers = dextoMcp.withDextoMcpServer(
        enrichedConfig.mcpServers,
        await dextoMcp.dextoMcpServer(dextoGateway.defaultDextoGatewayOptions())
    );

    if (isHeadlessRun) {
        // Force silent transport in headless mode even when agent config defines logger settings.
        // `dexto run` owns stderr formatting and should be the only writer.
        enrichedConfig.logger = {
            level: 'error',
            transports: [{ type: 'silent' }],
        };
    }

    enrichedConfig.elicitation = {
        // Only an ACP client can answer ask_user and MCP elicitation forms; an explicit
        // `enabled: false` (or --no-elicitation) still turns them off.
        enabled: mode === 'acp' && enrichedConfig.elicitation?.enabled !== false,
        ...(enrichedConfig.elicitation?.timeout !== undefined && {
            timeout: enrichedConfig.elicitation.timeout,
        }),
    };

    const validatedConfig = AgentConfigSchema.parse(enrichedConfig);
    const services = await resolveServicesFromConfig(validatedConfig, image, { workspaceRoot });
    registerConfiguredSkillPrompts(services.skills, validatedConfig.prompts);
    const agent = new DextoAgent(
        toDextoAgentOptions({
            config: validatedConfig,
            services,
            image,
            hostContext: { workspaceRoot },
            overrides: {
                authResolver: createModelAuthResolver(),
                mcpAuthProviderFactory: dextoMcp.withDextoMcpAuth(
                    null,
                    dextoGateway.defaultDextoGatewayOptions()
                ),
            },
        })
    );
    agent.setApprovalHandler((request) => handleHeadlessApproval(request, agent, undefined));
    await agent.start();
    await (await import('./utils/workspace.js')).applyWorkspaceToAgent(agent, workspaceRoot);

    // Register graceful shutdown
    const shutdown = async () => {
        try {
            await agent.stop();
        } catch (_err) {
            // Ignore shutdown errors
        }
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    return agent;
}

// 11) Runtime commands (`run`, `chat`) and the cloud commands
const runtimeCommandContext = {
    program,
    cliVersion,
    bootstrapAgentFromGlobalOpts,
};
registerRunCommand(runtimeCommandContext);
registerAcpCommand(runtimeCommandContext);
registerReviewCommand(runtimeCommandContext, {
    git: gitIn(process.cwd()),
    readSkill: readBundledReviewSkill,
});
registerSessionCommand(runtimeCommandContext);
registerCloudCommand(program);

// 13) Main dexto CLI - the interactive chat
program
    .description(
        'Dexto CLI: your agent harness, local and cloud.\n\n' +
            'Examples:\n' +
            '  dexto                   Start the interactive chat here\n' +
            '  dexto -p "query"        Start the chat and run the prompt\n' +
            '  dexto -c | -r <id>      Continue the latest chat, or resume one\n' +
            '  dexto -a ./agent.yml    Use an agent file\n' +
            '  dexto run "query"       Run one headless task\n' +
            "  dexto chat list         Your cloud chats; --local for this machine's\n" +
            '  dexto login             Sign in for Dexto models and the cloud commands\n\n' +
            'Docs: https://cli.dexto.ai'
    )
    .action(
        withAnalytics(
            'main',
            async () => {
                // The chat takes no words: a stray word is a mistyped command, not a prompt.
                const [stray] = program.args;
                if (stray !== undefined) {
                    const message = `Unknown command '${stray}'.`;
                    if (jsonOutput)
                        process.stderr.write(
                            jsonError({ code: 'usage', message, fix: 'dexto --help' })
                        );
                    else
                        await printFailure(message, 'dexto --help', [
                            `${message} Run: dexto --help`,
                        ]);
                    safeExit('main', 2, 'unknown-command');
                }
                // `--json` is accepted only so a stray word is named; the chat itself has no JSON.
                if (program.opts().json === true) {
                    process.stderr.write(
                        jsonError({
                            code: 'usage',
                            message: 'The interactive chat has no JSON output.',
                            fix: 'dexto run "<prompt>" --json',
                        })
                    );
                    safeExit('main', 2, 'json-chat');
                }
                await ensureDextoSignInsCarriedOver();
                await syncCloudSkillsOnce();
                await ensureImageImporterConfigured();
                ensureLlmRegistryAutoUpdateStarted();

                // ——— ENV CHECK (optional) ———
                if (!existsSync('.env')) {
                    logger.debug(
                        'WARNING: .env file not found; copy .env.example and set your API keys.'
                    );
                }

                const opts = program.opts();
                const workspaceRoot = findDextoProjectRoot(process.cwd()) ?? process.cwd();

                const initialPrompt = opts.prompt !== undefined ? String(opts.prompt) : undefined;

                if (initialPrompt !== undefined && initialPrompt.trim() === '') {
                    await printFailure(
                        'Prompt cannot be empty. Provide a non-empty prompt with -p/--prompt.',
                        null,
                        ['❌ Prompt cannot be empty. Provide a non-empty prompt with -p/--prompt.']
                    );
                    safeExit('main', 1, 'empty-prompt');
                }

                // Note: Agent selection must be passed via -a/--agent. We no longer interpret
                // the first positional argument as an agent name to avoid ambiguity with prompts.

                // The interactive CLI requires a TTY (Ink uses stdin for keypress input).
                if (!process.stdin.isTTY) {
                    await printFailure('Interactive CLI requires a TTY.', 'dexto run "<prompt>"', [
                        '❌ Interactive CLI requires a TTY.',
                        '💡 For non-interactive runs, use `dexto run "<prompt>"`.',
                    ]);
                    safeExit('main', 1, 'no-tty');
                }

                // ——— Infer provider & API key from model ———
                if (opts.model) {
                    if (opts.model.includes('/')) {
                        await printFailure(
                            `Model '${opts.model}' looks like an OpenRouter-format ID (provider/model).`,
                            null,
                            [
                                `❌ Model '${opts.model}' looks like an OpenRouter-format ID (provider/model).`,
                                `   This is ambiguous for --model inference. Please also pass --provider (e.g. --provider dexto-nova or --provider openrouter).`,
                            ],
                            'This is ambiguous for --model inference. Please also pass --provider (e.g. --provider dexto-nova or --provider openrouter).'
                        );
                        safeExit('main', 1, 'ambiguous-model');
                    }

                    let provider: LLMProvider;
                    try {
                        provider = getProviderFromModel(opts.model);
                    } catch (err) {
                        const supported = `Supported models: ${getAllSupportedModels().join(', ')}`;
                        await printFailure(
                            `${(err as Error).message}`,
                            null,
                            [`❌ ${(err as Error).message}`, supported],
                            supported
                        );
                        safeExit('main', 1, 'invalid-model');
                    }

                    const apiKey = resolveApiKeyForProvider(provider);
                    if (!apiKey) {
                        const envVar = getPrimaryApiKeyEnvVar(provider);
                        await printFailure(
                            `Missing API key for provider '${provider}' - please set $${envVar}`,
                            null,
                            [
                                `❌ Missing API key for provider '${provider}' - please set $${envVar}`,
                            ]
                        );
                        safeExit('main', 1, 'missing-api-key');
                    }
                    opts.provider = provider;
                    opts.apiKey = apiKey;
                }

                try {
                    validateCliOptions(opts);
                } catch (err) {
                    handleCliOptionsError(err);
                }

                // ——— ENHANCED PREFERENCE-AWARE CONFIG LOADING ———
                let validatedConfig: ValidatedAgentConfig;
                let resolvedPath: string;
                let image: DextoImage;
                let imageName: string;

                // First run (no saved model choice, no --model): a provider key in the environment
                // or the Dexto sign-in starts the chat; otherwise point the person to `dexto login`.
                const firstRun =
                    !opts.model &&
                    !(opts.agent && isPath(opts.agent)) &&
                    (await (await import('./cli/utils/setup-utils.js')).requiresSetup());
                const hasProviderKey = LLM_PROVIDERS.some((provider) =>
                    resolveApiKeyForProvider(provider)?.trim()
                );
                let useDextoModels = false;
                if (firstRun && isDextoAuthEnabled() && !hasProviderKey) {
                    const { canUseDextoProvider } = await import('./cli/utils/dexto-setup.js');
                    if (!(await canUseDextoProvider())) {
                        await printSignInFirst();
                        safeExit('main', 1, 'sign-in-required');
                    }
                    useDextoModels = true;
                }

                try {
                    // Case 1: File path - skip all validation and setup
                    if (opts.agent && isPath(opts.agent)) {
                        resolvedPath = await resolveAgentPath(opts.agent);
                    }
                    // Cases 2 & 3: Default agent or registry agent
                    else {
                        // Early registry validation for named agents
                        if (opts.agent) {
                            // Load bundled registry to check if agent exists
                            try {
                                const bundledRegistryPath = resolveBundledScript(
                                    'agents/agent-registry.json'
                                );
                                const registryContent = readFileSync(bundledRegistryPath, 'utf-8');
                                const bundledRegistry = JSON.parse(registryContent);

                                // Check if agent exists in bundled registry
                                if (!(opts.agent in bundledRegistry.agents)) {
                                    const available = Object.keys(bundledRegistry.agents);
                                    const listed =
                                        available.length > 0
                                            ? `Available agents: ${available.join(', ')}`
                                            : 'No agents available in registry';
                                    await printFailure(
                                        `Agent '${opts.agent}' not found in registry`,
                                        null,
                                        [`❌ Agent '${opts.agent}' not found in registry`],
                                        listed
                                    );
                                    // Before Signal the list went to stdout; Signal shows it in the fault.
                                    if (process.env.DEXTO_PALETTE !== 'signal')
                                        console.log(`📋 ${listed}`);
                                    safeExit('main', 1, 'agent-not-in-registry');
                                    return;
                                }
                            } catch (error) {
                                logger.warn(
                                    `Could not validate agent against registry: ${error instanceof Error ? error.message : String(error)}`
                                );
                                // Continue anyway - resolver will handle it
                            }
                        }

                        // Resolve the configured agent after setup has been established for
                        // interactive startup. This keeps provider selection generic instead of
                        // letting bundled agent defaults decide first-run behavior.
                        resolvedPath = await resolveAgentPath(opts.agent);

                        if (opts.interactive !== false) {
                            const {
                                getBundledSyncTargetForAgentPath,
                                shouldPromptForSync,
                                syncBundledAgent,
                            } = await import('./cli/utils/bundled-agent-sync.js');
                            const syncTarget = getBundledSyncTargetForAgentPath(resolvedPath);

                            if (syncTarget && (await shouldPromptForSync(resolvedPath))) {
                                const shouldSync = await p.confirm({
                                    message: `Bundled agent updates available for '${syncTarget.agentId}'. Sync now?`,
                                    initialValue: true,
                                });

                                if (!p.isCancel(shouldSync) && shouldSync) {
                                    await syncBundledAgent(syncTarget.agentId);
                                }
                            }
                        }
                    }

                    // Load raw config and apply CLI overrides
                    const rawConfig = await loadAgentConfig(resolvedPath);
                    let mergedConfig = applyCLIOverrides(rawConfig, opts as CLIConfigOverrides);
                    printPermissionsModeDeprecation(mergedConfig);

                    // ——— PREFERENCE-AWARE CONFIG HANDLING ———
                    // User's LLM preferences from preferences.yml apply to ALL agents
                    // See feature-plans/auto-update.md section 8.11 - Three-Layer LLM Resolution
                    const agentId = opts.agent ?? 'coding-agent';
                    let preferences: Awaited<ReturnType<typeof loadGlobalPreferences>> | null =
                        null;
                    let hasCompletedSetup = false;

                    if (globalPreferencesExist()) {
                        try {
                            preferences = await loadGlobalPreferences();
                            hasCompletedSetup = preferences.setup.completed;
                        } catch {
                            // Preferences exist but couldn't load - continue without them
                            logger.debug('Could not load preferences, continuing without them');
                        }
                    }

                    // Check if user is configured for Dexto credits but not authenticated
                    // This can happen if user logged out after setting up with Dexto
                    // Now that preferences apply to ALL agents, we check for any agent
                    // Only run this check when Dexto auth feature is enabled. An explicit --model
                    // (with that provider's key in the environment) starts without the sign-in.
                    if (isDextoAuthEnabled() && !opts.model) {
                        const { checkDextoAuthState } = await import(
                            './cli/utils/dexto-auth-check.js'
                        );
                        const authCheck = await checkDextoAuthState(
                            opts.interactive !== false,
                            agentId
                        );

                        if (!authCheck.shouldContinue) {
                            if (authCheck.action === 'login') {
                                const { canUseDextoProvider, signInForDextoModels } = await import(
                                    './cli/utils/dexto-setup.js'
                                );
                                await signInForDextoModels();
                                if (!(await canUseDextoProvider())) {
                                    await printFailure(
                                        "Signed in, but Dexto models can't run yet: allow spending credits when asked",
                                        'dexto login',
                                        [
                                            "\n❌ Signed in, but Dexto models can't run yet: allow spending credits when asked, or set a provider key to use a different provider.\n",
                                        ]
                                    );
                                    safeExit('main', 1, 'dexto-models-not-ready');
                                }
                                // After login, continue with startup (preferences unchanged, now authenticated)
                            } else {
                                // User cancelled
                                safeExit('main', 0, 'dexto-auth-check-cancelled');
                            }
                        }
                    }

                    // Check for pending API key setup (user skipped during initial setup)
                    // Since preferences now apply to ALL agents, this check runs for any agent
                    if (preferences?.setup?.apiKeyPending && opts.interactive !== false) {
                        // Check if API key is still missing (user may have set it manually)
                        const configuredApiKey = resolveApiKeyForProvider(preferences.llm.provider);
                        if (!configuredApiKey) {
                            const { promptForPendingApiKey } = await import(
                                './cli/utils/api-key-setup.js'
                            );
                            const { updateGlobalPreferences } = await import(
                                '@dexto/agent-management'
                            );

                            const result = await promptForPendingApiKey(
                                preferences.llm.provider,
                                preferences.llm.model
                            );

                            if (result.action === 'cancel') {
                                safeExit('main', 0, 'pending-api-key-cancelled');
                            }

                            if (result.action === 'setup' && result.apiKey) {
                                // API key was configured - update preferences to clear pending flag
                                await updateGlobalPreferences({
                                    setup: { apiKeyPending: false },
                                });
                                // Update the merged config with the new API key
                                mergedConfig.llm.apiKey = result.apiKey;
                                logger.debug('API key configured, pending flag cleared');
                            }
                            // If 'skip', continue without API key (user chose to proceed)
                        } else {
                            // API key exists (user set it manually) - clear the pending flag
                            const { updateGlobalPreferences } = await import(
                                '@dexto/agent-management'
                            );
                            await updateGlobalPreferences({
                                setup: { apiKeyPending: false },
                            });
                            logger.debug('API key found in environment, cleared pending flag');
                        }
                    }

                    // Apply user's LLM preferences to ALL agents (not just the default)
                    // See feature-plans/auto-update.md section 8.11 - Three-Layer LLM Resolution:
                    //   local.llm ?? preferences.llm ?? bundled.llm
                    // The preferences.llm acts as a "global .local.yml" for LLM settings
                    mergedConfig = applyStartupLLMFallback(mergedConfig, {
                        hasCompletedSetup,
                        hasExplicitProviderOverride: Boolean(opts.provider),
                        hasExplicitModelOverride: Boolean(opts.model),
                        hasExplicitApiKeyOverride: Boolean(opts.apiKey),
                    });

                    // An explicit --model wins over the saved model choice.
                    if (
                        hasCompletedSetup &&
                        !opts.model &&
                        preferences?.llm?.provider &&
                        preferences?.llm?.model
                    ) {
                        mergedConfig = applyUserPreferences(mergedConfig, preferences);
                        logger.debug(`Applied user preferences to ${agentId}`, {
                            provider: preferences.llm.provider,
                            model: preferences.llm.model,
                        });
                    }

                    // Signed in with no saved model choice: start on the model 1.x setup recommended.
                    if (useDextoModels) {
                        mergedConfig.llm.provider = 'dexto-nova';
                        mergedConfig.llm.model = FIRST_RUN_DEXTO_MODEL;
                        mergedConfig.llm.apiKey = '$DEXTO_API_KEY';
                        delete mergedConfig.llm.baseURL;
                    }

                    // 1.x setup saved preferences on the first run, and /model and /sounds update
                    // that file, so save the model this chat starts on. Only an env-var reference
                    // to the key is stored, never the key.
                    if (firstRun && (useDextoModels || hasProviderKey)) {
                        const { provider, model } = mergedConfig.llm;
                        const apiKeyVar = useDextoModels
                            ? 'DEXTO_API_KEY'
                            : resolveApiKeyForProvider(provider)
                              ? getPrimaryApiKeyEnvVar(provider)
                              : undefined;
                        await saveGlobalPreferences(
                            createInitialPreferences({
                                provider,
                                model,
                                ...(apiKeyVar === undefined ? {} : { apiKeyVar }),
                            })
                        );
                    }

                    // Clean up null values from config (can happen from YAML files with explicit nulls)
                    // This prevents "Expected string, received null" errors for optional fields
                    const cleanedConfig = cleanNullValues(mergedConfig);

                    // Load image first to apply defaults and resolve DI services
                    // Priority: Agent config > Environment variable > Default
                    imageName =
                        cleanedConfig.image || // image field in agent config
                        process.env.DEXTO_IMAGE || // DEXTO_IMAGE env var
                        '@dexto/image-local'; // Default for convenience

                    try {
                        image = await loadImage(imageName);
                        logger.debug(`Loaded image: ${imageName}`);
                    } catch (err) {
                        if (err instanceof Error) logger.debug(`Image load error: ${err.message}`);
                        await printFailure(`Failed to load image '${imageName}'`, null, [
                            `❌ Failed to load image '${imageName}'`,
                            ...(err instanceof Error ? [err.message] : []),
                        ]);
                        safeExit('main', 1, 'image-load-failed');
                    }

                    const configWithImageDefaults = applyImageDefaults(
                        cleanedConfig,
                        image.defaults
                    );

                    // Enrich config with per-agent paths BEFORE validation
                    // Enrichment adds filesystem paths to storage (schema has in-memory defaults)
                    // Interactive CLI: only log to file (console would interfere with chat UI)
                    const enrichedConfig = enrichAgentConfig(
                        configWithImageDefaults,
                        resolvedPath,
                        {
                            isInteractiveCli: true,
                            logLevel: 'info', // CLI uses info-level logging for visibility
                            workspaceRoot,
                        }
                    );
                    // Signed in: the session gets the Dexto MCP's tools beside the person's own servers.
                    enrichedConfig.mcpServers = dextoMcp.withDextoMcpServer(
                        enrichedConfig.mcpServers,
                        await dextoMcp.dextoMcpServer(dextoGateway.defaultDextoGatewayOptions())
                    );

                    // Validate enriched config + preflight credentials; the interactive CLI warns
                    // and continues when credentials are missing.
                    const validationResult = await validateAgentConfig(
                        enrichedConfig,
                        opts.interactive !== false,
                        {
                            credentialPolicy: 'warn',
                            agentPath: resolvedPath,
                        }
                    );

                    if (validationResult.success && validationResult.config) {
                        validatedConfig = validationResult.config;
                    } else if (validationResult.skipped) {
                        // User chose to continue despite validation errors
                        // SAFETY: This cast is intentionally unsafe - it's an escape hatch for users
                        // when validation is overly strict or incorrect. Runtime errors will surface
                        // if the config truly doesn't work. Future: explicit `allowUnvalidated` mode.
                        logger.warn(
                            'Starting with validation warnings - some features may not work'
                        );
                        validatedConfig = enrichedConfig as ValidatedAgentConfig;
                    } else {
                        // Validation failed and user didn't skip - show next steps and exit
                        safeExit('main', 1, 'config-validation-failed');
                    }

                    // Validate that if config specifies an image, it matches what was loaded
                    // Note: Image was already loaded earlier before enrichment
                    if (validatedConfig.image && validatedConfig.image !== imageName) {
                        await printFailure(
                            `Config specifies image '${validatedConfig.image}' but '${imageName}' was loaded instead`,
                            null,
                            [
                                `❌ Config specifies image '${validatedConfig.image}' but '${imageName}' was loaded instead`,
                                `💡 Either remove 'image' from config or ensure it matches the loaded image`,
                            ]
                        );
                        safeExit('main', 1, 'image-mismatch');
                    }
                } catch (err) {
                    if (err instanceof ExitSignal) throw err;
                    // Config loading failed completely
                    await printFailure(`Failed to load configuration: ${err}`, null, [
                        `❌ Failed to load configuration: ${err}`,
                    ]);
                    safeExit('main', 1, 'config-load-failed');
                }

                // ——— CREATE AGENT ———
                let agent: DextoAgent;
                try {
                    // Apply --strict flag to all server configs
                    if (opts.strict && validatedConfig.mcpServers) {
                        for (const [_serverName, serverConfig] of Object.entries(
                            validatedConfig.mcpServers
                        )) {
                            // All server config types have connectionMode field
                            serverConfig.connectionMode = 'strict';
                        }
                    }

                    // Config is already enriched and validated - ready for agent creation
                    // DextoAgent will parse/validate again (parse-twice pattern)
                    const { createFileSessionLoggerFactory } = await import(
                        './utils/session-logger-factory.js'
                    );
                    const sessionLoggerFactory = createFileSessionLoggerFactory();

                    // The Dexto MCP authorizes with the sign-in; other servers use their own OAuth.
                    const mcpAuthProviderFactory = dextoMcp.withDextoMcpAuth(
                        (await import('./cli/mcp/oauth-factory.js')).createMcpAuthProviderFactory({
                            logger,
                        }),
                        dextoGateway.defaultDextoGatewayOptions()
                    );

                    const services = await resolveServicesFromConfig(validatedConfig, image, {
                        workspaceRoot,
                    });
                    registerConfiguredSkillPrompts(services.skills, validatedConfig.prompts);
                    agent = new DextoAgent(
                        toDextoAgentOptions({
                            config: validatedConfig,
                            services,
                            image,
                            hostContext: { workspaceRoot },
                            overrides: {
                                sessionLoggerFactory,
                                mcpAuthProviderFactory,
                                authResolver: createModelAuthResolver(),
                            },
                        })
                    );
                } catch (err) {
                    if (err instanceof ExitSignal) throw err;
                    // Ensure config errors are shown to user, not hidden in logs
                    await printFailure(`Configuration Error: ${(err as Error).message}`, null, [
                        `❌ Configuration Error: ${(err as Error).message}`,
                    ]);
                    safeExit('main', 1, 'config-error');
                }

                const { runCliMode } = await import('./cli/modes/cli.js');
                try {
                    await runCliMode({
                        agent,
                        opts: {
                            resume: opts.resume,
                            continue: opts.continue,
                            bypassPermissions: opts.bypassPermissions,
                        },
                        workspaceRoot,
                        validatedConfig,
                        resolvedPath,
                        initialPrompt,
                        getVersionCheckResult,
                    });
                } catch (err) {
                    if (err instanceof ExitSignal) throw err;
                    const message = err instanceof Error ? err.message : String(err);
                    console.error(`❌ Failed to start the interactive CLI: ${message}`);
                    safeExit('main', 1, 'mode-startup-failed');
                }
            },
            { timeoutMs: 0 }
        )
    );

// 14) PARSE & EXECUTE
routeUsageErrors(program, jsonOutput);
// `dexto [command…] --help --json`: a command's help as JSON, for agents.
const jsonHelpFor = jsonHelpCommand(program, process.argv.slice(2));
// Internal inventory entry point for the repository build check.
if (process.argv[2] === 'site') {
    void withAnalytics('site', async () => {
        await printFailure("Unknown command 'site'.", 'dexto publish --help', [
            "Unknown command 'site'. To publish a Site, run: dexto publish --help",
        ]);
        safeExit('site', 2, 'unknown-command');
    })();
} else if (process.argv.slice(2).length === 1 && process.argv[2] === '--audit-agent-cli') {
    const [{ auditProgram }, { cloudCommands }] = await Promise.all([
        import('./cli/agent-audit.js'),
        import('./cli/cloud/host.js'),
    ]);
    const commands = cloudCommands('', async () => {
        throw new Error('Audit cannot sign in');
    });
    process.stdout.write(`${JSON.stringify(auditProgram(program, commands), null, 2)}\n`);
} else if (jsonHelpFor !== null)
    process.stdout.write(`${JSON.stringify(helpJson(jsonHelpFor), null, 2)}\n`);
else program.parseAsync(process.argv);

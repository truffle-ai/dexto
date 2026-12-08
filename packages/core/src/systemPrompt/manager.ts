import type { ValidatedSystemPromptConfig, ValidatedContributorConfig } from './schemas.js';
import { StaticContributor, FileContributor, MemoryContributor } from './contributors.js';
import { getPromptGenerator } from './registry.js';
import type { MemoryManager, ValidatedMemoriesConfig } from '../memory/index.js';

import type { SystemPromptContributor, DynamicContributorContext } from './types.js';
import { DynamicContributor } from './contributors.js';
import type { Logger } from '../logger/v2/types.js';
import { DextoLogComponent } from '../logger/v2/types.js';
import { SystemPromptError } from './errors.js';

/**
 * SystemPromptManager orchestrates registration, loading, and composition
 * of both static and dynamic system-prompt contributors.
 */
export class SystemPromptManager {
    private contributors: SystemPromptContributor[];
    /** Ids of contributors rendered in a message after the history (see `placement`). */
    private afterHistoryIds: Set<string>;
    private memoryManager: MemoryManager;
    private logger: Logger;

    constructor(
        config: ValidatedSystemPromptConfig,
        memoryManager: MemoryManager,
        memoriesConfig: ValidatedMemoriesConfig | undefined,
        logger: Logger
    ) {
        this.memoryManager = memoryManager;
        this.logger = logger.createChild(DextoLogComponent.SYSTEM_PROMPT);

        // Filter enabled contributors and create contributor instances
        const configured = config.contributors;
        const enabledContributors = configured.filter((c) => c.enabled !== false);

        const contributors: SystemPromptContributor[] = enabledContributors.map((config) =>
            this.createContributor(config)
        );
        this.afterHistoryIds = new Set(
            enabledContributors
                .filter((config) => config.placement === 'after-history')
                .map((config) => config.id)
        );

        // Add memory contributor if enabled via top-level memories config
        if (memoriesConfig?.enabled) {
            this.logger.debug(
                `[SystemPromptManager] Creating MemoryContributor with options: ${JSON.stringify(memoriesConfig)}`
            );
            contributors.push(
                new MemoryContributor(
                    'memories',
                    memoriesConfig.priority,
                    this.memoryManager,
                    {
                        includeTimestamps: memoriesConfig.includeTimestamps,
                        includeTags: memoriesConfig.includeTags,
                        limit: memoriesConfig.limit,
                        pinnedOnly: memoriesConfig.pinnedOnly,
                    },
                    this.logger
                )
            );
        }

        this.contributors = contributors.sort((a, b) => a.priority - b.priority); // Lower priority number = higher priority
    }

    private createContributor(config: ValidatedContributorConfig): SystemPromptContributor {
        switch (config.type) {
            case 'static':
                return new StaticContributor(config.id, config.priority, config.content);

            case 'dynamic': {
                const promptGenerator = getPromptGenerator(config.source);
                if (!promptGenerator) {
                    throw SystemPromptError.unknownContributorSource(config.source);
                }
                return new DynamicContributor(config.id, config.priority, promptGenerator);
            }

            case 'file': {
                this.logger.debug(
                    `[SystemPromptManager] Creating FileContributor "${config.id}" with files: ${JSON.stringify(config.files)}`
                );
                return new FileContributor(
                    config.id,
                    config.priority,
                    config.files,
                    config.options,
                    this.logger
                );
            }

            default: {
                // Exhaustive check - TypeScript will error if we miss a case
                const _exhaustive: never = config;
                throw SystemPromptError.invalidContributorConfig(_exhaustive);
            }
        }
    }

    /**
     * Build the full system prompt by invoking each contributor and concatenating.
     */
    async build(ctx: DynamicContributorContext): Promise<string> {
        const sessionContributors =
            ctx.session?.systemPromptContributors?.map(
                (contributor) =>
                    new StaticContributor(contributor.id, contributor.priority, contributor.content)
            ) ?? [];
        const contributors = [
            ...this.contributors.filter((contributor) => !this.afterHistoryIds.has(contributor.id)),
            ...sessionContributors,
        ].sort((a, b) => a.priority - b.priority);
        return this.render(contributors, ctx);
    }

    /**
     * Build the content that goes in a message after the conversation history: contributors with
     * `placement: 'after-history'`, in priority order. Empty when there are none.
     */
    async buildAfterHistory(ctx: DynamicContributorContext): Promise<string> {
        return this.render(
            this.contributors.filter((contributor) => this.afterHistoryIds.has(contributor.id)),
            ctx
        );
    }

    private async render(
        contributors: SystemPromptContributor[],
        ctx: DynamicContributorContext
    ): Promise<string> {
        const parts = await Promise.all(
            contributors.map(async (contributor) => {
                const content = await contributor.getContent(ctx);
                this.logger.debug(
                    `[SystemPrompt] Contributor "${contributor.id}" provided content: ${content.substring(0, 50)}${content.length > 50 ? '...' : ''}`
                );
                return content;
            })
        );
        return parts.join('\n');
    }

    /**
     * Expose current list of contributors (for inspection or testing).
     */
    getContributors(): SystemPromptContributor[] {
        return this.contributors;
    }

    /**
     * Add a contributor dynamically after construction.
     * The contributor will be inserted in priority order.
     */
    addContributor(contributor: SystemPromptContributor): void {
        this.contributors.push(contributor);
        this.contributors.sort((a, b) => a.priority - b.priority);
        this.logger.debug(
            `Added contributor: ${contributor.id} (priority: ${contributor.priority})`
        );
    }

    /**
     * Remove a contributor by ID.
     * Returns true if removed, false if not found.
     */
    removeContributor(id: string): boolean {
        const index = this.contributors.findIndex((c) => c.id === id);
        if (index === -1) return false;
        this.contributors.splice(index, 1);
        // A contributor added later under this id goes in the system prompt.
        this.afterHistoryIds.delete(id);
        this.logger.debug(`Removed contributor: ${id}`);
        return true;
    }
}

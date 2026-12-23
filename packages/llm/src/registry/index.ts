/**
 * LLM Model Registry
 *
 * TODO: maxOutputTokens - Currently we rely on @ai-sdk/anthropic (and other provider SDKs)
 * to set appropriate maxOutputTokens defaults per model. As of v2.0.56, @ai-sdk/anthropic
 * has getModelCapabilities() which sets correct limits (e.g., 64000 for claude-haiku-4-5).
 *
 * If we need finer control or want to support models before the SDK does, we could:
 * 1. Add maxOutputTokens to ModelInfo interface
 * 2. Create getMaxOutputTokensForModel() / getEffectiveMaxOutputTokens() helpers
 * 3. Pass explicit maxOutputTokens in TurnExecutor when config doesn't specify one
 *
 * For now, keeping SDK dependency is simpler and auto-updates with SDK releases.
 */

import {
    LLM_PROVIDERS,
    SUPPORTED_FILE_TYPES,
    type LLMProvider,
    type SupportedFileType,
    type TokenUsage,
} from '../types.js';
import {
    MODELS_BY_PROVIDER,
    MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER,
} from './models.generated.js';
import { MANUAL_MODELS_BY_PROVIDER } from './models.manual.js';
import type { ReasoningProfile } from '../reasoning/profiles/shared.js';

export interface LlmCatalogLogger {
    debug(message: string): void;
    warn(message: string): void;
    error(message: string): void;
}

export type LlmCatalogErrorCode = 'MODEL_UNKNOWN' | 'REGISTRY_INVALID';

export class LlmCatalogError extends Error {
    readonly code: LlmCatalogErrorCode;

    constructor(code: LlmCatalogErrorCode, message: string) {
        super(message);
        this.name = 'LlmCatalogError';
        this.code = code;
    }
}

function unknownModel(provider: LLMProvider, model: string): LlmCatalogError {
    return new LlmCatalogError(
        'MODEL_UNKNOWN',
        `Unknown model '${model}' for provider '${provider}'`
    );
}

function modelProviderUnknown(model: string): LlmCatalogError {
    return new LlmCatalogError('MODEL_UNKNOWN', `Could not infer provider for model '${model}'`);
}

const MODEL_PRICING_FIELDS = [
    'inputPerM',
    'outputPerM',
    'cacheReadPerM',
    'cacheWritePerM',
    'reasoningPerM',
    'inputAudioPerM',
    'outputAudioPerM',
] as const;

const LONG_CONTEXT_PRICING_FIELDS = [
    'inputTokensAbove',
    'inputPerM',
    'outputPerM',
    'cacheReadPerM',
    'cacheWritePerM',
] as const;

const MODEL_BOOLEAN_FIELDS = [
    'default',
    'reasoning',
    'supportsTemperature',
    'supportsInterleaved',
    'supportsToolCall',
] as const;
const MODEL_STRING_FIELDS = ['displayName', 'releaseDate', 'status'] as const;
const MODEL_MODALITIES = ['text', 'audio', 'image', 'video', 'pdf'] as const;

function getNormalizedModelIdForLookup(model: string): string {
    const stripped = stripBedrockRegionPrefix(model);
    return stripped.toLowerCase();
}

function mergeModels(base: ModelInfo[], extra: ModelInfo[] | undefined): ModelInfo[] {
    if (!extra || extra.length === 0) return base;

    const merged = [...base];
    const indexByName = new Map<string, number>();
    for (let i = 0; i < merged.length; i++) {
        indexByName.set(merged[i]!.name.toLowerCase(), i);
    }

    for (const m of extra) {
        const key = m.name.toLowerCase();
        const existingIndex = indexByName.get(key);
        if (existingIndex != null) {
            merged[existingIndex] = m;
        } else {
            indexByName.set(key, merged.length);
            merged.push(m);
        }
    }

    return merged;
}

/**
 * Pricing metadata for a model (USD per 1M tokens).
 * Optional; when omitted, pricing is unknown.
 */
export interface ModelPricing {
    inputPerM: number;
    outputPerM: number;
    cacheReadPerM?: number;
    cacheWritePerM?: number;
    reasoningPerM?: number;
    inputAudioPerM?: number;
    outputAudioPerM?: number;
    contextOver200kPerM?: {
        inputTokensAbove?: number;
        inputPerM: number;
        outputPerM: number;
        cacheReadPerM?: number;
        cacheWritePerM?: number;
    };
    currency?: 'USD';
    unit?: 'per_million_tokens';
}

export interface TokenUsageCostBreakdown {
    inputUsd: number;
    outputUsd: number;
    reasoningUsd: number;
    cacheReadUsd: number;
    cacheWriteUsd: number;
    totalUsd: number;
}

export type ModelModality = 'text' | 'audio' | 'image' | 'video' | 'pdf';

export interface ModelModalities {
    input: ModelModality[];
    output: ModelModality[];
}

export interface ModelProviderMetadata {
    npm?: string;
    api?: string;
}

export interface ModelInterleavedMetadata {
    field?: string;
    [key: string]: unknown;
}

export interface ModelInfo {
    name: string;
    maxInputTokens: number;
    default?: boolean;
    supportedFileTypes: SupportedFileType[]; // Required - every model must explicitly specify file support
    displayName?: string;
    /**
     * models.dev capability hints (optional).
     * - reasoning: model is marketed/flagged as a "reasoning" model / supports explicit reasoning mode.
     * - supportsTemperature: model supports a temperature parameter (some reasoning models don't).
     * - supportsInterleaved: model supports interleaved reasoning/content streaming paradigms.
     */
    reasoning?: boolean;
    supportsTemperature?: boolean;
    supportsInterleaved?: boolean;
    releaseDate?: string;
    supportsToolCall?: boolean;
    status?: string;
    modalities?: ModelModalities;
    providerMetadata?: ModelProviderMetadata;
    interleaved?: true | ModelInterleavedMetadata;
    // Pricing metadata (USD per 1M tokens). Optional; when omitted, pricing is unknown.
    pricing?: ModelPricing;
}

export interface ModelsDevProviderMetadata {
    env: string[];
    npm?: string;
    api?: string;
    doc?: string;
}

// Central list of supported file type identifiers used across server/UI
// Re-exported constants are defined in types.ts for single source of truth
// (imported above): LLM_PROVIDERS, SUPPORTED_FILE_TYPES

// Central MIME type to file type mapping
export const MIME_TYPE_TO_FILE_TYPE: Record<string, SupportedFileType> = {
    'application/pdf': 'pdf',
    'audio/mp3': 'audio',
    'audio/mpeg': 'audio',
    'audio/wav': 'audio',
    'audio/x-wav': 'audio',
    'audio/wave': 'audio',
    'audio/webm': 'audio',
    'audio/ogg': 'audio',
    'audio/m4a': 'audio',
    'audio/aac': 'audio',
    'video/mp4': 'video',
    'video/webm': 'video',
    'video/ogg': 'video',
    'video/quicktime': 'video',
    'video/x-msvideo': 'video',
    'video/x-matroska': 'video',
    // Common image MIME types
    'image/jpeg': 'image',
    'image/jpg': 'image',
    'image/png': 'image',
    'image/webp': 'image',
    'image/gif': 'image',
    // Common document, presentation, and spreadsheet MIME types
    'text/plain': 'document',
    'text/markdown': 'document',
    'text/html': 'document',
    'text/xml': 'document',
    'text/csv': 'document',
    'text/tab-separated-values': 'document',
    'application/json': 'document',
    'application/xml': 'document',
    'application/msword': 'document',
    'application/rtf': 'document',
    'text/rtf': 'document',
    'application/vnd.oasis.opendocument.text': 'document',
    'application/vnd.ms-powerpoint': 'document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'document',
    'application/vnd.ms-excel': 'document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'document',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
};

const GENERIC_UPLOAD_FILE_TYPES: SupportedFileType[] = [
    'pdf',
    'image',
    'audio',
    'video',
    'document',
];

// Helper function to get array of allowed MIME types
export function getAllowedMimeTypes(): string[] {
    return Object.keys(MIME_TYPE_TO_FILE_TYPE);
}

export interface ProviderInfo {
    models: ModelInfo[];
    baseURLSupport: 'none' | 'optional' | 'required'; // Cleaner single field
    supportedFileTypes: SupportedFileType[]; // Provider-level default, used when model doesn't specify
    supportsCustomModels?: boolean; // Allow arbitrary model IDs beyond fixed list
    modelsDev?: ModelsDevProviderMetadata;
    /**
     * When true, this provider can access all models from all other providers in the registry.
     * Used for gateway providers like 'dexto-nova' that route to multiple upstream providers.
     * Model names are transformed to the gateway's format (e.g., 'gpt-5-mini' → 'openai/gpt-5-mini').
     */
    supportsAllRegistryModels?: boolean;
}

export interface ModelLookup {
    providerId: LLMProvider;
    modelId: string;
    model: ModelInfo;
}

export interface GatewayOrigin {
    providerId: LLMProvider;
    modelId: string;
}

export interface ModelCapabilities {
    maxInputTokens: number;
    reasoning: boolean;
    supportedFileTypes: SupportedFileType[];
    supportsInterleaved: boolean;
    supportsTemperature: boolean;
    supportsToolCall: boolean;
    modalities?: ModelModalities;
}

/** Fallback when we cannot determine the model's input-token limit */
export const DEFAULT_MAX_INPUT_TOKENS = 128000;

interface EffectiveMaxInputTokensConfig {
    provider: LLMProvider;
    model: string;
    baseURL?: string;
    maxInputTokens?: number;
}

// Use imported constant LLM_PROVIDERS

/**
 * LLM Model Registry - Single Source of Truth for Supported models and their capabilities
 *
 * IMPORTANT: supportedFileTypes is the SINGLE SOURCE OF TRUTH for file upload capabilities:
 * - Empty array [] = Model does NOT support file uploads (UI will hide all attach buttons)
 * - Specific types ['image', 'pdf'] = Model supports ONLY those file types
 * - DO NOT use empty arrays as "unknown" - research the model's actual capabilities
 * - The web UI directly reflects these capabilities without fallback logic
 */
export const LLM_REGISTRY: Record<LLMProvider, ProviderInfo> = {
    openai: {
        models: mergeModels(MODELS_BY_PROVIDER.openai, MANUAL_MODELS_BY_PROVIDER.openai),
        baseURLSupport: 'none',
        supportedFileTypes: [], // No defaults - models must explicitly specify support
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.openai,
    },
    'openai-compatible': {
        models: [], // Empty - accepts any model name for custom endpoints
        baseURLSupport: 'required',
        supportedFileTypes: GENERIC_UPLOAD_FILE_TYPES, // Allow all generic file categories for custom endpoints
        supportsCustomModels: true,
    },
    anthropic: {
        models: MODELS_BY_PROVIDER.anthropic,
        baseURLSupport: 'none',
        supportedFileTypes: [], // No defaults - models must explicitly specify support
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.anthropic,
    },
    google: {
        models: MODELS_BY_PROVIDER.google,
        baseURLSupport: 'none',
        supportedFileTypes: [], // No defaults - models must explicitly specify support
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.google,
    },
    // https://console.groq.com/docs/models
    groq: {
        models: MODELS_BY_PROVIDER.groq,
        baseURLSupport: 'none',
        supportedFileTypes: [], // Groq currently doesn't support file uploads
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.groq,
    },
    // https://docs.x.ai/docs/models
    // Note: XAI API only supports image uploads (JPG/PNG up to 20MB), not PDFs
    xai: {
        models: MODELS_BY_PROVIDER.xai,
        baseURLSupport: 'none',
        supportedFileTypes: [], // No defaults - models must explicitly specify support
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.xai,
    },
    // https://docs.cohere.com/reference/models
    cohere: {
        models: MODELS_BY_PROVIDER.cohere,
        baseURLSupport: 'none',
        supportedFileTypes: [], // No defaults - models must explicitly specify support
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.cohere,
    },
    // https://platform.minimax.io/docs/api-reference/text-openai-api
    // MiniMax provides an OpenAI-compatible endpoint at https://api.minimax.chat/v1
    minimax: {
        models: mergeModels(MODELS_BY_PROVIDER.minimax, MANUAL_MODELS_BY_PROVIDER.minimax),
        baseURLSupport: 'none',
        supportedFileTypes: [], // No defaults - models must explicitly specify support
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.minimax,
    },
    // https://open.bigmodel.cn/dev/api/normal-model/glm-4
    // GLM (Zhipu AI) provides an OpenAI-compatible endpoint
    glm: {
        models: MODELS_BY_PROVIDER.glm,
        baseURLSupport: 'none',
        supportedFileTypes: [], // No defaults - models must explicitly specify support
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.glm,
    },
    // https://openrouter.ai/docs
    // OpenRouter is a unified API gateway providing access to 100+ models from various providers.
    // Model validation is handled dynamically via openrouter-model-registry.ts
    openrouter: {
        models: MODELS_BY_PROVIDER.openrouter,
        baseURLSupport: 'none', // Fixed endpoint - baseURL auto-injected in resolver, no user override allowed
        supportedFileTypes: GENERIC_UPLOAD_FILE_TYPES, // Allow all generic file categories - user assumes responsibility
        supportsCustomModels: true,
        supportsAllRegistryModels: true, // Can serve models from all other providers
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.openrouter,
    },
    // https://docs.litellm.ai/
    // LiteLLM is an OpenAI-compatible proxy that unifies 100+ LLM providers.
    // User must host their own LiteLLM proxy and provide the baseURL.
    litellm: {
        models: [],
        baseURLSupport: 'required',
        supportedFileTypes: GENERIC_UPLOAD_FILE_TYPES,
        supportsCustomModels: true,
    },
    // https://glama.ai/
    // Glama is an OpenAI-compatible gateway providing unified access to multiple LLM providers.
    // Fixed endpoint: https://glama.ai/api/gateway/openai/v1
    glama: {
        models: [],
        baseURLSupport: 'none',
        supportedFileTypes: GENERIC_UPLOAD_FILE_TYPES,
        supportsCustomModels: true,
    },
    // https://cloud.google.com/vertex-ai
    vertex: {
        models: MODELS_BY_PROVIDER.vertex,
        baseURLSupport: 'none',
        supportedFileTypes: [], // No defaults - models must explicitly specify support
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.vertex,
    },
    // https://docs.aws.amazon.com/bedrock/latest/userguide/models.html
    bedrock: {
        models: MODELS_BY_PROVIDER.bedrock,
        baseURLSupport: 'none',
        supportedFileTypes: [], // No defaults - models must explicitly specify support
        supportsCustomModels: true,
        modelsDev: MODELS_DEV_PROVIDER_METADATA_BY_PROVIDER.bedrock,
    },
    // Native local model execution via node-llama-cpp
    local: {
        models: [], // Populated dynamically from local model registry
        baseURLSupport: 'none',
        supportedFileTypes: ['image'],
        supportsCustomModels: true,
    },
    // Ollama server integration
    ollama: {
        models: [], // Populated dynamically from Ollama API
        baseURLSupport: 'optional',
        supportedFileTypes: ['image'],
        supportsCustomModels: true,
    },
    // Dexto Gateway - OpenAI-compatible proxy through app.dexto.ai/v1
    // Routes to OpenRouter with per-request billing (balance decrement)
    // Requires DEXTO_API_KEY from dexto login
    //
    // Model IDs are in OpenRouter format (e.g., 'anthropic/claude-sonnet-4.5')
    'dexto-nova': {
        models: MODELS_BY_PROVIDER['dexto-nova'],
        baseURLSupport: 'optional',
        supportedFileTypes: GENERIC_UPLOAD_FILE_TYPES,
        supportsCustomModels: true,
        supportsAllRegistryModels: true,
    },
};

/**
 * Host-owned reasoning profile lookup. When a registry has one, its answer replaces the built-in
 * reasoning rules for every provider, including OpenRouter-style gateways.
 */
export type ReasoningProfileResolver = (provider: LLMProvider, model: string) => ReasoningProfile;

export interface ModelRegistryOptions {
    getReasoningProfile?: ReasoningProfileResolver;
}

export class ModelRegistry {
    #providers: Record<LLMProvider, ProviderInfo>;
    readonly getReasoningProfile: ReasoningProfileResolver | undefined;

    constructor(providers: Record<LLMProvider, ProviderInfo>, options: ModelRegistryOptions = {}) {
        validateRegistryProviders(providers);
        this.#providers = cloneRegistryProviders(providers);
        this.getReasoningProfile = options.getReasoningProfile;
    }

    /**
     * Replaces the active provider snapshot after validating and cloning it.
     *
     * Hosts that refresh the bundled registry can update the shared default instance without
     * exposing mutable provider records to consumers that already hold a ModelRegistry reference.
     */
    replaceProviders(providers: Record<LLMProvider, ProviderInfo>): void {
        validateRegistryProviders(providers);
        this.#providers = cloneRegistryProviders(providers);
    }

    getProvider(provider: LLMProvider): ProviderInfo {
        return cloneProviderInfo(this.#providers[provider]);
    }

    getModel(provider: LLMProvider, model: string): ModelInfo | null {
        const modelInfo = findModelInfoInRegistry(this.#providers, provider, model);
        return modelInfo === null ? null : cloneModelInfo(modelInfo);
    }

    getModelCapabilities(provider: LLMProvider, model: string): ModelCapabilities | null {
        const modelInfo = this.getModel(provider, model);
        if (modelInfo === null) return null;

        return {
            maxInputTokens: modelInfo.maxInputTokens,
            reasoning: modelInfo.reasoning === true,
            supportedFileTypes: [...modelInfo.supportedFileTypes],
            supportsInterleaved: modelInfo.supportsInterleaved === true,
            supportsTemperature: modelInfo.supportsTemperature === true,
            supportsToolCall: modelInfo.supportsToolCall === true,
            ...(modelInfo.modalities
                ? {
                      modalities: {
                          input: [...modelInfo.modalities.input],
                          output: [...modelInfo.modalities.output],
                      },
                  }
                : {}),
        };
    }

    getSupportedModels(provider: LLMProvider): string[] {
        return this.#providers[provider].models.map((model) => model.name);
    }

    getDefaultModelForProvider(provider: LLMProvider): string | null {
        const models = this.#providers[provider].models;
        const explicit = models.find((model) => model.default)?.name;
        if (explicit) return explicit;
        if (models.length === 0) return null;

        return (
            [...models].sort((left, right) => left.name.localeCompare(right.name))[0]?.name ?? null
        );
    }

    getMaxInputTokensForModel(
        provider: LLMProvider,
        model: string,
        logger?: LlmCatalogLogger
    ): number {
        const modelInfo = findModelInfoInRegistry(this.#providers, provider, model);
        if (!modelInfo) {
            const supportedModels = this.getSupportedModels(provider).join(', ');
            logger?.error(
                `Model '${model}' not found for provider '${provider}' in LLM registry. Supported models: ${supportedModels}`
            );
            throw unknownModel(provider, model);
        }

        logger?.debug(`Found max tokens for ${provider}/${model}: ${modelInfo.maxInputTokens}`);
        return modelInfo.maxInputTokens;
    }

    getModelPricing(provider: LLMProvider, model: string): ModelPricing | undefined {
        if (this.acceptsAnyModel(provider)) return undefined;
        const modelInfo = findModelInfoInRegistry(this.#providers, provider, model);
        return modelInfo?.pricing ? cloneModelInfo(modelInfo).pricing : undefined;
    }

    isReasoningCapableModel(model: string, provider?: LLMProvider): boolean {
        const registryProvider = (() => {
            if (model.includes('/')) return 'openrouter';
            if (provider) return provider;
            try {
                return this.getProviderFromModel(model);
            } catch {
                return undefined;
            }
        })();

        if (registryProvider) {
            const modelInfo = findModelInfoInRegistry(this.#providers, registryProvider, model);
            if (modelInfo?.reasoning === true) return true;
            if (modelInfo?.reasoning === false) return false;
        }

        const modelIdForHeuristics = model.includes('/')
            ? (model.split('/').pop() ?? model)
            : model;
        const modelLower = modelIdForHeuristics.toLowerCase();
        if (modelLower.includes('codex')) return true;
        if (
            modelLower.startsWith('o1') ||
            modelLower.startsWith('o3') ||
            modelLower.startsWith('o4')
        ) {
            return true;
        }
        if (modelLower.includes('gpt-5')) return true;
        if (modelLower.includes('gemini-2.5') || modelLower.includes('gemini-3')) return true;
        return false;
    }

    getProviderFromModel(model: string): LLMProvider {
        if (model.includes('/')) throw modelProviderUnknown(model);

        const normalizedModel = getNormalizedModelIdForLookup(model);
        for (const provider of LLM_PROVIDERS) {
            const info = this.#providers[provider];
            if (info.models.some((candidate) => candidate.name.toLowerCase() === normalizedModel)) {
                return provider;
            }
        }

        throw modelProviderUnknown(model);
    }

    acceptsAnyModel(provider: LLMProvider): boolean {
        return this.#providers[provider].models.length === 0;
    }

    supportsCustomModels(provider: LLMProvider): boolean {
        return this.#providers[provider].supportsCustomModels === true;
    }

    hasAllRegistryModelsSupport(provider: LLMProvider): boolean {
        return this.#providers[provider].supportsAllRegistryModels === true;
    }

    supportsBaseURL(provider: LLMProvider): boolean {
        return this.#providers[provider].baseURLSupport !== 'none';
    }

    isValidProviderModel(provider: LLMProvider, model: string): boolean {
        const normalizedModel = getNormalizedModelIdForLookup(model);
        return this.#providers[provider].models.some(
            (candidate) => candidate.name.toLowerCase() === normalizedModel
        );
    }

    getSupportedFileTypesForModel(provider: LLMProvider, model: string): SupportedFileType[] {
        const providerInfo = this.#providers[provider];
        if (this.acceptsAnyModel(provider)) return [...providerInfo.supportedFileTypes];

        const modelInfo = findModelInfoInRegistry(this.#providers, provider, model);
        if (modelInfo) return [...modelInfo.supportedFileTypes];
        if (this.supportsCustomModels(provider)) return [...providerInfo.supportedFileTypes];
        throw unknownModel(provider, model);
    }

    getAllModelsForProvider(
        provider: LLMProvider
    ): Array<ModelInfo & { originalProvider?: LLMProvider }> {
        const providerInfo = this.#providers[provider];
        const ownModels = providerInfo.models.map((model) => ({
            ...cloneModelInfo(model),
            originalProvider: provider,
        }));
        if (!providerInfo.supportsAllRegistryModels || provider === 'openrouter') {
            return ownModels;
        }

        const seen = new Set(ownModels.map((model) => model.name.toLowerCase()));
        const inherited = this.#providers.openrouter.models
            .filter((model) => !seen.has(model.name.toLowerCase()))
            .map((model): ModelInfo & { originalProvider: LLMProvider } => ({
                ...cloneModelInfo(model),
                originalProvider: 'openrouter',
            }));
        return [...ownModels, ...inherited];
    }
}

export function createModelRegistry(
    providers: Record<LLMProvider, ProviderInfo>,
    options: ModelRegistryOptions = {}
): ModelRegistry {
    return new ModelRegistry(providers, options);
}

export const DEFAULT_MODEL_REGISTRY = createModelRegistry(LLM_REGISTRY);

function cloneRegistryProviders(
    providers: Record<LLMProvider, ProviderInfo>
): Record<LLMProvider, ProviderInfo> {
    const cloned: Record<LLMProvider, ProviderInfo> = { ...providers };
    for (const provider of LLM_PROVIDERS) {
        cloned[provider] = cloneProviderInfo(providers[provider]);
    }
    return cloned;
}

function validateRegistryProviders(providers: Record<LLMProvider, ProviderInfo>): void {
    for (const provider of LLM_PROVIDERS) {
        const providerInfo = providers[provider];
        if (
            !isRecord(providerInfo) ||
            !Array.isArray(providerInfo.models) ||
            !['none', 'optional', 'required'].includes(providerInfo.baseURLSupport) ||
            !Array.isArray(providerInfo.supportedFileTypes) ||
            !providerInfo.supportedFileTypes.every(isSupportedFileType)
        ) {
            throw new LlmCatalogError(
                'REGISTRY_INVALID',
                `Invalid registry provider definition for '${provider}'`
            );
        }

        if (
            (providerInfo.supportsCustomModels !== undefined &&
                typeof providerInfo.supportsCustomModels !== 'boolean') ||
            (providerInfo.supportsAllRegistryModels !== undefined &&
                typeof providerInfo.supportsAllRegistryModels !== 'boolean') ||
            (providerInfo.modelsDev !== undefined &&
                !isValidModelsDevMetadata(providerInfo.modelsDev))
        ) {
            throw new LlmCatalogError(
                'REGISTRY_INVALID',
                `Invalid registry provider metadata for '${provider}'`
            );
        }

        const modelNames = new Set<string>();

        for (const [modelIndex, model] of providerInfo.models.entries()) {
            const modelObject = isRecord(model) ? model : null;
            const modelName =
                modelObject && typeof modelObject.name === 'string'
                    ? modelObject.name
                    : `<index ${modelIndex}>`;

            if (
                !modelObject ||
                typeof modelObject.name !== 'string' ||
                modelObject.name.trim().length === 0 ||
                !Number.isInteger(modelObject.maxInputTokens) ||
                modelObject.maxInputTokens < 0 ||
                !Array.isArray(modelObject.supportedFileTypes) ||
                !modelObject.supportedFileTypes.every(isSupportedFileType)
            ) {
                throw new LlmCatalogError(
                    'REGISTRY_INVALID',
                    `Invalid registry model definition for '${provider}/${modelName}'`
                );
            }

            const normalizedModelName = modelObject.name.toLowerCase();
            if (modelNames.has(normalizedModelName)) {
                throw new LlmCatalogError(
                    'REGISTRY_INVALID',
                    `Duplicate registry model definition for '${provider}/${modelObject.name}'`
                );
            }
            modelNames.add(normalizedModelName);

            if (!isValidModelMetadata(modelObject)) {
                throw new LlmCatalogError(
                    'REGISTRY_INVALID',
                    `Invalid registry metadata for '${provider}/${modelObject.name}'`
                );
            }

            if (!isValidModelPricing(modelObject.pricing)) {
                throw new LlmCatalogError(
                    'REGISTRY_INVALID',
                    `Invalid registry pricing for '${provider}/${modelName}'`
                );
            }
        }
    }
}

function isSupportedFileType(value: unknown): value is SupportedFileType {
    return (
        typeof value === 'string' &&
        SUPPORTED_FILE_TYPES.some((supportedFileType) => supportedFileType === value)
    );
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function isValidPricingNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isValidModelsDevMetadata(value: unknown): boolean {
    if (!isRecord(value) || !Array.isArray(value.env) || !value.env.every(isString)) {
        return false;
    }

    return ['npm', 'api', 'doc'].every(
        (field) => value[field] === undefined || isString(value[field])
    );
}

function isValidModelMetadata(value: Record<string, unknown>): boolean {
    if (
        !MODEL_BOOLEAN_FIELDS.every(
            (field) => value[field] === undefined || typeof value[field] === 'boolean'
        ) ||
        !MODEL_STRING_FIELDS.every((field) => value[field] === undefined || isString(value[field]))
    ) {
        return false;
    }

    if (value.modalities !== undefined && !isValidModelModalities(value.modalities)) {
        return false;
    }
    if (value.providerMetadata !== undefined && !isValidProviderMetadata(value.providerMetadata)) {
        return false;
    }
    if (value.interleaved !== undefined && !isValidInterleavedMetadata(value.interleaved)) {
        return false;
    }

    return true;
}

function isValidModelModalities(value: unknown): boolean {
    if (!isRecord(value) || !Array.isArray(value.input) || !Array.isArray(value.output)) {
        return false;
    }

    return (
        value.input.every(isSupportedModelModality) && value.output.every(isSupportedModelModality)
    );
}

function isValidProviderMetadata(value: unknown): boolean {
    return (
        isRecord(value) &&
        ['npm', 'api'].every((field) => value[field] === undefined || isString(value[field]))
    );
}

function isValidInterleavedMetadata(value: unknown): boolean {
    return (
        value === true || (isRecord(value) && (value.field === undefined || isString(value.field)))
    );
}

function isSupportedModelModality(value: unknown): boolean {
    return typeof value === 'string' && MODEL_MODALITIES.some((modality) => modality === value);
}

function isString(value: unknown): value is string {
    return typeof value === 'string';
}

function isValidModelPricing(value: unknown): boolean {
    if (value === undefined) return true;
    if (!isRecord(value)) return false;

    if (value.currency !== undefined && value.currency !== 'USD') return false;
    if (value.unit !== undefined && value.unit !== 'per_million_tokens') return false;

    for (const field of MODEL_PRICING_FIELDS) {
        if (field in value && !isValidPricingNumber(value[field])) return false;
    }
    if (!isValidPricingNumber(value.inputPerM) || !isValidPricingNumber(value.outputPerM)) {
        return false;
    }

    const longContextPricing = value.contextOver200kPerM;
    if (longContextPricing === undefined) return true;
    if (!isRecord(longContextPricing)) return false;

    const inputTokensAbove = longContextPricing.inputTokensAbove;
    if (
        inputTokensAbove !== undefined &&
        (typeof inputTokensAbove !== 'number' ||
            !Number.isInteger(inputTokensAbove) ||
            inputTokensAbove < 0)
    ) {
        return false;
    }

    for (const field of LONG_CONTEXT_PRICING_FIELDS) {
        if (field in longContextPricing && !isValidPricingNumber(longContextPricing[field])) {
            return false;
        }
    }
    return (
        isValidPricingNumber(longContextPricing.inputPerM) &&
        isValidPricingNumber(longContextPricing.outputPerM)
    );
}

function findModelInfoInRegistry(
    providers: Record<LLMProvider, ProviderInfo>,
    provider: LLMProvider,
    model: string
): ModelInfo | null {
    const normalizedModel = getNormalizedModelIdForLookup(model);
    const direct = providers[provider].models.find(
        (candidate) => candidate.name.toLowerCase() === normalizedModel
    );
    if (direct) return direct;

    if (
        provider !== 'openrouter' &&
        providers[provider].supportsAllRegistryModels &&
        model.includes('/')
    ) {
        return (
            providers.openrouter.models.find(
                (candidate) => candidate.name.toLowerCase() === normalizedModel
            ) ?? null
        );
    }

    return null;
}

function cloneModelInfo(model: ModelInfo): ModelInfo {
    return {
        ...model,
        supportedFileTypes: [...model.supportedFileTypes],
        ...(model.modalities
            ? {
                  modalities: {
                      input: [...model.modalities.input],
                      output: [...model.modalities.output],
                  },
              }
            : {}),
        ...(model.pricing
            ? {
                  pricing: {
                      ...model.pricing,
                      ...(model.pricing.contextOver200kPerM
                          ? { contextOver200kPerM: { ...model.pricing.contextOver200kPerM } }
                          : {}),
                  },
              }
            : {}),
        ...(model.providerMetadata ? { providerMetadata: { ...model.providerMetadata } } : {}),
        ...(model.interleaved && model.interleaved !== true
            ? { interleaved: { ...model.interleaved } }
            : {}),
    };
}

function cloneProviderInfo(provider: ProviderInfo): ProviderInfo {
    return {
        ...provider,
        models: provider.models.map(cloneModelInfo),
        supportedFileTypes: [...provider.supportedFileTypes],
        ...(provider.modelsDev
            ? {
                  modelsDev: {
                      ...provider.modelsDev,
                      env: [...provider.modelsDev.env],
                  },
              }
            : {}),
    };
}

export function listProviders(): LLMProvider[] {
    return [...LLM_PROVIDERS];
}

export function getProvider(provider: LLMProvider): ProviderInfo;
export function getProvider(provider: string): ProviderInfo | null;
export function getProvider(provider: string): ProviderInfo | null {
    if (!isKnownProvider(provider)) return null;
    return cloneProviderInfo(LLM_REGISTRY[provider]);
}

export function listModels(provider?: LLMProvider): ModelLookup[] {
    const providers = provider === undefined ? LLM_PROVIDERS : [provider];
    return providers.flatMap((providerId) =>
        getAllModelsForProvider(providerId).map((model) => ({
            providerId,
            modelId: model.name,
            model: cloneModelInfo(model),
        }))
    );
}

export function getModel(provider: LLMProvider, model: string): ModelInfo | null {
    const modelInfo = findModelInfo(provider, model);
    return modelInfo === null ? null : cloneModelInfo(modelInfo);
}

export function resolveGatewayOrigin(provider: LLMProvider, model: string): GatewayOrigin | null {
    if (!hasAllRegistryModelsSupport(provider) || !model.includes('/')) {
        return null;
    }

    const separatorIndex = model.indexOf('/');
    const providerPrefix = model.slice(0, separatorIndex);
    const modelId = model.slice(separatorIndex + 1);
    const providerByOpenRouterPrefix = new Map<string, LLMProvider>(
        Object.entries(OPENROUTER_PREFIX_BY_PROVIDER).map(([nativeProvider, prefix]) => [
            prefix,
            nativeProvider as LLMProvider,
        ])
    );
    const providerId = providerByOpenRouterPrefix.get(providerPrefix);
    return providerId === undefined ? null : { providerId, modelId };
}

export function getModelCapabilities(
    provider: LLMProvider,
    model: string
): ModelCapabilities | null {
    const modelInfo = getModel(provider, model);
    if (modelInfo === null) return null;

    return {
        maxInputTokens: modelInfo.maxInputTokens,
        reasoning: modelInfo.reasoning === true,
        supportedFileTypes: [...modelInfo.supportedFileTypes],
        supportsInterleaved: modelInfo.supportsInterleaved === true,
        supportsTemperature: modelInfo.supportsTemperature === true,
        supportsToolCall: modelInfo.supportsToolCall === true,
        ...(modelInfo.modalities
            ? {
                  modalities: {
                      input: [...modelInfo.modalities.input],
                      output: [...modelInfo.modalities.output],
                  },
              }
            : {}),
    };
}

function isKnownProvider(provider: string): provider is LLMProvider {
    return (LLM_PROVIDERS as readonly string[]).includes(provider);
}

/**
 * Strips Bedrock cross-region inference profile prefix (eu., us., global.) from model ID.
 * This allows registry lookups to work regardless of whether the user specified a prefix.
 * @param model The model ID, potentially with a region prefix
 * @returns The model ID without the region prefix
 */
export function stripBedrockRegionPrefix(model: string): string {
    if (model.startsWith('eu.') || model.startsWith('us.')) {
        return model.slice(3);
    }
    if (model.startsWith('global.')) {
        return model.slice(7);
    }
    return model;
}

/**
 * Gets the default model for a given provider from the registry.
 * @param provider The name of the provider.
 * @returns The default model for the provider, or null if no default model is found.
 */
export function getDefaultModelForProvider(provider: LLMProvider): string | null {
    const providerInfo = LLM_REGISTRY[provider];
    const explicit = providerInfo.models.find((m) => m.default)?.name;
    if (explicit) return explicit;
    if (providerInfo.models.length === 0) return null;

    const sorted = [...providerInfo.models].sort((a, b) => a.name.localeCompare(b.name));
    return sorted[0]?.name ?? null;
}

/**
 * Gets the list of supported providers.
 * @returns An array of supported provider names.
 */
export function getSupportedProviders(): LLMProvider[] {
    return [...LLM_PROVIDERS];
}

/**
 * Gets the list of supported models for a given provider.
 * @param provider The name of the provider.
 * @returns An array of supported model names for the provider.
 */
export function getSupportedModels(provider: LLMProvider): string[] {
    const providerInfo = LLM_REGISTRY[provider];
    return providerInfo.models.map((m) => m.name);
}

/**
 * Retrieves the maximum input token limit for a given provider and model from the registry.
 * For gateway providers with supportsAllRegistryModels, looks up the model in its original provider.
 * @param provider The name of the provider (e.g., 'openai', 'anthropic', 'google').
 * @param model The specific model name.
 * @param logger Optional logger instance for logging. Optional because it's used in zod schema
 * @returns The maximum input token limit for the model.
 * @throws {LLMError} If the model is not found in the registry.
 */
export function getMaxInputTokensForModel(
    provider: LLMProvider,
    model: string,
    logger?: LlmCatalogLogger
): number {
    const modelInfo = findModelInfo(provider, model);
    if (!modelInfo) {
        const supportedModels = getSupportedModels(provider).join(', ');
        logger?.error(
            `Model '${model}' not found for provider '${provider}' in LLM registry. Supported models: ${supportedModels}`
        );
        throw unknownModel(provider, model);
    }

    logger?.debug(`Found max tokens for ${provider}/${model}: ${modelInfo.maxInputTokens}`);
    return modelInfo.maxInputTokens;
}

/**
 * Validates if a provider and model combination is supported.
 * Both parameters are required - structural validation (missing values) is handled by Zod schemas.
 * @param provider The provider name.
 * @param model The model name.
 * @returns True if the combination is valid, false otherwise.
 */
export function isValidProviderModel(provider: LLMProvider, model: string): boolean {
    const providerInfo = LLM_REGISTRY[provider];
    const normalizedModel = getNormalizedModelIdForLookup(model);
    return providerInfo.models.some((m) => m.name.toLowerCase() === normalizedModel);
}

/**
 * Infers the LLM provider from the model name by searching the registry.
 * Matches the model name (case-insensitive) against all registered models.
 *
 * @param model The model name (e.g., 'gpt-5-mini', 'claude-sonnet-4-5-20250929')
 * @returns The inferred provider name ('openai', 'anthropic', etc.)
 * @throws {DextoRuntimeError} If no matching provider can be inferred, or if the model is an OpenRouter-format ID.
 */
export function getProviderFromModel(model: string): LLMProvider {
    if (model.includes('/')) {
        // OpenRouter-format IDs ("provider/model") are intentionally not mapped back to a
        // native provider here. Callers should specify the provider explicitly.
        throw modelProviderUnknown(model);
    }

    for (const provider of LLM_PROVIDERS) {
        const info = LLM_REGISTRY[provider];
        const normalizedModel = getNormalizedModelIdForLookup(model);
        if (info.models.some((m) => m.name.toLowerCase() === normalizedModel)) {
            return provider;
        }
    }
    throw modelProviderUnknown(model);
}

/**
 * Returns a flat array of all supported model names from all providers.
 */
export function getAllSupportedModels(): string[] {
    return Object.values(LLM_REGISTRY).flatMap((info) => info.models.map((m) => m.name));
}

/**
 * Checks if a provider supports custom baseURL.
 * @param provider The name of the provider.
 * @returns True if the provider supports custom baseURL, false otherwise.
 */
export function supportsBaseURL(provider: LLMProvider): boolean {
    const providerInfo = LLM_REGISTRY[provider];
    return providerInfo.baseURLSupport !== 'none';
}

/**
 * Checks if a provider requires a custom baseURL.
 * @param provider The name of the provider.
 * @returns True if the provider requires a custom baseURL, false otherwise.
 */
export function requiresBaseURL(provider: LLMProvider): boolean {
    const providerInfo = LLM_REGISTRY[provider];
    return providerInfo.baseURLSupport === 'required';
}

/**
 * Checks if a provider accepts any model name (i.e., has empty models list).
 * @param provider The name of the provider.
 * @returns True if the provider accepts any model name, false otherwise.
 */
export function acceptsAnyModel(provider: LLMProvider): boolean {
    const providerInfo = LLM_REGISTRY[provider];
    return providerInfo.models.length === 0;
}

/**
 * Checks if a provider supports custom model IDs beyond its fixed model list.
 * This is set explicitly on providers that allow users to add arbitrary model IDs.
 * @param provider The name of the provider.
 * @returns True if the provider supports custom models, false otherwise.
 */
export function supportsCustomModels(provider: LLMProvider): boolean {
    const providerInfo = LLM_REGISTRY[provider];
    return providerInfo.supportsCustomModels === true;
}

/**
 * Checks if a provider supports all registry models from all other providers.
 * @param provider The name of the provider.
 * @returns True if the provider supports all registry models, false otherwise.
 */
export function hasAllRegistryModelsSupport(
    provider: LLMProvider,
    registry: ModelRegistry = DEFAULT_MODEL_REGISTRY
): boolean {
    return registry.hasAllRegistryModelsSupport(provider);
}

/**
 * Prefix used for OpenRouter-format model IDs (e.g. "openai/gpt-4.1-mini").
 * This is intentionally kept small and deterministic.
 */
const OPENROUTER_PREFIX_BY_PROVIDER: Partial<Record<LLMProvider, string>> = {
    openai: 'openai',
    anthropic: 'anthropic',
    google: 'google',
    xai: 'x-ai',
    cohere: 'cohere',
    minimax: 'minimax',
    glm: 'z-ai',
};

function getOpenRouterModelIdSet(registry: ModelRegistry): Set<string> {
    return new Set(registry.getSupportedModels('openrouter').map((model) => model.toLowerCase()));
}

export function getOpenRouterCandidateModelIds(
    model: string,
    originalProvider: LLMProvider
): string[] {
    if (model.includes('/')) return [model];

    const prefix = OPENROUTER_PREFIX_BY_PROVIDER[originalProvider];
    if (!prefix) return [];

    // Anthropic IDs include dates and use dashes in "X-Y" version segments.
    // OpenRouter uses dotted versions and typically omits the date suffix.
    if (originalProvider === 'anthropic') {
        const noDate = model.replace(/-\d{8}.*$/i, '');
        const dotted = noDate.replace(/-(\d)-(\d)\b/g, '-$1.$2');
        return [`${prefix}/${dotted}`, `${prefix}/${noDate}`, `${prefix}/${model}`];
    }

    // Google Gemini: some models use a "-001" suffix on OpenRouter, but others don't.
    // Prefer whichever exists in the OpenRouter catalog snapshot.
    if (originalProvider === 'google') {
        if (!/^gemini-/i.test(model)) {
            return [`${prefix}/${model}`];
        }
        return [`${prefix}/${model}`, `${prefix}/${model}-001`];
    }

    return [`${prefix}/${model}`];
}

function pickExistingOpenRouterModelId(
    candidates: string[],
    registry: ModelRegistry
): string | null {
    const openrouterSet = getOpenRouterModelIdSet(registry);
    for (const candidate of candidates) {
        if (openrouterSet.has(candidate.toLowerCase())) {
            return candidate;
        }
    }
    return null;
}

function findModelInfo(provider: LLMProvider, model: string): ModelInfo | null {
    if (provider === 'openrouter' && model.includes('/')) {
        const dynamicOpenRouterModel = getOpenRouterGatewayModelById(model);
        if (dynamicOpenRouterModel) return dynamicOpenRouterModel;
    }

    const providerInfo = LLM_REGISTRY[provider];
    const normalizedModel = getNormalizedModelIdForLookup(model);
    const direct = providerInfo.models.find((m) => m.name.toLowerCase() === normalizedModel);
    if (direct) return direct;

    // Gateway providers can also surface OpenRouter models (OpenRouter-format IDs with "/").
    if (provider !== 'openrouter' && hasAllRegistryModelsSupport(provider) && model.includes('/')) {
        const openrouterModel = getOpenRouterGatewayModelById(model);
        if (openrouterModel) return openrouterModel;
    }

    return null;
}

function findOpenRouterSnapshotModelById(modelId: string): ModelInfo | null {
    const normalized = modelId.toLowerCase();
    return LLM_REGISTRY.openrouter.models.find((m) => m.name.toLowerCase() === normalized) ?? null;
}

function getOpenRouterGatewayModelById(modelId: string): ModelInfo | null {
    const snapshot = findOpenRouterSnapshotModelById(modelId);
    return snapshot ? cloneModelInfo(snapshot) : null;
}

function getOpenRouterGatewayCatalogModels(): ModelInfo[] {
    return LLM_REGISTRY.openrouter.models.map(cloneModelInfo);
}

/**
 * Gets all models available for a provider, including inherited models
 * when supportsAllRegistryModels is true.
 * @param provider The name of the provider.
 * @returns Array of ModelInfo with additional originalProvider field for inherited models.
 */
export function getAllModelsForProvider(
    provider: LLMProvider
): Array<ModelInfo & { originalProvider?: LLMProvider }> {
    const providerInfo = LLM_REGISTRY[provider];

    if (provider === 'openrouter') {
        return getOpenRouterGatewayCatalogModels().map((m) => ({
            ...cloneModelInfo(m),
            originalProvider: 'openrouter',
        }));
    }

    // If provider doesn't support all registry models, return its own models
    if (!providerInfo.supportsAllRegistryModels) {
        return providerInfo.models.map(cloneModelInfo);
    }

    const allModels: Array<ModelInfo & { originalProvider?: LLMProvider }> = [];
    const seen = new Set<string>();

    for (const model of providerInfo.models) {
        const key = model.name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        allModels.push({ ...cloneModelInfo(model), originalProvider: provider });
    }

    // Gateway providers inherit the OpenRouter gateway catalog (OpenRouter-format IDs).
    // This keeps the "all models" list useful without requiring per-model OpenRouter ID mapping.
    for (const model of getOpenRouterGatewayCatalogModels()) {
        const key = model.name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        allModels.push({ ...cloneModelInfo(model), originalProvider: 'openrouter' });
    }

    return allModels;
}

/**
 * Transforms a model name to the format required by a gateway provider (dexto-nova/openrouter).
 * This is primarily used for internal wiring (e.g. sub-agent LLM resolution).
 *
 * Note: user-facing configs should prefer OpenRouter-format IDs directly when using gateway providers.
 *
 * Transformation is needed when:
 * - Target is a gateway (dexto-nova/openrouter)
 * - Original provider is a "native" provider (anthropic, openai, google, etc.)
 *
 * No transformation needed when:
 * - Target is not a gateway
 * - Original provider is already a gateway (dexto-nova/openrouter) - model is already in correct format
 * - Model already contains a slash (already in OpenRouter format)
 * - Provider models have vendor prefixes (groq's meta-llama/)
 *
 * @param model The model name to transform.
 * @param originalProvider The provider the model originally belongs to.
 * @param targetProvider The provider to transform the model name for.
 * @returns The transformed model name.
 */
export function transformModelNameForProvider(
    model: string,
    originalProvider: LLMProvider,
    targetProvider: LLMProvider,
    registry: ModelRegistry = DEFAULT_MODEL_REGISTRY
): string {
    // Only transform when targeting gateway providers (those with supportsAllRegistryModels)
    if (!hasAllRegistryModelsSupport(targetProvider, registry)) {
        return model;
    }

    // If original provider is already a gateway, model is already in correct format
    if (hasAllRegistryModelsSupport(originalProvider, registry)) {
        return model;
    }

    // If model already has a slash, assume it's already in OpenRouter format
    if (model.includes('/')) {
        return model;
    }

    const candidates = getOpenRouterCandidateModelIds(model, originalProvider);
    if (candidates.length === 0) return model;

    return pickExistingOpenRouterModelId(candidates, registry) ?? candidates[0]!;
}

/**
 * Checks if a model is valid for a provider, considering supportsAllRegistryModels.
 * @param provider The provider to check.
 * @param model The model name to validate.
 * @returns True if the model is valid for the provider.
 */
export function isModelValidForProvider(provider: LLMProvider, model: string): boolean {
    const providerInfo = LLM_REGISTRY[provider];

    // Check provider's own models first
    const normalizedModel = getNormalizedModelIdForLookup(model);
    if (providerInfo.models.some((m) => m.name.toLowerCase() === normalizedModel)) {
        return true;
    }

    // Gateway providers require OpenRouter-format IDs.
    if (providerInfo.supportsAllRegistryModels && !model.includes('/')) {
        return false;
    }

    // If provider supports custom models, any model is valid
    if (providerInfo.supportsCustomModels) {
        return true;
    }

    // If provider is a gateway (but doesn't allow arbitrary custom IDs), restrict to known OpenRouter catalog models.
    if (providerInfo.supportsAllRegistryModels) {
        return findModelInfo(provider, model) !== null;
    }

    return false;
}

/**
 * Providers that don't require API keys.
 * These include:
 * - Native local providers (local for node-llama-cpp, ollama for Ollama server)
 * - Local/self-hosted providers (openai-compatible for vLLM, LocalAI)
 * - Proxies that handle auth internally (litellm)
 * - Cloud auth providers (vertex uses ADC, bedrock uses AWS credentials)
 */
const API_KEY_OPTIONAL_PROVIDERS: Set<LLMProvider> = new Set([
    'local', // Native node-llama-cpp execution - no auth needed
    'ollama', // Ollama server - no auth needed by default
    'openai-compatible', // vLLM, LocalAI - often no auth needed
    'litellm', // Self-hosted proxy - handles auth internally
    'vertex', // Uses Google Cloud ADC (Application Default Credentials)
    'bedrock', // Uses AWS credentials (access key + secret or IAM role)
]);

/**
 * Checks if a provider requires an API key.
 * Returns false for:
 * - Local providers (openai-compatible for Ollama, vLLM, LocalAI)
 * - Self-hosted proxies (litellm)
 * - Cloud auth providers (vertex, bedrock)
 *
 * @param provider The name of the provider.
 * @returns True if the provider requires an API key, false otherwise.
 */
export function requiresApiKey(provider: LLMProvider): boolean {
    return !API_KEY_OPTIONAL_PROVIDERS.has(provider);
}

/**
 * Gets the supported file types for a specific model.
 * For gateway providers with supportsAllRegistryModels, looks up the model in its original provider.
 * @param provider The name of the provider.
 * @param model The name of the model.
 * @returns Array of supported file types for the model.
 * @throws {Error} If the model is not found in the registry.
 */
export function getSupportedFileTypesForModel(
    provider: LLMProvider,
    model: string
): SupportedFileType[] {
    const providerInfo = LLM_REGISTRY[provider];

    // For providers that accept any model name (openai-compatible, proxies), use provider-level defaults.
    if (acceptsAnyModel(provider)) {
        return providerInfo.supportedFileTypes;
    }

    const modelInfo = findModelInfo(provider, model);
    if (modelInfo) {
        return modelInfo.supportedFileTypes;
    }

    // For providers that allow arbitrary model IDs, fall back to provider-level defaults.
    if (supportsCustomModels(provider)) {
        return providerInfo.supportedFileTypes;
    }

    throw unknownModel(provider, model);
}

/**
 * Checks if a specific model supports a specific file type.
 * @param provider The name of the provider.
 * @param model The name of the model.
 * @param fileType The file type to check support for.
 * @returns True if the model supports the file type, false otherwise.
 */
export function modelSupportsFileType(
    provider: LLMProvider,
    model: string,
    fileType: SupportedFileType,
    registry: ModelRegistry = DEFAULT_MODEL_REGISTRY
): boolean {
    const supportedTypes =
        registry === DEFAULT_MODEL_REGISTRY
            ? getSupportedFileTypesForModel(provider, model)
            : registry.getSupportedFileTypesForModel(provider, model);
    return supportedTypes.includes(fileType);
}

/**
 * Validates if file data is supported by a specific model by checking the mimetype
 * @param provider The LLM provider name.
 * @param model The model name.
 * @param mimeType The MIME type of the file to validate.
 * @returns Object containing validation result and details.
 */
export function validateModelFileSupport(
    provider: LLMProvider,
    model: string,
    mimeType: string,
    registry: ModelRegistry = DEFAULT_MODEL_REGISTRY
): {
    isSupported: boolean;
    fileType?: SupportedFileType;
    error?: string;
} {
    // Extract base MIME type by removing parameters (e.g., "audio/webm;codecs=opus" -> "audio/webm")
    const baseMimeType = mimeType.toLowerCase().split(';')[0]?.trim() || mimeType.toLowerCase();
    const fileType = MIME_TYPE_TO_FILE_TYPE[baseMimeType];
    if (!fileType) {
        return {
            isSupported: false,
            error: `Unsupported file type: ${mimeType}`,
        };
    }

    try {
        if (!modelSupportsFileType(provider, model, fileType, registry)) {
            return {
                isSupported: false,
                fileType,
                error: `Model '${model}' (${provider}) does not support ${fileType} files`,
            };
        }

        return {
            isSupported: true,
            fileType,
        };
    } catch (error) {
        return {
            isSupported: false,
            fileType,
            error:
                error instanceof Error
                    ? error.message
                    : 'Unknown error validating model file support',
        };
    }
}

/**
 * Determines the effective maximum input token limit based on configuration.
 * Priority:
 * 1. Explicit `maxInputTokens` in config
 * 2. Registry lookup for known provider/model.
 *
 * @param config The validated LLM configuration.
 * @param logger Logger instance for logging.
 * @returns The effective maximum input token count for the LLM.
 *
 * Notes:
 * - If `baseURL` is set but `maxInputTokens` is missing, this logs a warning and falls back to
 *   `DEFAULT_MAX_INPUT_TOKENS`.
 * - If `baseURL` is not set and the model isn't found in the registry, this throws.
 * TODO: make more readable
 */
export function getEffectiveMaxInputTokens(
    config: EffectiveMaxInputTokensConfig,
    logger: LlmCatalogLogger
): number {
    const configuredMaxInputTokens = config.maxInputTokens;

    // Priority 1: Explicit config override or required value with baseURL
    if (configuredMaxInputTokens != null) {
        // Case 1a: baseURL is set. maxInputTokens is required and validated by Zod. Trust it.
        if (config.baseURL) {
            logger.debug(
                `Using maxInputTokens from configuration (with baseURL): ${configuredMaxInputTokens}`
            );
            return configuredMaxInputTokens;
        }

        // Case 1b: baseURL is NOT set, but maxInputTokens is provided (override).
        // Sanity-check against registry limits.
        try {
            const registryMaxInputTokens = getMaxInputTokensForModel(
                config.provider,
                config.model,
                logger
            );
            if (configuredMaxInputTokens > registryMaxInputTokens) {
                logger.warn(
                    `Provided maxInputTokens (${configuredMaxInputTokens}) for ${config.provider}/${config.model} exceeds the known limit (${registryMaxInputTokens}) for model ${config.model}. Capping to registry limit.`
                );
                return registryMaxInputTokens;
            } else {
                logger.debug(
                    `Using valid maxInputTokens override from configuration: ${configuredMaxInputTokens} (Registry limit: ${registryMaxInputTokens})`
                );
                return configuredMaxInputTokens;
            }
        } catch (error: unknown) {
            // Handle registry lookup failures during override check
            if (error instanceof LlmCatalogError && error.code === 'MODEL_UNKNOWN') {
                logger.warn(
                    `Registry lookup failed during maxInputTokens override check for ${config.provider}/${config.model}: ${error.message}. ` +
                        `Proceeding with the provided maxInputTokens value (${configuredMaxInputTokens}), but it might be invalid.`
                );
                // Return the user's value, assuming Zod validation passed for provider/model existence initially.
                return configuredMaxInputTokens;
            } else {
                // Re-throw unexpected errors
                const errorMessage = error instanceof Error ? error.message : String(error);
                logger.error(
                    `getEffectiveMaxInputTokens: unexpected error during maxInputTokens override check: ${errorMessage}`
                );
                throw error;
            }
        }
    }

    // Priority 2: baseURL is set but maxInputTokens is missing - default to 128k tokens
    if (config.baseURL) {
        logger.warn(
            `baseURL is set but maxInputTokens is missing. Defaulting to ${DEFAULT_MAX_INPUT_TOKENS}. ` +
                `Provide 'maxInputTokens' in configuration to avoid default fallback.`
        );
        return DEFAULT_MAX_INPUT_TOKENS;
    }

    // Priority 3: Check if provider accepts any model (like openai-compatible)
    if (acceptsAnyModel(config.provider)) {
        logger.debug(
            `Provider ${config.provider} accepts any model, defaulting to ${DEFAULT_MAX_INPUT_TOKENS} tokens`
        );
        return DEFAULT_MAX_INPUT_TOKENS;
    }

    // Priority 4: No override, no baseURL - use registry.
    try {
        const registryMaxInputTokens = getMaxInputTokensForModel(
            config.provider,
            config.model,
            logger
        );
        logger.debug(
            `Using maxInputTokens from registry for ${config.provider}/${config.model}: ${registryMaxInputTokens}`
        );
        return registryMaxInputTokens;
    } catch (error: unknown) {
        // Handle registry lookup failures gracefully (e.g., typo in validated config)
        if (error instanceof LlmCatalogError && error.code === 'MODEL_UNKNOWN') {
            // For providers that support custom models, use default instead of throwing
            if (supportsCustomModels(config.provider)) {
                logger.debug(
                    `Custom model ${config.model} not in ${config.provider} registry, defaulting to ${DEFAULT_MAX_INPUT_TOKENS} tokens`
                );
                return DEFAULT_MAX_INPUT_TOKENS;
            }
            // Log as error and throw a specific fatal error
            logger.error(
                `Registry lookup failed for ${config.provider}/${config.model}: ${error.message}. ` +
                    `Effective maxInputTokens cannot be determined.`
            );
            throw unknownModel(config.provider, config.model);
        } else {
            // Re-throw unexpected errors during registry lookup
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error(
                `getEffectiveMaxInputTokens: unexpected error during registry lookup for maxInputTokens: ${errorMessage}`
            );
            throw error;
        }
    }
}

/**
 * Gets the pricing information for a specific model.
 * For gateway providers with supportsAllRegistryModels, looks up the model in its original provider.
 *
 * Note: This returns the original provider's pricing. Gateway providers may have markup
 * that should be applied separately if needed.
 *
 * @param provider The name of the provider.
 * @param model The name of the model.
 * @returns The pricing information for the model, or undefined if not available.
 */
export function getModelPricing(provider: LLMProvider, model: string): ModelPricing | undefined {
    // For providers that accept any model name, pricing is unknown.
    if (acceptsAnyModel(provider)) {
        return undefined;
    }

    const modelInfo = findModelInfo(provider, model);
    return modelInfo?.pricing ? cloneModelInfo(modelInfo).pricing : undefined;
}

/**
 * Gets the display name for a model, falling back to the model ID if not found.
 */
export function getModelDisplayName(model: string, provider?: LLMProvider): string {
    if (provider) {
        const modelInfo = findModelInfo(provider, model);
        return modelInfo?.displayName ?? model;
    }

    // For OpenRouter-format IDs, try the OpenRouter catalog for a friendly name.
    if (model.includes('/')) {
        const modelInfo = findModelInfo('openrouter', model);
        return modelInfo?.displayName ?? model;
    }

    try {
        const inferredProvider = getProviderFromModel(model);
        const modelInfo = findModelInfo(inferredProvider, model);
        return modelInfo?.displayName ?? model;
    } catch {
        return model;
    }
}

/**
 * Checks if a model is flagged as "reasoning-capable" by the registry (models.dev).
 *
 * Note: This is distinct from "supports tunable reasoning knobs". Some providers/models may
 * have reasoning but limited/implicit tuning controls.
 *
 * @param model The model name to check.
 * @param provider Optional provider for context (defaults to detecting from model name).
 * @returns True if the registry marks this model as reasoning-capable.
 */
export function isReasoningCapableModel(
    model: string,
    provider?: LLMProvider,
    registry: ModelRegistry = DEFAULT_MODEL_REGISTRY
): boolean {
    if (registry !== DEFAULT_MODEL_REGISTRY) {
        return registry.isReasoningCapableModel(model, provider);
    }

    const registryProvider = (() => {
        if (model.includes('/')) return 'openrouter' as const;
        if (provider) return provider;
        try {
            return getProviderFromModel(model);
        } catch {
            return undefined;
        }
    })();

    if (registryProvider === 'openrouter' && model.includes('/')) {
        const dynamicModel = getOpenRouterGatewayModelById(model);
        if (dynamicModel?.reasoning === true) return true;
        if (dynamicModel?.reasoning === false) return false;
    }

    if (registryProvider) {
        const modelInfo = findModelInfo(registryProvider, model);
        if (modelInfo?.reasoning === true) return true;
        if (modelInfo?.reasoning === false) return false;
    }

    // Fallback heuristics (for unknown/custom models).
    //
    // Strip OpenRouter-format provider prefix (e.g. "openai/o4-mini" → "o4-mini")
    // so name-based checks work regardless of how the model ID was passed.
    const modelIdForHeuristics = model.includes('/') ? (model.split('/').pop() ?? model) : model;
    const modelLower = modelIdForHeuristics.toLowerCase();

    // Codex models are optimized for complex coding with reasoning
    if (modelLower.includes('codex')) {
        return true;
    }

    // o1 and o3 are dedicated reasoning models
    if (modelLower.startsWith('o1') || modelLower.startsWith('o3') || modelLower.startsWith('o4')) {
        return true;
    }

    // GPT-5 series support reasoning effort
    if (
        modelLower.includes('gpt-5') ||
        modelLower.includes('gpt-5.1') ||
        modelLower.includes('gpt-5.2')
    ) {
        return true;
    }

    // Gemini 2.5+ and Gemini 3.x expose provider-native thinking controls. Keep this
    // heuristic so newly released Gemini IDs can use the shared profile before models.dev lands.
    if (modelLower.includes('gemini-2.5') || modelLower.includes('gemini-3')) {
        return true;
    }

    return false;
}

/**
 * Calculates the cost for a given token usage based on model pricing.
 *
 * @param usage Token usage counts.
 * @param pricing Model pricing (per million tokens).
 * @returns Cost in USD.
 */
export function calculateCost(usage: TokenUsage, pricing: ModelPricing): number {
    return calculateCostBreakdown(usage, pricing).totalUsd;
}

export function calculateCostBreakdown(
    usage: TokenUsage,
    pricing: ModelPricing
): TokenUsageCostBreakdown {
    // TODO(llm-pricing): Normalize provider-specific reasoning token semantics before this
    // helper runs. OpenAI reports reasoning tokens separately, while some providers may
    // include them in output tokens. This function assumes the buckets are already additive.
    // Pricing assumes tokenUsage buckets are already additive. Provider-specific normalization
    // (for example whether reasoning tokens are separate from or included in output tokens)
    // must happen before usage reaches this helper.
    const longContextPricing = pricing.contextOver200kPerM;
    const totalInputTokens =
        (usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
    const useLongContextPricing =
        longContextPricing !== undefined &&
        totalInputTokens > (longContextPricing.inputTokensAbove ?? 200000);
    const inputPerM = useLongContextPricing ? longContextPricing.inputPerM : pricing.inputPerM;
    const outputPerM = useLongContextPricing ? longContextPricing.outputPerM : pricing.outputPerM;
    const cacheReadPerM = useLongContextPricing
        ? (longContextPricing.cacheReadPerM ?? pricing.cacheReadPerM)
        : pricing.cacheReadPerM;
    const cacheWritePerM = useLongContextPricing
        ? (longContextPricing.cacheWritePerM ?? pricing.cacheWritePerM)
        : pricing.cacheWritePerM;

    const inputUsd = ((usage.inputTokens ?? 0) * inputPerM) / 1_000_000;
    const outputUsd = ((usage.outputTokens ?? 0) * outputPerM) / 1_000_000;
    const cacheReadUsd = ((usage.cacheReadTokens ?? 0) * (cacheReadPerM ?? 0)) / 1_000_000;
    const cacheWriteUsd = ((usage.cacheWriteTokens ?? 0) * (cacheWritePerM ?? 0)) / 1_000_000;
    const reasoningUsd =
        ((usage.reasoningTokens ?? 0) * (pricing.reasoningPerM ?? outputPerM)) / 1_000_000;

    return {
        inputUsd,
        outputUsd,
        reasoningUsd,
        cacheReadUsd,
        cacheWriteUsd,
        totalUsd: inputUsd + outputUsd + cacheReadUsd + cacheWriteUsd + reasoningUsd,
    };
}

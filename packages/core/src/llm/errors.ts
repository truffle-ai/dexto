import { DextoRuntimeError } from '../errors/DextoRuntimeError.js';
import { ErrorScope } from '../errors/types.js';
import { ErrorType } from '../errors/types.js';
import { LLMErrorCode } from './error-codes.js';
import { getSupportedProviders } from '@dexto/llm';
import type { LLMProvider } from '@dexto/llm';

/**
 * LLM runtime error factory methods
 * Creates properly typed errors for LLM runtime operations
 *
 * Note: Validation errors (missing API keys, invalid models, etc.) are handled
 * by DextoValidationError through Zod schema validation
 */
export class LLMError {
    // Runtime model/provider lookup errors
    static unknownModel(provider: LLMProvider, model: string) {
        return new DextoRuntimeError(
            LLMErrorCode.MODEL_UNKNOWN,
            ErrorScope.LLM,
            ErrorType.USER,
            `Unknown model '${model}' for provider '${provider}'`,
            { provider, model }
        );
    }

    static baseUrlMissing(provider: LLMProvider) {
        return new DextoRuntimeError(
            LLMErrorCode.BASE_URL_MISSING,
            ErrorScope.LLM,
            ErrorType.USER,
            `Provider '${provider}' requires a baseURL (set config.baseURL or OPENAI_BASE_URL environment variable)`,
            { provider }
        );
    }

    static runtimeAuthUnsupported(provider: LLMProvider) {
        return new DextoRuntimeError(
            LLMErrorCode.RUNTIME_AUTH_UNSUPPORTED,
            ErrorScope.LLM,
            ErrorType.USER,
            `Provider '${provider}' cannot use these runtime gateway overrides`,
            { provider }
        );
    }

    static invalidRuntimeBaseURL(provider: LLMProvider) {
        return new DextoRuntimeError(
            LLMErrorCode.BASE_URL_INVALID,
            ErrorScope.LLM,
            ErrorType.USER,
            `Runtime baseURL for '${provider}' cannot be blank`,
            { provider }
        );
    }

    static runtimeAuthConflict(provider: LLMProvider) {
        return new DextoRuntimeError(
            LLMErrorCode.RUNTIME_AUTH_CONFLICT,
            ErrorScope.LLM,
            ErrorType.USER,
            'Runtime auth cannot supply both fetch and requestAuth',
            { provider }
        );
    }

    static missingConfig(provider: LLMProvider, configName: string) {
        return new DextoRuntimeError(
            LLMErrorCode.CONFIG_MISSING,
            ErrorScope.LLM,
            ErrorType.USER,
            `Provider '${provider}' requires ${configName}`,
            { provider, configName }
        );
    }

    static unsupportedProvider(provider: string) {
        const availableProviders = getSupportedProviders();
        return new DextoRuntimeError(
            LLMErrorCode.PROVIDER_UNSUPPORTED,
            ErrorScope.LLM,
            ErrorType.USER,
            `Provider '${provider}' is not supported. Available providers: ${availableProviders.join(', ')}`,
            { provider, availableProviders }
        );
    }

    /**
     * Runtime error when API key is missing for a provider that requires it.
     * This occurs when relaxed validation allowed the app to start without an API key,
     * and the user then tries to use the LLM functionality.
     */
    static apiKeyMissing(provider: LLMProvider, envVar: string) {
        return new DextoRuntimeError(
            LLMErrorCode.API_KEY_MISSING,
            ErrorScope.LLM,
            ErrorType.USER,
            `API key required for provider '${provider}'`,
            { provider, envVar },
            `Set the ${envVar} environment variable or configure it in Settings`
        );
    }

    static modelProviderUnknown(model: string) {
        const availableProviders = getSupportedProviders();
        return new DextoRuntimeError(
            LLMErrorCode.MODEL_UNKNOWN,
            ErrorScope.LLM,
            ErrorType.USER,
            `Unknown model '${model}' - could not infer provider. Available providers: ${availableProviders.join(', ')}`,
            { model, availableProviders },
            'Specify the provider explicitly or use a recognized model name'
        );
    }

    // Runtime service errors

    static rateLimitExceeded(provider: LLMProvider, retryAfter?: number) {
        return new DextoRuntimeError(
            LLMErrorCode.RATE_LIMIT_EXCEEDED,
            ErrorScope.LLM,
            ErrorType.RATE_LIMIT,
            `Rate limit exceeded for ${provider}`,
            {
                details: { provider, retryAfter },
                recovery: retryAfter
                    ? `Wait ${retryAfter} seconds before retrying`
                    : 'Wait before retrying or upgrade your plan',
            }
        );
    }

    /**
     * Error when Dexto account has insufficient credits.
     * Returned as 402 from the gateway with code INSUFFICIENT_CREDITS.
     */
    static insufficientCredits(balance?: number) {
        const balanceStr = balance !== undefined ? `$${balance.toFixed(2)}` : 'low';
        return new DextoRuntimeError(
            LLMErrorCode.INSUFFICIENT_CREDITS,
            ErrorScope.LLM,
            ErrorType.FORBIDDEN,
            `Insufficient Dexto credits. Balance: ${balanceStr}`,
            { balance },
            'Run `dexto billing` to check your balance'
        );
    }

    // Runtime operation errors
    static generationFailed(error: string, provider: LLMProvider, model: string) {
        return new DextoRuntimeError(
            LLMErrorCode.GENERATION_FAILED,
            ErrorScope.LLM,
            ErrorType.THIRD_PARTY,
            `Generation failed: ${error}`,
            { details: { error, provider, model } }
        );
    }

    /**
     * The model ended its reply without answering (finish "other", no text, no tool calls,
     * zero usage), including after one retry.
     */
    static emptyResponse(provider: LLMProvider, model: string, attempts: number) {
        return new DextoRuntimeError(
            LLMErrorCode.EMPTY_RESPONSE,
            ErrorScope.LLM,
            ErrorType.THIRD_PARTY,
            'The model ended its reply without answering. Try again.',
            { details: { provider, model, attempts } },
            'Send the message again',
            undefined,
            'retryable'
        );
    }

    /**
     * The provider's content filter ended the reply before any text or tool call. It is an
     * outcome, not a glitch, so it is never retried.
     */
    static contentFiltered(provider: LLMProvider, model: string) {
        return new DextoRuntimeError(
            LLMErrorCode.CONTENT_FILTERED,
            ErrorScope.LLM,
            ErrorType.THIRD_PARTY,
            "The model's provider blocked this reply under its content rules.",
            { details: { provider, model } },
            'Rephrase the message',
            undefined,
            'non_retryable'
        );
    }

    static streamStalled(provider: LLMProvider, model: string, idleTimeoutMs: number) {
        return new DextoRuntimeError(
            LLMErrorCode.STREAM_STALLED,
            ErrorScope.LLM,
            ErrorType.THIRD_PARTY,
            `The model stopped responding for ${Math.round(idleTimeoutMs / 60_000)} minutes. Try again.`,
            { details: { provider, model, idleTimeoutMs } },
            'Send the message again',
            undefined,
            'retryable'
        );
    }

    // Switch operation errors (runtime checks not covered by Zod)
    static switchInputMissing() {
        return new DextoRuntimeError(
            LLMErrorCode.SWITCH_INPUT_MISSING,
            ErrorScope.LLM,
            ErrorType.USER,
            'At least model or provider must be specified for LLM switch',
            {},
            'Provide either a model name, provider, or both'
        );
    }
}

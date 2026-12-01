function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A tool call's provider options without the OpenRouter `reasoning_details` items its message's
 * earlier tool calls already carry (`sent` items), and the message's item count so far.
 *
 * OpenRouter's client (behind the Dexto gateway) gives every tool call of a step the step's whole
 * `reasoning_details` so far, and on the next request sends an assistant message's
 * `reasoning_details` as the join of its parts' copies. Kept on every tool call, a step's encrypted
 * reasoning was stored and sent once per call: one chat's model requests reached 11 MiB at 190k
 * tokens (DEXTO-1044). Each item now goes on the first tool call that has it, so the join is every
 * item once. Each call's items extend the earlier calls' items, as the client accumulates them.
 */
export function withoutSentReasoningDetails(
    providerOptions: Record<string, unknown> | undefined,
    sent: number
): { providerOptions: Record<string, unknown> | undefined; sent: number } {
    const openRouter = providerOptions?.['openrouter'];
    if (!isRecord(openRouter) || !Array.isArray(openRouter['reasoning_details'])) {
        return { providerOptions, sent };
    }
    const details: unknown[] = openRouter['reasoning_details'];
    const unsent = details.slice(sent);
    const nextOpenRouter = Object.fromEntries(
        Object.entries(openRouter).filter(([key]) => key !== 'reasoning_details')
    );
    if (unsent.length > 0) nextOpenRouter['reasoning_details'] = unsent;
    const next = Object.fromEntries(
        Object.entries(providerOptions ?? {}).filter(([key]) => key !== 'openrouter')
    );
    if (Object.keys(nextOpenRouter).length > 0) next['openrouter'] = nextOpenRouter;
    return {
        providerOptions: Object.keys(next).length > 0 ? next : undefined,
        sent: Math.max(sent, details.length),
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A tool call's provider options without the OpenRouter `reasoning_details` items its message's
 * earlier tool calls already carry. `sent` holds those items as JSON; this adds the call's own.
 *
 * OpenRouter's client (behind the Dexto gateway) gives every tool call of a step the step's whole
 * `reasoning_details` so far, and on the next request sends an assistant message's
 * `reasoning_details` as the join of its parts' copies. Kept on every tool call, a step's encrypted
 * reasoning was stored and sent once per call: one chat's model requests reached 11 MiB at 190k
 * tokens (DEXTO-1044). Each item now goes on the first tool call that has it, so the join is every
 * item once, whether a stored call holds the whole list or only its own new items.
 */
export function withoutSentReasoningDetails(
    providerOptions: Record<string, unknown> | undefined,
    sent: Set<string>
): Record<string, unknown> | undefined {
    const openRouter = providerOptions?.['openrouter'];
    if (!isRecord(openRouter) || !Array.isArray(openRouter['reasoning_details'])) {
        return providerOptions;
    }
    const unsent = openRouter['reasoning_details'].filter((detail: unknown) => {
        const key = JSON.stringify(detail);
        if (sent.has(key)) return false;
        sent.add(key);
        return true;
    });
    const nextOpenRouter = Object.fromEntries(
        Object.entries(openRouter).filter(([key]) => key !== 'reasoning_details')
    );
    if (unsent.length > 0) nextOpenRouter['reasoning_details'] = unsent;
    const next = Object.fromEntries(
        Object.entries(providerOptions ?? {}).filter(([key]) => key !== 'openrouter')
    );
    if (Object.keys(nextOpenRouter).length > 0) next['openrouter'] = nextOpenRouter;
    return Object.keys(next).length > 0 ? next : undefined;
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyApiKey } from './api-key-verification.js';

vi.mock('@dexto/core', () => ({ logger: { debug: vi.fn() } }));

describe('verifyApiKey for Anthropic', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('verifies the key with a one-token Haiku 4.5 request', async () => {
        const fetchMock = vi.fn(async (_url: string, request: RequestInit) => {
            const body = JSON.parse(String(request.body));
            return new Response(null, { status: body.model === 'claude-haiku-4-5' ? 200 : 404 });
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await verifyApiKey('anthropic', 'test-key');

        expect(result).toEqual({ success: true, modelUsed: 'claude-haiku-4-5' });
        expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
            'https://api.anthropic.com/v1/messages',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({
                    model: 'claude-haiku-4-5',
                    max_tokens: 1,
                    messages: [{ role: 'user', content: 'hi' }],
                }),
            })
        );
    });

    it.each([401, 403])('rejects keys when Anthropic returns HTTP %i', async (status) => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })));

        await expect(verifyApiKey('anthropic', 'test-key')).resolves.toMatchObject({
            success: false,
        });
    });
});

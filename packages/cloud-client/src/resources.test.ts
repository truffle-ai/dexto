import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { CloudApiError, createCloudClient } from './index.js';

const base = 'https://api.dexto.test';

describe('Cloud resource methods', () => {
    it('uses the same project credentials for nested operations and keeps the HTTP client available', async () => {
        const seen: Request[] = [];
        const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
            const request = input instanceof Request ? input : new Request(input);
            seen.push(request.clone());
            return Response.json({ id: 'session-1', data: [] }, { status: 200 });
        });
        const cloud = createCloudClient({
            apiBaseUrl: base,
            token: 'key',
            cloudProject: 'project',
            fetch,
        });
        await cloud.agents.sessions.create({ agentId: 'team/briefing', version: 2 });
        await cloud.GET('/v1/models');
        expect(seen.map((request) => new URL(request.url).pathname)).toEqual([
            '/v1/agents/team%2Fbriefing/sessions',
            '/v1/models',
        ]);
        expect(await seen[0]?.json()).toEqual({ version: 2 });
        expect(seen.every((request) => request.headers.get('authorization') === 'Bearer key')).toBe(
            true
        );
        expect(
            seen.every((request) => request.headers.get('Dexto-Cloud-Project') === 'project')
        ).toBe(true);
    });

    it('follows list cursors on demand', async () => {
        const cursors: (string | null)[] = [];
        const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
            const url = new URL(input instanceof Request ? input.url : String(input));
            const cursor = url.searchParams.get('after');
            cursors.push(cursor);
            return Response.json(
                cursor === null
                    ? { data: [{ id: 'a' }], has_more: true, next_after: 'cursor' }
                    : { data: [{ id: 'b' }], has_more: false, next_after: null }
            );
        });
        const cloud = createCloudClient({ apiKey: 'key', apiBaseUrl: base, fetch });
        const ids: string[] = [];
        const collection = cloud.agents.list.iterate({ limit: 1 });
        expect(fetch).not.toHaveBeenCalled();
        for await (const agent of collection) ids.push(agent.id);
        expect(ids).toEqual(['a', 'b']);
        expect(cursors).toEqual([null, 'cursor']);
    });

    it('sends lifecycle idempotency keys without replaying a mutation', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
            const request = input instanceof Request ? input : new Request(input);
            expect(request.headers.get('Idempotency-Key')).toBe('sandbox-create-1');
            expect(await request.json()).toEqual({ name: 'research', size: 'large' });
            return Response.json(
                { error: { code: 'unavailable', message: 'Retry', retryable: true } },
                {
                    status: 503,
                }
            );
        });
        const cloud = createCloudClient({ apiKey: 'key', apiBaseUrl: base, fetch });
        expectTypeOf<
            Parameters<typeof cloud.sandboxes.create>[1]['idempotencyKey']
        >().toEqualTypeOf<string>();
        await expect(
            cloud.sandboxes.create(
                { name: 'research', size: 'large' },
                { idempotencyKey: 'sandbox-create-1' }
            )
        ).rejects.toMatchObject({ status: 503, retryable: true });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('throws the normal Cloud API error for resource operations', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>(async () =>
            Response.json(
                { error: { code: 'limit', message: 'Wait', requestId: 'req-1', retryable: true } },
                {
                    status: 429,
                    headers: { 'retry-after': '2' },
                }
            )
        );
        const cloud = createCloudClient({ apiKey: 'key', apiBaseUrl: base, fetch });
        await expect(cloud.models.list()).rejects.toMatchObject({
            name: CloudApiError.name,
            status: 429,
            requestId: 'req-1',
            retryAfterSeconds: 2,
        });
    });
});

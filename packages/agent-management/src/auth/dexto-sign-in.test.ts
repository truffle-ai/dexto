import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
    CLI_LOGIN_SCOPES,
    DEXTO_CLI_CLIENT_ID,
    type SignInPrompt,
    type SignInRuntime,
    endSignIn,
    refreshSignIn,
    signInWithBrowser,
    signInPromptText,
    signInRequestRows,
    signInWithDevice,
} from './dexto-sign-in.js';
import type { OAuthLogin } from './dexto-accounts.js';

const APP = 'https://app.dexto.ai';
const API = 'https://api.dexto.ai';
const REDIRECT = 'http://127.0.0.1:53682/callback';
/** Every read scope the CLI's commands can require; a sign-in asks for each. */
const CLI_READS = CLI_LOGIN_SCOPES.filter((scope) => scope.endsWith(':read'));

const tokenReply = {
    access_token: 'access-1',
    refresh_token: 'refresh-1',
    expires_in: 3600,
    scope: 'cloud:read drive:read memory:read',
    dexto_account: { email: 'ada@example.com', id: 'acc_1', name: 'Ada' },
    dexto_organization: { id: 'org_1', name: 'Acme', slug: 'acme' },
};

interface Call {
    readonly url: string;
    readonly method: string;
    readonly body: URLSearchParams | null;
}

type Route = (call: Call) => { status: number; body: unknown } | undefined;

function fakeServer(route: Route) {
    const calls: Call[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
        const url = String(input);
        const raw = init?.body;
        const call: Call = {
            url,
            method: init?.method ?? 'GET',
            body: raw instanceof URLSearchParams ? raw : null,
        };
        calls.push(call);
        const reply = metadata(url) ?? route(call);
        if (reply === undefined) throw new Error(`unexpected ${call.method} ${url}`);
        return new Response(JSON.stringify(reply.body), {
            status: reply.status,
            headers: { 'content-type': 'application/json' },
        });
    };
    return { calls, fetch };
}

function metadata(url: string): { status: number; body: unknown } | undefined {
    if (url === `${APP}/.well-known/oauth-protected-resource/api/internal/admin/mcp`)
        return {
            status: 200,
            body: {
                resource: `${APP}/api/internal/admin/mcp`,
                authorization_servers: [APP],
                scopes_supported: ['admin:analytics', 'admin:credits'],
            },
        };
    if (url === `${APP}/.well-known/oauth-protected-resource/mcp`)
        return {
            status: 200,
            body: {
                resource: `${APP}/mcp`,
                authorization_servers: [APP],
                scopes_supported: ['drive:read', 'drive:write', 'memory:read'],
            },
        };
    if (url === `${APP}/.well-known/oauth-authorization-server`)
        return {
            status: 200,
            body: {
                authorization_endpoint: `${APP}/oauth/authorize`,
                device_authorization_endpoint: `${APP}/api/oauth/device_authorization`,
                registration_endpoint: `${APP}/api/oauth/register`,
                revocation_endpoint: `${APP}/api/oauth/revoke`,
                token_endpoint: `${APP}/api/oauth/token`,
            },
        };
    return undefined;
}

function runtime(
    fetch: typeof globalThis.fetch,
    overrides: Partial<SignInRuntime> = {}
): SignInRuntime & {
    readonly notes: string[];
    readonly prompts: SignInPrompt[];
    readonly opened: string[];
} {
    const notes: string[] = [];
    const prompts: SignInPrompt[] = [];
    const opened: string[] = [];
    return {
        notes,
        prompts,
        opened,
        fetch,
        signal: new AbortController().signal,
        prompt: (prompt) => {
            prompts.push(prompt);
            notes.push(signInPromptText(prompt));
        },
        openBrowser: async (url) => {
            opened.push(url);
        },
        listenForRedirect: async () => {
            throw new Error('no redirect listener in this test');
        },
        sleep: async () => undefined,
        ...overrides,
    };
}

describe.each(['browser', 'device'] as const)('step-up before %s authorization', (transport) => {
    it('shows the discovered union and can stop before creating an authorization request', async () => {
        const server = fakeServer(() => undefined);
        const fake = runtime(server.fetch);
        const declined = new Error('declined');
        const input = {
            appUrl: APP,
            apiBaseUrl: API,
            organization: null,
            extraScopes: ['drive:write', 'chats:sync', 'computers:write', 'drive:read'],
            beforeAuthorize: async (scopes: readonly string[]) => {
                expect(scopes).toEqual([
                    ...new Set([
                        'drive:read',
                        'memory:read',
                        ...CLI_READS,
                        'sessions:write',
                        'projects:write',
                        'drive:write',
                        'chats:sync',
                        'computers:write',
                    ]),
                ]);
                throw declined;
            },
        };
        await expect(
            transport === 'browser'
                ? signInWithBrowser(fake, { ...input, openBrowser: true })
                : signInWithDevice(fake, input)
        ).rejects.toBe(declined);
        expect(server.calls.every((call) => call.method === 'GET')).toBe(true);
        expect(fake.opened).toEqual([]);
        expect(fake.prompts).toEqual([]);
    });
});

describe('signInWithBrowser', () => {
    it('signs in as dexto-cli with PKCE on a loopback redirect, without registering', async () => {
        let challenge = '';
        const server = fakeServer((call) => {
            if (call.url === `${APP}/api/oauth/token` && call.method === 'POST') {
                const verifier = call.body?.get('code_verifier') ?? '';
                const expected = createHash('sha256').update(verifier).digest('base64url');
                if (expected !== challenge)
                    return { status: 400, body: { error: 'invalid_grant' } };
                return { status: 200, body: tokenReply };
            }
            return undefined;
        });
        let closed = false;
        let listenedFor: string | undefined;
        let reply: (params: URLSearchParams) => void = () => undefined;
        const fake = runtime(server.fetch, {
            listenForRedirect: async (appUrl) => {
                listenedFor = appUrl;
                return {
                    redirectUri: REDIRECT,
                    result: new Promise<URLSearchParams>((done) => {
                        reply = done;
                    }),
                    close: () => {
                        closed = true;
                    },
                };
            },
            openBrowser: async (url) => {
                fake.opened.push(url);
                const authorize = new URL(url);
                challenge = authorize.searchParams.get('code_challenge') ?? '';
                reply(
                    new URLSearchParams({
                        code: 'code-1',
                        state: authorize.searchParams.get('state') ?? '',
                    })
                );
            },
        });

        const requestedScopes: string[] = [];
        const signedIn = await signInWithBrowser(fake, {
            appUrl: APP,
            apiBaseUrl: API,
            organization: 'acme',
            extraScopes: ['drive:write'],
            openBrowser: true,
            beforeAuthorize: async (scopes) => {
                expect(fake.opened).toEqual([]);
                requestedScopes.push(...scopes);
            },
        });

        const authorize = new URL(fake.opened[0] ?? '');
        expect(requestedScopes.join(' ')).toBe(authorize.searchParams.get('scope'));
        expect(authorize.origin + authorize.pathname).toBe(`${APP}/oauth/authorize`);
        expect(Object.fromEntries(authorize.searchParams)).toMatchObject({
            client_id: DEXTO_CLI_CLIENT_ID,
            code_challenge_method: 'S256',
            redirect_uri: REDIRECT,
            resource: `${APP}/mcp`,
            response_type: 'code',
            scope: [
                ...new Set([
                    'drive:read',
                    'memory:read',
                    ...CLI_READS,
                    'sessions:write',
                    'projects:write',
                    'drive:write',
                ]),
            ].join(' '),
            organization: 'acme',
        });
        expect(server.calls.some((call) => call.url.endsWith('/register'))).toBe(false);
        const token = server.calls.find((call) => call.url === `${APP}/api/oauth/token`);
        expect(token?.body?.get('client_id')).toBe(DEXTO_CLI_CLIENT_ID);
        expect(token?.body?.get('redirect_uri')).toBe(REDIRECT);
        expect(listenedFor).toBe(APP);
        expect(closed).toBe(true);
        expect(signedIn).toMatchObject({
            kind: 'oauth',
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            clientId: DEXTO_CLI_CLIENT_ID,
            appUrl: APP,
            apiBaseUrl: API,
            resource: `${APP}/mcp`,
            tokenEndpoint: `${APP}/api/oauth/token`,
            scopes: ['cloud:read', 'drive:read', 'memory:read'],
            cloudProject: null,
            signedInAs: {
                account: tokenReply.dexto_account,
                organization: tokenReply.dexto_organization,
            },
        });
    });

    it('refuses a reply whose state does not match', async () => {
        const server = fakeServer(() => undefined);
        const fake = runtime(server.fetch, {
            listenForRedirect: async () => ({
                redirectUri: REDIRECT,
                result: Promise.resolve(new URLSearchParams({ code: 'c', state: 'forged' })),
                close: () => undefined,
            }),
        });

        await expect(
            signInWithBrowser(fake, {
                appUrl: APP,
                apiBaseUrl: API,
                organization: null,
                extraScopes: [],
                openBrowser: false,
            })
        ).rejects.toThrow(/didn't match/);
        expect(fake.opened).toEqual([]);
        expect(fake.notes.join('\n')).toContain(`${APP}/oauth/authorize`);
        expect(fake.prompts).toEqual([
            { kind: 'browser', authorizeUrl: expect.stringContaining(`${APP}/oauth/authorize`) },
        ]);
    });

    it('says when the person declined', async () => {
        const server = fakeServer(() => undefined);
        let state = '';
        let reply: (params: URLSearchParams) => void = () => undefined;
        const fake = runtime(server.fetch, {
            listenForRedirect: async () => ({
                redirectUri: REDIRECT,
                result: new Promise<URLSearchParams>((done) => {
                    reply = done;
                }),
                close: () => undefined,
            }),
            openBrowser: async (url) => {
                state = new URL(url).searchParams.get('state') ?? '';
                reply(new URLSearchParams({ error: 'access_denied', state }));
            },
        });

        await expect(
            signInWithBrowser(fake, {
                appUrl: APP,
                apiBaseUrl: API,
                organization: null,
                extraScopes: [],
                openBrowser: true,
            })
        ).rejects.toMatchObject({ reason: 'declined', message: 'Sign-in was declined.' });
    });
});

describe('signInPromptText', () => {
    it('lays a device request out as the approval page does: Account, Organization, Code, From, Access', () => {
        expect(
            signInPromptText({
                kind: 'device',
                userCode: 'ABCD-EFGH',
                verificationUri: `${APP}/auth/device`,
                verificationUriComplete: null,
                expiresInSeconds: 600,
                expiresAt: '2026-11-30T18:10:00.000Z',
                organization: 'acme',
                scopes: ['cloud:read', 'sessions:write'],
                computer: 'sams-laptop',
            })
        ).toBe(
            [
                `To sign in, open this link on any device and enter ABCD-EFGH:`,
                `${APP}/auth/device`,
                `The code expires in 10 minutes, at 2026-11-30T18:10:00.000Z.`,
                `  Account       the one you approve with`,
                `  Organization  acme`,
                `  Code          ABCD-EFGH`,
                `  From          this computer (sams-laptop)`,
                `  Access        2 permissions, listed under Details on the approval page`,
                `Only approve this if you just started this sign-in.`,
            ].join('\n')
        );
    });
});

it('says less than a minute for a code that expires within one, never more time than it has', () => {
    const text = (expiresInSeconds: number) =>
        signInPromptText({
            kind: 'device',
            userCode: 'ABCD-EFGH',
            verificationUri: `${APP}/auth/device`,
            verificationUriComplete: null,
            expiresInSeconds,
            expiresAt: '2026-11-30T18:00:45.000Z',
            organization: null,
            scopes: [],
            computer: 'sams-laptop',
        });
    expect(text(45)).toContain(
        'The code expires in less than a minute, at 2026-11-30T18:00:45.000Z.'
    );
    expect(text(60)).toContain('The code expires in 1 minute,');
    expect(text(119)).toContain('The code expires in 1 minute,');
});

describe('signInRequestRows', () => {
    it('names the account, lets the page choose the organization and lists every scope when asked', () => {
        expect(
            signInRequestRows({
                account: 'sam@acme.co',
                organization: null,
                code: null,
                scopes: ['cloud:read', 'automations:write'],
                computer: 'sams-laptop',
                listScopes: true,
            })
        ).toEqual([
            { label: 'Account', value: 'sam@acme.co' },
            { label: 'Organization', value: 'chosen on the approval page' },
            { label: 'From', value: 'this computer (sams-laptop)' },
            { label: 'Access', value: '2 permissions: cloud:read automations:write' },
        ]);
    });

    it('says one permission', () => {
        expect(
            signInRequestRows({
                account: null,
                organization: 'acme',
                code: 'ABCD-EFGH',
                scopes: ['cloud:read'],
                computer: 'sams-laptop',
                listScopes: false,
            }).at(-1)
        ).toEqual({
            label: 'Access',
            value: '1 permission, listed under Details on the approval page',
        });
    });
});

describe('signInWithDevice', () => {
    it("asks for every read scope the CLI's commands need, even ones Cloud does not advertise", async () => {
        // Cloud advertises drive:read and memory:read only; messages:read is asked for on request.
        const server = fakeServer((call) => {
            if (call.url === `${APP}/api/oauth/device_authorization`)
                return {
                    status: 200,
                    body: {
                        device_code: 'device-1',
                        user_code: 'ABCD-EFGH',
                        expires_in: 600,
                        interval: 5,
                        verification_uri: `${APP}/device`,
                    },
                };
            if (call.url === `${APP}/api/oauth/token`) return { status: 200, body: tokenReply };
            return undefined;
        });

        await signInWithDevice(runtime(server.fetch), {
            appUrl: APP,
            apiBaseUrl: API,
            organization: null,
            extraScopes: [],
        });

        const start = server.calls.find((call) => call.url.endsWith('/device_authorization'));
        const asked = (start?.body?.get('scope') ?? '').split(' ');
        expect(CLI_READS).toContain('messages:read');
        expect(asked).toEqual(expect.arrayContaining([...CLI_READS]));
    });

    it('requests only explicit credit authority for a separate operator login', async () => {
        const server = fakeServer((call) => {
            if (call.url.endsWith('/device_authorization'))
                return {
                    status: 200,
                    body: {
                        device_code: 'device',
                        user_code: 'ABCD-EFGH',
                        expires_in: 600,
                        verification_uri: `${APP}/device`,
                    },
                };
            if (call.url.endsWith('/token'))
                return { status: 200, body: { ...tokenReply, scope: 'admin:credits' } };
            return undefined;
        });
        const login = await signInWithDevice(runtime(server.fetch), {
            appUrl: APP,
            apiBaseUrl: API,
            organization: null,
            purpose: 'operator',
            scopes: ['admin:credits'],
        });
        const start = server.calls.find((call) => call.url.endsWith('/device_authorization'));
        expect(start?.body?.get('resource')).toBe(`${APP}/api/internal/admin/mcp`);
        expect(start?.body?.get('scope')).toBe('admin:credits');
        expect(login.resource).toBe(`${APP}/api/internal/admin/mcp`);
        expect(login.scopes).toEqual(['admin:credits']);
    });
    it('polls as dexto-cli until approved, slowing down when asked', async () => {
        const replies = [
            { status: 400, body: { error: 'authorization_pending' } },
            { status: 400, body: { error: 'slow_down' } },
            { status: 200, body: tokenReply },
        ];
        const server = fakeServer((call) => {
            if (call.url === `${APP}/api/oauth/device_authorization`)
                return {
                    status: 200,
                    body: {
                        device_code: 'device-1',
                        user_code: 'ABCD-EFGH',
                        expires_in: 600,
                        interval: 5,
                        verification_uri: `${APP}/device`,
                        verification_uri_complete: `${APP}/device?code=ABCD-EFGH`,
                    },
                };
            if (call.url === `${APP}/api/oauth/token`) return replies.shift();
            return undefined;
        });
        const slept: number[] = [];
        const fake = runtime(server.fetch, {
            sleep: async (ms) => {
                slept.push(ms);
            },
        });

        const signedIn = await signInWithDevice(fake, {
            appUrl: APP,
            apiBaseUrl: API,
            organization: null,
            extraScopes: [],
        });

        const start = server.calls.find((call) => call.url.endsWith('/device_authorization'));
        expect(start?.body?.get('client_id')).toBe(DEXTO_CLI_CLIENT_ID);
        expect(start?.body?.get('scope')).toBe(
            [
                ...new Set([
                    'drive:read',
                    'memory:read',
                    ...CLI_READS,
                    'sessions:write',
                    'projects:write',
                ]),
            ].join(' ')
        );
        expect(server.calls.some((call) => call.url.endsWith('/register'))).toBe(false);
        const polls = server.calls.filter((call) => call.url === `${APP}/api/oauth/token`);
        expect(polls.map((call) => call.body?.get('grant_type'))).toEqual([
            'urn:ietf:params:oauth:grant-type:device_code',
            'urn:ietf:params:oauth:grant-type:device_code',
            'urn:ietf:params:oauth:grant-type:device_code',
        ]);
        expect(polls.every((call) => call.body?.get('client_id') === DEXTO_CLI_CLIENT_ID)).toBe(
            true
        );
        expect(slept).toEqual([5000, 5000, 10000]);
        expect(fake.notes.join('\n')).toContain('ABCD-EFGH');
        expect(fake.notes.join('\n')).toContain(
            'Only approve this if you just started this sign-in'
        );
        expect(fake.prompts).toEqual([
            expect.objectContaining({ kind: 'device', userCode: 'ABCD-EFGH' }),
        ]);
        // The prompt carries the request itself, so the terminal can show what the page will.
        const [prompt] = fake.prompts;
        if (prompt?.kind !== 'device') throw new Error('Expected a device prompt');
        const requested = server.calls
            .find((call) => call.url === `${APP}/api/oauth/device_authorization`)
            ?.body?.get('scope');
        expect(prompt.scopes.join(' ')).toBe(requested);
        // Whoever relays the link learns when the code stops working (DEXTO-4386).
        expect(Math.abs(Date.parse(prompt.expiresAt) - Date.now() - 600_000)).toBeLessThan(5_000);
        expect(fake.notes.join('\n')).toContain(
            `The code expires in 10 minutes, at ${prompt.expiresAt}.`
        );
        expect(signedIn.clientId).toBe(DEXTO_CLI_CLIENT_ID);
    });

    it('keeps polling through a dropped connection and a server error, as the code is still valid', async () => {
        let polls = 0;
        const server = fakeServer((call) => {
            if (call.url.endsWith('/device_authorization'))
                return {
                    status: 200,
                    body: {
                        device_code: 'd',
                        user_code: 'U',
                        expires_in: 600,
                        verification_uri: `${APP}/device`,
                    },
                };
            if (call.url.endsWith('/token')) {
                polls += 1;
                if (polls === 1) throw new TypeError('fetch failed');
                return { status: 200, body: tokenReply };
            }
            return undefined;
        });
        // A gateway error from the edge comes as HTML, not as an OAuth error.
        const fetch: typeof globalThis.fetch = async (input, init) =>
            String(input).endsWith('/token') && polls === 1
                ? ((polls += 1), new Response('<html>502 Bad Gateway</html>', { status: 502 }))
                : server.fetch(input, init);

        const signedIn = await signInWithDevice(runtime(fetch), {
            appUrl: APP,
            apiBaseUrl: API,
            organization: null,
            extraScopes: [],
        });

        expect(polls).toBe(3);
        expect(signedIn.clientId).toBe(DEXTO_CLI_CLIENT_ID);
    });

    it('says when the person declined', async () => {
        const server = fakeServer((call) => {
            if (call.url.endsWith('/device_authorization'))
                return {
                    status: 200,
                    body: {
                        device_code: 'd',
                        user_code: 'U',
                        expires_in: 600,
                        verification_uri: `${APP}/device`,
                    },
                };
            if (call.url.endsWith('/token'))
                return { status: 400, body: { error: 'access_denied' } };
            return undefined;
        });

        await expect(
            signInWithDevice(runtime(server.fetch), {
                appUrl: APP,
                apiBaseUrl: API,
                organization: null,
                extraScopes: [],
            })
        ).rejects.toMatchObject({ reason: 'declined', message: 'Sign-in was declined.' });
    });
});

const saved: OAuthLogin = {
    kind: 'oauth',
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresAt: '2026-10-31T00:00:00.000Z',
    clientId: 'client_registered',
    appUrl: APP,
    apiBaseUrl: API,
    resource: `${APP}/mcp`,
    tokenEndpoint: `${APP}/api/oauth/token`,
    scopes: ['cloud:read'],
    savedAt: '2026-10-30T00:00:00.000Z',
    signedInAs: null,
    cloudProject: { id: 'prj_1', name: 'Main' },
};

describe('refreshSignIn', () => {
    it('trades the refresh token as the client that signed in', async () => {
        const server = fakeServer((call) =>
            call.url === `${APP}/api/oauth/token`
                ? { status: 200, body: { ...tokenReply, access_token: 'access-2' } }
                : undefined
        );

        const refreshed = await refreshSignIn(runtime(server.fetch), saved);

        const body = server.calls[0]?.body;
        expect(body?.get('grant_type')).toBe('refresh_token');
        expect(body?.get('refresh_token')).toBe('refresh-1');
        expect(body?.get('client_id')).toBe('client_registered');
        expect(body?.get('resource')).toBe(`${APP}/mcp`);
        expect(refreshed).toMatchObject({
            accessToken: 'access-2',
            refreshToken: 'refresh-1',
            clientId: 'client_registered',
            signedInAs: { organization: { slug: 'acme' } },
            cloudProject: { id: 'prj_1', name: 'Main' },
        });
    });

    it('asks to sign in again when the refresh token was refused', async () => {
        const server = fakeServer(() => ({ status: 400, body: { error: 'invalid_grant' } }));

        await expect(refreshSignIn(runtime(server.fetch), saved)).rejects.toThrow(
            'Your Dexto sign-in has expired. Run dexto login, or pass --api-key.'
        );
    });
});

describe('endSignIn', () => {
    it('revokes the refresh token on the server', async () => {
        const server = fakeServer((call) =>
            call.url === `${APP}/api/oauth/revoke` ? { status: 200, body: null } : undefined
        );

        await expect(endSignIn(runtime(server.fetch), saved)).resolves.toEqual({
            status: 'ended',
        });
        const revoke = server.calls.find((call) => call.url.endsWith('/revoke'));
        expect(Object.fromEntries(revoke?.body ?? [])).toEqual({
            client_id: 'client_registered',
            token: 'refresh-1',
            token_type_hint: 'refresh_token',
        });
    });

    it('reports a failure instead of throwing', async () => {
        const server = fakeServer(() => ({ status: 503, body: { error: 'unavailable' } }));

        await expect(endSignIn(runtime(server.fetch), saved)).resolves.toMatchObject({
            status: 'failed',
        });
    });
});

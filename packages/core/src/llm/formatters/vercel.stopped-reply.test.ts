import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createCohere } from '@ai-sdk/cohere';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createVertex } from '@ai-sdk/google-vertex';
import { createVertexAnthropic } from '@ai-sdk/google-vertex/anthropic';
import { createGroq } from '@ai-sdk/groq';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createXai } from '@ai-sdk/xai';
import type { LLMProvider } from '@dexto/llm';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { generateText, type LanguageModel } from 'ai';
import { describe, expect, it } from 'vitest';
import type { InternalMessage } from '../../context/types.js';
import { prepareModelVisibleMessages, STOPPED_REPLY_MARK } from '../../context/utils.js';
import { createMockLogger } from '../../logger/v2/test-utils.js';
import { VercelMessageFormatter } from './vercel.js';

const AT_THE_NETWORK = 'request reached the network stub';
const key = { apiKey: 'test-key' };

const vertexSettings = {
    location: 'global',
    project: 'test',
    googleAuthOptions: {
        authClient: { getAccessToken: async () => ({ token: 'test' }) } as never,
    },
};

const routes: [string, LLMProvider, (fetch: typeof globalThis.fetch) => LanguageModel][] = [
    ['OpenAI Responses', 'openai', (fetch) => createOpenAI({ ...key, fetch }).responses('m')],
    ['OpenAI Chat', 'openai', (fetch) => createOpenAI({ ...key, fetch }).chat('m')],
    [
        'OpenAI-compatible',
        'openai-compatible',
        (fetch) =>
            createOpenAICompatible({ ...key, baseURL: 'https://x.test', name: 'x', fetch })('m'),
    ],
    [
        'OpenRouter',
        'openrouter',
        // Its metadata type allows undefined, which LanguageModel's doesn't.
        (fetch) => createOpenRouter({ ...key, fetch }).chat('m') as LanguageModel,
    ],
    ['Anthropic', 'anthropic', (fetch) => createAnthropic({ ...key, fetch })('m')],
    ['Google', 'google', (fetch) => createGoogleGenerativeAI({ ...key, fetch })('m')],
    ['Vertex', 'vertex', (fetch) => createVertex({ ...vertexSettings, fetch })('m')],
    [
        'Claude on Vertex',
        'vertex',
        (fetch) => createVertexAnthropic({ ...vertexSettings, fetch })('m'),
    ],
    [
        'Bedrock',
        'bedrock',
        (fetch) => createAmazonBedrock({ ...key, region: 'us-east-1', fetch })('m'),
    ],
    ['Groq', 'groq', (fetch) => createGroq({ ...key, fetch })('m')],
    ['xAI', 'xai', (fetch) => createXai({ ...key, fetch })('m')],
    ['Cohere', 'cohere', (fetch) => createCohere({ ...key, fetch })('m')],
];

const history: InternalMessage[] = [
    { role: 'user', content: [{ type: 'text', text: 'Tell me a story' }] },
    {
        role: 'assistant',
        content: [{ type: 'text', text: 'Once upon a' }],
        assistantOutput: { status: 'stopped', reason: 'user_stopped' },
        reasoning: 'Half a thought',
        reasoningMetadata: { anthropic: { signature: 'half-signature' } },
        toolCalls: [
            {
                id: 'call-never-ran',
                type: 'function',
                function: { name: 'look_up', arguments: '{"q' },
            },
        ],
    },
    { role: 'user', content: [{ type: 'text', text: 'Do something else' }] },
];

describe('a stopped reply in the request each provider gets', () => {
    it.each(routes)('%s', async (_name, provider, createModel) => {
        const bodies: string[] = [];
        const model = createModel(async (_url, init) => {
            bodies.push(String(init?.body));
            throw new Error(AT_THE_NETWORK);
        });
        const messages = new VercelMessageFormatter(createMockLogger()).format(
            prepareModelVisibleMessages(history).messages,
            { provider, model: 'm' },
            null
        );

        await expect(generateText({ model, messages, maxRetries: 0 })).rejects.toThrow(
            AT_THE_NETWORK
        );

        expect(bodies).toHaveLength(1);
        const body = bodies[0] ?? '';
        const at = ['Tell me a story', 'Once upon a', STOPPED_REPLY_MARK, 'Do something else'].map(
            (text) => body.indexOf(text)
        );
        expect(at).not.toContain(-1);
        expect(at).toEqual([...at].sort((a, b) => a - b));
        expect(body).not.toMatch(/Half a thought|half-signature|call-never-ran/);
    });
});

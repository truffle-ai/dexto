# Dexto Cloud SDK for TypeScript

Use `@dexto/cloud-client` from a TypeScript backend to call Dexto Cloud. Get a developer key
from your [Cloud project](https://app.dexto.ai/cloud).

```sh
npm install @dexto/cloud-client
```

```ts
import { createCloudClient } from '@dexto/cloud-client';

const apiKey = process.env.DEXTO_API_KEY;
if (!apiKey) throw new Error('Set DEXTO_API_KEY.');

const cloud = createCloudClient({ apiKey });
const { text } = await cloud.models.generateText({
    model: 'openai/gpt-5.6-luna',
    prompt: 'Explain HTTP caching in one sentence.',
});
console.log(text);
```

- `cloud.models` discovers models, streams text, and produces structured output that you can validate with a Zod 4 schema.
- `cloud.agents` manages agents, sends messages to persistent sessions, and reads runs, events, and approvals.
- `cloud.media`, `cloud.sandboxes`, `cloud.search`, and `cloud.files` provide media generation, computers, web search and fetch, and project storage.
- `cloud.sites`, `cloud.functions`, `cloud.automations`, `cloud.environments`, and `cloud.secrets` manage deployment resources and scheduled work.

Cursor-paginated lists expose `.iterate()`. Agent runs, media generations, and environment builds
offer `.wait()` with a timeout and optional `AbortSignal`. Cancelling a wait leaves the Cloud operation
running.

## Authentication and typed HTTP access

Your developer key identifies the project. To act on behalf of a person, use
`createCloudClient({ apiBaseUrl, token, cloudProject })`, where `token` can be an async function
that gets their current OAuth access token. Keep credentials on the server.

Use the typed HTTP methods for direct access to the public OpenAPI contract.

```ts
import { unwrap } from '@dexto/cloud-client';

const models = await unwrap(await cloud.GET('/v1/models'));
```

Resource methods and `unwrap` throw `CloudApiError` for API errors. It includes the HTTP status,
Cloud error code, request ID, and any retry information the server provided.

See the [TypeScript SDK guide](https://www.dexto.ai/docs/platform/api/sdk/) and the
[OpenAPI document](https://api.dexto.ai/v1/openapi.json) for more examples and request types.
Use your app's HTTP client to call a URL served by a Function you deploy.

Regenerate the types after changes to the public API.

```sh
pnpm --filter @dexto/cloud-client sync
```

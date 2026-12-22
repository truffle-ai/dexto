# @dexto/cloud-client

## 1.25.5

## 1.25.4

## 1.25.3

## 1.25.2

## 1.25.1

## 1.25.0

## 1.24.0

### Minor Changes

- ab44add: Add typed Cloud resource methods for models, agents, media, sandboxes, search, files, deployments, and other public APIs. Generate and validate structured output, stream model text and agent events, paginate lists lazily, and wait for background work with a deadline. The typed HTTP methods and existing authentication options remain available.

## 1.23.0

## 1.22.8

## 1.22.7

## 1.22.6

## 1.22.5

## 1.22.4

## 1.22.3

## 1.22.2

## 1.22.1

## 1.22.0

### Minor Changes

- dfeb7d4: Add a separately authorized operator CLI for bounded credit grants and grant history.

## 1.21.6

### Patch Changes

- 550ae43: Add `dexto cloud environments` (`list`, `get`, `create`, `update`, `rebuild`, `builds list`, `builds get`) to manage Environments and their builds from the CLI, ported from the cli-2.0 line (DEXTO-3200). The `/v1` client types now include the Environment routes.
- 550ae43: Set up a Project without hand-built calls (DEXTO-4503). `dexto cloud environments update "$ENVIRONMENT_ID" --setup-script setup.sh` replaces only an Environment's setup script and keeps the rest of its spec, sending nothing when the script is already saved. `dexto projects instructions set "$PROJECT" --file AGENTS.md` saves a Project's instructions as a new version of the `AGENTS.md` in its Project folder. Environment writes now ask for `cloud:write` before they send anything, and the `/v1` client types are synced with the served OpenAPI document.

## 1.21.5

## 1.21.4

## 1.21.3

## 1.21.2

## 1.21.1

## 1.21.0

## 1.20.0

## 1.19.10

### Patch Changes

- 97ca497: Show the server-provided Site address and create or update action before publishing, and support a dry run.

## 1.19.9

## 1.19.8

## 1.19.7

### Patch Changes

- 1f9b644: `dexto publish --visibility restricted` publishes a Site that only you, Owners, Admins and people you share it with can open. The help and error text list the four visibilities, and the result says who can open the Site. The client's Site types include the `restricted` visibility.

## 1.19.6

## 1.19.5

## 1.19.4

## 1.19.3

## 1.19.2

## 1.19.1

## 1.19.0

## 1.18.1

## 1.18.0

### Minor Changes

- 9a75f3a: A signed-in person's Dexto Skills library joins local skill discovery:
    - `dexto`: each session syncs the library into `~/.dexto/cloud-skills` (only Skills whose files changed download; Skills that left the library are removed; offline keeps the last copy with one warning; with no person signed in the copy is removed). `dexto skills sync` syncs on demand. `--api-key -` reads the key from stdin, and `--api-key` with no value asks for it. The coding agent ships an `import-chats` skill for `dexto chat local` and `dexto chat import`.
    - `@dexto/agent-management`: `~/.dexto/cloud-skills` is the last standalone skill root, with source `cloud`, so a local Skill of the same name wins. `getStandaloneSkillPaths` is exported.
    - `@dexto/cloud-client`: `GET /v1/skills` and `GET /v1/skills/{skill_id}/bundle`.

- 9a75f3a: Support for dexto 2.0's sign-in:
    - `@dexto/agent-management`: the Dexto sign-in store and OAuth client (`dextoAccounts`, `dextoSignIn`, `dextoCloud`), Dexto models on the sign-in (`dextoGateway`, used by `createModelAuthResolver` for `dexto-nova`), and the Dexto MCP for local sessions (`dextoMcp`). `isDextoAuthenticated` and `canUseDextoProvider` read the sign-in; `getDextoApiKeyFromAuth` is removed.
    - `@dexto/cloud-client`: new, a typed client for Dexto's public `/v1` API.
    - `@dexto/tui`: the host's sign-in services are `currentSignIn`, `signIn`, `signOut` and `dextoCreditBalance`, replacing 1.x's login internals.

### Patch Changes

- 9a75f3a: `dexto trace list`, `dexto trace view <run_id>` and `dexto span list <run_id>` are back, on Dexto's public `/v1/traces` API: 1.x's filters (`--period`, `--status`, `--session`, `--name`, `--sort`, `--limit`) under the 2.0 output contract (tables at a terminal, JSON with `--json` or when piped). `dexto trace <run_id>` is now `dexto trace view <run_id>`, and the JSON is the `/v1/traces` objects rather than 1.x's `{ traces }`, `{ trace }` and `{ spans }`. The client covers the run trace operations.
- 9a75f3a: The client covers Dexto's synced chat operations (`/v1/synced_chats`, its moves and messages) from the current `/v1` OpenAPI document, and a `CloudApiError` carries `retryAfterSeconds` from the response's `Retry-After` header.
- 9a75f3a: Three string clean-ups no longer slow down badly on long runs of the same character: trimming trailing slashes from the Cloud API base URL, redacting credentials in a resource URI that is not a valid URL, and joining a multi-line tool argument onto one row.

# @dexto/client-sdk

## 1.25.5

## 1.25.4

## 1.25.3

## 1.25.2

## 1.25.1

## 1.25.0

## 1.24.0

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

## 1.21.6

## 1.21.5

## 1.21.4

## 1.21.3

## 1.21.2

## 1.21.1

## 1.21.0

## 1.20.0

## 1.19.10

## 1.19.9

## 1.19.8

## 1.19.7

## 1.19.6

## 1.19.5

## 1.19.4

## 1.19.3

## 1.19.2

## 1.19.1

## 1.19.0

## 1.18.1

## 1.18.0

## 1.17.0

### Patch Changes

- 27c0032: **Upgrade note: the local API server now checks Origin and Host.** Frontends on another port, scripts sending simple POST requests, and unauthenticated clients using a non-loopback Host may need configuration after upgrading.

    For a frontend at another origin, allow its exact origin when starting the server:

    ```bash
    DEXTO_ALLOWED_ORIGINS=http://localhost:5173 dexto --mode server
    ```

    For a POST with no body or `text/plain`, add the request header:

    ```bash
    curl -X POST -H 'X-Dexto-Request: 1' http://localhost:3001/api/message
    ```

    For an unauthenticated server accessed using a non-loopback Host name, allow that name:

    ```bash
    DEXTO_ALLOWED_HOSTS=myhost dexto --mode server
    ```

    Validate Origin and Host on the local API server and require a non-simple header on state-changing requests.

    Behavior changes:
    - Browser origins are trusted per origin, not per host: only the server's own origin (the `Origin` host and port match the request `Host`) and origins listed in `DEXTO_ALLOWED_ORIGINS` are accepted. Pages on other `localhost`/`127.0.0.1`/`[::1]` ports are no longer trusted, and CORS headers are sent only for `DEXTO_ALLOWED_ORIGINS`. A frontend on another port must be added to `DEXTO_ALLOWED_ORIGINS`.
    - Any request with an untrusted `Origin` (or `Origin: null`) is rejected with `403`. `POST`/`PUT`/`PATCH`/`DELETE` requests are also rejected when `Sec-Fetch-Site` is `same-site` or `cross-site` from an origin not in `DEXTO_ALLOWED_ORIGINS`, or when they send none of `Authorization`, `X-Dexto-Request`, or a non-simple `Content-Type` (for example `application/json`). `@dexto/client-sdk` now sends `X-Dexto-Request: 1`; scripts that POST without a body or with `text/plain` need to add that header.
    - When the server runs without auth (no API key, not production, no `DEXTO_SERVER_REQUIRE_AUTH`), requests must use a loopback `Host` header (`localhost`, `127.x.x.x`, `0.0.0.0`, `[::1]`). Other names can be allowed with `DEXTO_ALLOWED_HOSTS`.

## 1.16.6

## 1.16.5

## 1.16.4

## 1.16.3

## 1.16.2

## 1.16.1

## 1.16.0

## 1.15.0

## 1.14.6

## 1.14.5

## 1.14.4

## 1.14.3

### Patch Changes

- dbb401d: Update dependencies with published security advisories: `hono` 4.13.13, `@hono/node-server` 1.19.17, `tar` 7.5.22, `undici` 7.30.1, `ws` 8.22.0, `nanoid` 5.1.16 and `esbuild` 0.28. The AI SDK packages in `@dexto/core` are pinned to releases that use `@ai-sdk/provider-utils` 3.0.30, because 3.0.31 and later depend on `undici` 5, which has unpatched advisories.

    Telemetry now requires the OpenTelemetry 2.x SDK (`@opentelemetry/core`, `resources` and `sdk-trace-base` 2.12; `sdk-node`, `instrumentation-http` and the trace exporters 0.223; `instrumentation-undici` 0.33). The OpenTelemetry 1.x packages carry the advisories this release fixes, so they are no longer supported. The `dexto` CLI ships these packages itself and needs no action. Hosts that install the optional OpenTelemetry peer dependencies of `@dexto/core` themselves must upgrade them to these versions before enabling telemetry.

## 1.14.2

## 1.14.1

## 1.14.0

### Minor Changes

- 18beacd: Add authenticated Cloud capability sources, search, and describe commands with JSON output and an isolated discovery SDK export. Preserve the platform origin of saved credentials.

## 1.13.5

## 1.13.4

## 1.13.3

## 1.13.2

## 1.13.1

## 1.13.0

## 1.12.1

## 1.12.0

## 1.11.0

## 1.10.4

## 1.10.3

## 1.10.2

## 1.10.1

## 1.10.0

## 1.9.8

## 1.9.7

## 1.9.6

## 1.9.5

## 1.9.4

## 1.9.3

## 1.9.2

## 1.9.1

## 1.9.0

## 1.8.12

## 1.8.11

## 1.8.10

## 1.8.9

## 1.8.8

## 1.8.7

## 1.8.6

## 1.8.5

## 1.8.4

## 1.8.3

## 1.8.2

## 1.8.1

## 1.8.0

### Minor Changes

- 241875a: Rebuild runtime storage, skills, workspace-backed tools, and turn execution architecture.

## 1.7.2

## 1.7.1

## 1.7.0

## 1.6.27

## 1.6.26

## 1.6.25

## 1.6.24

## 1.6.23

## 1.6.22

### Patch Changes

- 3bf5549: Add media-aware filesystem reads and resource-backed multimodal handling.

    This expands supported file type capabilities for audio, video, and document inputs, preserves resource references for history and UI rehydration, and updates prompt/session handling to project multimodal content more reliably across core, server, and WebUI flows.

## 1.6.21

### Patch Changes

- f70d03c: Fix recursive JSON OpenAPI docs to match runtime contracts and tighten MCP tool input typing.
- 5123a32: Tighten OpenAPI route contracts and preserve emitted Hono client response types for non-2xx JSON branches.
- c51501e: Fix local server smoke regressions in prompt/resource serialization, A2A task cancel handling, and custom agent install/switch registry behavior.

## 1.6.20

## 1.6.19

## 1.6.18

## 1.6.17

## 1.6.16

## 1.6.15

## 1.6.14

## 1.6.13

## 1.6.12

## 1.6.11

## 1.6.10

## 1.6.9

## 1.6.8

## 1.6.7

### Patch Changes

- 785978b: Fix upload standalone bianries release tag finding logic

## 1.6.6

### Patch Changes

- 7e2bcd2: fix windows escape sequence

## 1.6.5

### Patch Changes

- 60aab0e: Fix windows build for binary distribution

## 1.6.4

### Patch Changes

- 7cb9082: Bump to test binary distribution

## 1.6.3

## 1.6.2

## 1.6.1

### Patch Changes

- 112dadf: - CLI/TUI: cleaner overlays (selectors, approvals, elicitation) with consistent sizing to reduce flicker on small terminals.
    - Tools: richer pre-approval previews (files/diffs, bash commands, plans) and clearer tool output formatting in message history.
    - Filesystem approvals: directory access checks now handle symlinks/realpaths consistently so approved directories actually work (e.g. `/tmp` on macOS).
    - ask_user: wizard-style elicitation flow with a deterministic schema contract (field `title`/`description` + `x-dexto.stepLabel`).
    - Reliability & build: deterministic `http_request` tests (no network) and faster builds by separating JS bundling from DTS generation.

## 1.6.0

### Minor Changes

- facabe1: Rebuild DI + image-based config resolution

    This release rebuilds Dexto’s core/runtime to be DI-first, and moves YAML/config concerns into a dedicated adapter layer.

    **Highlights**
    - **DI-first `@dexto/core`**: `DextoAgent` is now constructed with concrete dependencies (logger, storage backends, tools, plugins, compaction strategy). Core no longer creates these from YAML.
    - **New `@dexto/agent-config` package**: owns the YAML/Zod schemas and provides the “YAML → validated config → resolved services → `DextoAgentOptions`” pipeline (including image loading + defaults).
    - **Images define the YAML surface**: agents can reference an `image:` (e.g. `@dexto/image-local`) that provides defaults + factories for tools/plugins/compaction/storage. The CLI can install/manage images in the user image store (`~/.dexto/images` by default).
    - **New `@dexto/storage` package**: extracted concrete storage implementations out of core. Core keeps storage interfaces + `StorageManager`; images/hosts provide implementations.
    - **Tools refactor**: tool packs are now configured via image tool factories; tool execution uses a required `ToolExecutionContext`. Built-in tools ship via **new** `@dexto/tools-builtins`.
    - **Agent events**: event bus is no longer exposed directly; use `agent.on()/off()` and `agent.registerSubscriber()` (server SSE/webhook subscribers updated).

    **Breaking/migration notes**
    - Programmatic usage must construct the agent via `new DextoAgent({ ...runtimeSettings, logger, storage, tools, plugins, compaction })` (the old config-first construction path is removed).
    - Config/YAML usage should go through `@dexto/agent-management` (load/enrich) + `@dexto/agent-config` (validate + resolve services + `toDextoAgentOptions()`).
    - Server “save/apply config” endpoints now rely on host-owned config paths (core no longer tracks file paths and no longer supports `agent.reload()`).

## 1.5.8

## 1.5.7

## 1.5.6

### Patch Changes

- 042f4f0: ### CLI Improvements
    - Add `/export` command to export conversations as Markdown or JSON
    - Add `Ctrl+T` toggle for task list visibility during processing
    - Improve task list UI with collapsible view near the processing message
    - Fix race condition causing duplicate rendering (mainly visible with explore tool)
    - Don't truncate `pattern` and `question` args in tool output display

    ### Bug Fixes
    - Fix build script to preserve `.dexto` storage (conversations, logs) during clean builds
    - Fix `@dexto/tools-todo` versioning - add to fixed version group in changeset config

    ### Configuration Changes
    - Remove approval timeout defaults - now waits indefinitely (better UX for CLI)
    - Add package versioning guidelines to AGENTS.md

## 1.5.5

## 1.5.4

## 1.5.3

## 1.5.2

## 1.5.1

## 1.5.0

### Minor Changes

- e7722e5: Minor version bump for new release with bundler, custom tool pkgs, etc.

## 1.4.0

## 1.3.0

### Minor Changes

- eb266af: Migrate WebUI from next-js to vite. Fix any typing in web UI. Improve types in core. minor renames in event schemas

## 1.2.6

## 1.2.5

### Patch Changes

- 8f373cc: Migrate server API to Hono framework with feature flag
    - Migrated Express server to Hono with OpenAPI schema generation
    - Added DEXTO_USE_HONO environment variable flag (default: false for backward compatibility)
    - Fixed WebSocket test isolation by adding sessionId filtering
    - Fixed logger context to pass structured objects instead of stringified JSON
    - Fixed CI workflow for OpenAPI docs synchronization
    - Updated documentation links and fixed broken API references

- f28ad7e: Migrate webUI to use client-sdk, add agents.md file to webui,improve types in apis for consumption
- a35a256: Migrate from WebSocket to Server-Sent Events (SSE) for real-time streaming
    - Replace WebSocket with SSE for message streaming via new `/api/message-stream` endpoint
    - Refactor approval system from event-based providers to simpler handler pattern
    - Add new APIs for session approval
    - Move session title generation to a separate API
    - Add `ApprovalCoordinator` for multi-client SSE routing with sessionId mapping
    - Add stream and generate methods to DextoAgent and integ tests for itq=

- 5a26bdf: Update hono server to chain apis to keep type info, update client sdk to be fully typed
- ac649fd: Fix error handling and UI bugs, add gpt-5.1, gemini-3

## 1.2.4

### Patch Changes

- cd706e7: bump up version after fixing node-machine-id
- Updated dependencies [cd706e7]
    - @dexto/core@1.2.4

## 1.2.3

### Patch Changes

- 5d6ae73: Bump up version to fix bugs
- Updated dependencies [5d6ae73]
    - @dexto/core@1.2.3

## 1.2.2

### Patch Changes

- @dexto/core@1.2.2

## 1.2.1

### Patch Changes

- @dexto/core@1.2.1

## 1.2.0

### Patch Changes

- Updated dependencies [b51e4d9]
- Updated dependencies [a27ddf0]
- Updated dependencies [155813c]
- Updated dependencies [1e25f91]
- Updated dependencies [3a65cde]
- Updated dependencies [5ba5d38]
- Updated dependencies [930a4ca]
- Updated dependencies [ecad345]
- Updated dependencies [930d75a]
    - @dexto/core@1.2.0

## 1.1.11

### Patch Changes

- 01167a2: Refactors
- Updated dependencies [c40b675]
- Updated dependencies [015100c]
- Updated dependencies [0760f8a]
- Updated dependencies [5cc6933]
- Updated dependencies [40f89f5]
- Updated dependencies [3a24d08]
- Updated dependencies [01167a2]
- Updated dependencies [a53b87a]
- Updated dependencies [24e5093]
- Updated dependencies [c695e57]
- Updated dependencies [0700f6f]
- Updated dependencies [0a5636c]
- Updated dependencies [35d48c5]
    - @dexto/core@1.1.11

## 1.1.10

### Patch Changes

- @dexto/core@1.1.10

## 1.1.9

### Patch Changes

- Updated dependencies [27778ba]
    - @dexto/core@1.1.9

## 1.1.8

### Patch Changes

- Updated dependencies [d79d358]
    - @dexto/core@1.1.8

## 1.1.7

### Patch Changes

- @dexto/core@1.1.7

## 1.1.6

### Patch Changes

- @dexto/core@1.1.6

## 1.1.5

### Patch Changes

- 795c7f1: feat: Add @dexto/client-sdk package
    - New lightweight cross-environment client SDK
    - HTTP + optional WebSocket support for messaging
    - Streaming and non-streaming message support
    - Session management, LLM config/catalog access
    - MCP tools integration and search functionality
    - Real-time events support
    - Comprehensive TypeScript types and validation
    - Unit tests and documentation included

- 09b8e33: Fix minor comments
- Updated dependencies [e2bd0ce]
- Updated dependencies [11cbec0]
- Updated dependencies [795c7f1]
- Updated dependencies [9d7541c]
    - @dexto/core@1.1.5

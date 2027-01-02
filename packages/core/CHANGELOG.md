# @dexto/core

## 1.25.5

### Patch Changes

- 601d936: Show the host's message to the model when an approval times out, as every other denied or cancelled approval already does.
- 82bb11d: After a reply is stopped, the next request carries the text that was already written, with a note that it was stopped. Before, the model didn't know it. Replies cut off by an error are still left out.
    - @dexto/llm@1.25.5

## 1.25.4

### Patch Changes

- 3c27e1e: Use `DEXTO_API_KEY` before a saved sign-in, as the CLI docs say, so a key set for a run acts and bills as its own account and organization instead of whatever sign-in is saved on the machine. `dexto whoami` notes a saved sign-in that the key overrides.

    A `DEXTO_API_KEY` in a project `.env` now beats the user's sign-in, which changes which organization gets billed.
    - @dexto/llm@1.25.4

## 1.25.3

### Patch Changes

- 0743717: End a cancelled run once even when a hook ignores the abort and times out, keep the original setup error when a `run:complete` subscriber throws, and stop a cancelled stream from releasing a newer run that took the session.
- 15edf2c: Keep a session busy until a cancelled stream unwinds, so a newer run never receives its late `run:complete` or loses its own completion to it.
    - @dexto/llm@1.25.3

## 1.25.2

### Patch Changes

- 7c3202f: A reply that the provider's content filter ends before any text or tool call (reasoning alone counts as no output) now fails the turn with its own error, `llm_content_filtered`, instead of completing as an answerless turn. It is not retried, and no empty assistant message is left in history, so the next turn works with providers that reject one. The step's `llm:response`, with its billed usage, is still emitted once. A reply filtered after visible text, and an aborted step, behave as before.
    - @dexto/llm@1.25.2

## 1.25.1

### Patch Changes

- @dexto/llm@1.25.1

## 1.25.0

### Patch Changes

- e300bdf: Choosing a model with no endpoint now uses its provider's default endpoint instead of keeping the previous model's custom `baseURL`. LLM switch updates accept `baseURL: null` to ask for the default endpoint; leaving `baseURL` out still keeps the current one. The TUI model picker and `dexto acp` model selection use it.
- 72c2292: Every tool's `__meta` schema drops `additionalProperties: true`, JSON Schema's default: other metadata keys stay allowed, and a Slack Project turn with 51 tools sends about 300 fewer input tokens per model call.
    - @dexto/llm@1.25.0

## 1.24.0

### Patch Changes

- @dexto/llm@1.24.0

## 1.23.0

### Patch Changes

- @dexto/llm@1.23.0

## 1.22.8

### Patch Changes

- 46883c5: Publish every @dexto/\* package and dexto through npm trusted publishing only, with provenance and no npm token (DEXTO-5355).
    - @dexto/llm@1.22.8

## 1.22.7

### Patch Changes

- dd1c029: Note in the @dexto/core README that releases carry npm provenance. This is the first release published through npm trusted publishing (DEXTO-4672).
    - @dexto/llm@1.22.7

## 1.22.6

### Patch Changes

- b2423a4: Preserve the model call request ID on its assistant message and response event when the response has exactly one model step.
- 2f79955: A second compaction no longer forgets what the first one summarized. Re-compaction now writes the new summary from the existing summary, the messages that summary kept and the turns since, so facts from before the first compaction, and the turns it kept, still reach the model after the chat compacts again. Before, the new summary was written only from the messages after the existing one and then replaced it, so anything only the first summary held was lost.
    - @dexto/llm@1.22.6

## 1.22.5

### Patch Changes

- 63bb38a: Manual compaction keeps the history when its summary would not shrink the context, so `/compact` on a short chat no longer grows it.
- 402e883: Let hosted runtimes require a named tool on a model step through the existing execution-control hook, with the same provider compatibility guard as required tool calls.
    - @dexto/llm@1.22.5

## 1.22.4

### Patch Changes

- 6a32494: A compaction summary that is too big for the model is now split in halves again and again until each part fits, instead of being retried in halves only once. A chat switched from a model with a large context window to a much smaller one (for example 1M to 200k tokens) now compacts before its first reply on the smaller model instead of stopping with `context_compaction_failed`. If a single message still does not fit, nothing is compacted and the full history is kept, as before.
    - @dexto/llm@1.22.4

## 1.22.3

### Patch Changes

- @dexto/llm@1.22.3

## 1.22.2

### Patch Changes

- @dexto/llm@1.22.2

## 1.22.1

### Patch Changes

- e7383ce: A failed compaction summary no longer compacts. The chat keeps its full history instead of a lossy fallback that kept only the last three user messages. A failed summary is retried once in two halves. If the history is over the model's context window and compaction still fails (for example, after switching to a smaller model), the turn stops before the model call with a clear `context_compaction_failed` error and leaves the history untouched. Before, that request was sent and failed with the provider's raw overflow error. The error is not retried automatically and emits no `context:compacted` event; its hints tell the person to send again or switch to a model with a larger window. The TUI clears its compacting indicator when a fatal error ends the turn.
    - @dexto/llm@1.22.1

## 1.22.0

### Patch Changes

- @dexto/llm@1.22.0

## 1.21.6

### Patch Changes

- @dexto/llm@1.21.6

## 1.21.5

### Patch Changes

- d086378: On the Dexto gateway (`dexto-nova`), a step's `reasoning_details` (OpenAI's encrypted reasoning, Claude's signed thinking) are stored and sent once per assistant message, not once per tool call. OpenRouter's client gives each parallel tool call the step's whole `reasoning_details` and joins the parts' copies into the next request, so a step with N tool calls stored and resent its reasoning N times. History already stored that way is sent with each item once.
    - @dexto/llm@1.21.5

## 1.21.4

### Patch Changes

- @dexto/llm@1.21.4

## 1.21.3

### Patch Changes

- @dexto/llm@1.21.3

## 1.21.2

### Patch Changes

- 3b32b70: Prevent `toJSON` methods from bypassing redaction, preserve nested error details, and bound deeply nested safe serialization.
    - @dexto/llm@1.21.2

## 1.21.1

### Patch Changes

- 9c42c9c: A compaction summary now records `firstPreservedMessageId`, the id of the first message it keeps, and `filterCompacted()` cuts the history at that message, dropping any earlier summary in between. A summary's `originalMessageCount` indexes its compaction's input, which is the full history for a manual compaction (`DextoAgent.compactContext`) and the model history, starting at the previous summary, for an overflow one. So an overflow re-compaction used to keep messages it had already summarized. If that message is no longer in the history, `filterCompacted()` keeps every remaining message before the summary rather than guessing with the count. Summaries without the id, including every summary written before this release, keep the count reading. `originalMessageCount` is still written for readers that haven't upgraded.
    - @dexto/llm@1.21.1

## 1.21.0

### Patch Changes

- 92d3f66: A tool call replayed onto an execution record that already failed now says why it failed, using the error stored on the record, instead of only `Tool execution already failed: <id>`. A host that fails a row an interrupted try left running (its effects unknown) can tell the model that.
- e9283f4: Telemetry spans no longer turn whole objects into text. A traced method's result or argument that is a class instance (a session, a service, a client) is recorded as `[ClassName]` without being read; a `Date` is recorded as its time and an `Error` as its name and message, and a value that cannot be read (a revoked Proxy) as `[Unserializable value]` without failing the call. With a `maxLen`, `safeStringify` now stops reading a value once it has about that length: it reads each array item, Map entry and object key only while that budget is left (enumerating a plain object's keys still takes time proportional to how many it has), reads a string only up to the budget plus 1,024 characters, and writes an object it reaches again as `[Shared]`. A string is never cut inside a run of token characters, so a JWT or key that runs across the cut is redacted whole (a run over 64 KB is left out from its start). Without a `maxLen`, the output is unchanged. Before, `createSession` and `getSession` encoded the whole `ChatSession` graph (often tens of MB) on every call, only to keep its first 8,192 characters.

    A replayed tool call whose execution record failed with an empty error now says `Tool execution already failed: <id>`, without a trailing colon.
    - @dexto/llm@1.21.0

## 1.20.0

### Patch Changes

- @dexto/llm@1.20.0

## 1.19.10

### Patch Changes

- db49ce8: Emit a cancelled run completion when turn driver setup is aborted before the turn starts.
    - @dexto/llm@1.19.10

## 1.19.9

### Patch Changes

- d688240: Context stats, the turn-ending tool check, compaction marks and streaming into a reply the manager did not start no longer load the whole chat. `getContextStats` takes `hasSummary` from the model history load its estimate already does. The other paths read only the messages they need through two new optional `ConversationStore` methods, `getMessagesById` and `getToolResultsByCallId`; a store without them falls back to `listMessages` as before.
    - @dexto/llm@1.19.9

## 1.19.8

### Patch Changes

- 98eb8fb: `LLMExecutionControl.requiresToolCall` replaces `toolChoice: 'required'` (added in 1.19.7). Core asks the host before each model step that has tools whether that step must call one. A host can then stop forcing once the turn is answered, for example when input steered in after a turn-ending tool continues the turn and needs no answer.
    - @dexto/llm@1.19.8

## 1.19.7

### Patch Changes

- ee6dfd5: `LLMExecutionControl.toolChoice: 'required'` makes every model step that has tools call one, for hosts where plain text is never shown and a tool ends the turn. Claude steps that think leave the choice to the model, since Anthropic rejects a forced tool choice with thinking on; hosts keep `beforeTurnEnd` as the fallback.
    - @dexto/llm@1.19.7

## 1.19.6

### Patch Changes

- 234787b: `dexto acp` offers the Dexto account's models and reasoning effort, explains a model that needs a key or sign-in, and starts on the saved model even with `--agent`. A saved model on another provider no longer keeps the agent's endpoint or key. Installed agents that still enable `invoke_skill` load with `skill_load`. A model switch to another provider no longer keeps the previous provider's `baseURL`.
- 197b5f5: A run aborted before its turn starts (for example in a `beforeLLMRequest` hook) now ends with `run:complete` (`finishReason: 'cancelled'`) and frees the session, and the `DextoAgent.stream` iterator always ends once the run settles.
    - @dexto/llm@1.19.6

## 1.19.5

### Patch Changes

- eec24ce: Feature only Dexto models the gateway serves: the curated `dexto-nova` list named retired models such as `qwen/qwen3-coder:free` and `google/gemini-3-flash-preview`, which the gateway rejects with "Request validation failed".
    - @dexto/llm@1.19.5

## 1.19.4

### Patch Changes

- ccca53c: Keep the Dexto gateway's reasoning items through a tool loop. On `dexto-nova`, a tool call now keeps its `openrouter.reasoning_details` in history and sends them back on the next request, so GPT models keep their encrypted reasoning and Claude keeps its signed thinking between tool calls. The OpenRouter client's `[REDACTED]` placeholder for an encrypted reasoning item is no longer shown as reasoning text.
    - @dexto/llm@1.19.4

## 1.19.3

### Patch Changes

- 023c262: When a model provider refuses a file or image because it is damaged (corrupted, badly formatted, could not be read), the note that replaces it now says the file looks damaged and that sending it again will not help, instead of "withheld". A model told only "withheld" asked the person to re-upload the same broken file (DEXTO-3266).
    - @dexto/llm@1.19.3

## 1.19.2

### Patch Changes

- @dexto/llm@1.19.2

## 1.19.1

### Patch Changes

- 5d74a71: Resolve turn driver failure handling after recording the failure instead of rethrowing the provider error.
- 6042c83: Keep a tool schema's root `definitions` and `$defs` when flattening a union root, so a `$ref` inside an alternative still resolves. xAI rejects a tool whose `$ref` points nowhere.
- e0db54d: Replace an image of a type the provider cannot view (such as HEIC sent to Anthropic, OpenAI or a gateway) with a text note instead of sending it. Core used to log `Could not validate image support` and send the image anyway, which made the provider fail or stop with no reply. The note names the image type, so the model can tell the user. Google and Vertex still receive HEIC and HEIF, which Gemini reads, and endpoints you configure yourself (openai-compatible, LiteLLM, Ollama, local) still receive any image type, as before.
    - @dexto/llm@1.19.1

## 1.19.0

### Minor Changes

- 46915b1: Permissions now use the hosted app's two modes: **Full access** (`full-access`) and **Asks you** (`asks-you`). Manual approval mode is removed.

    **Upgrade note: rename `permissions.mode` values.** `manual` becomes `asks-you` and `auto-approve` becomes `full-access`. The old values still work in this release: they map to the new mode and print a warning that names the new value. The next release rejects them.

    ```yaml
    permissions:
        mode: asks-you # was: manual
        # mode: full-access  # was: auto-approve
    ```

    ```bash
    dexto --permissions-mode asks-you      # was: --permissions-mode manual
    dexto --permissions-mode full-access   # was: --permissions-mode auto-approve
    ```

    `--auto-approve` and `--bypass-permissions` still select Full access.

    Behavior changes:
    - Asks you now asks before writing or editing files inside the workspace, not only before shell commands and paths outside it. "Allow for session" covers further edits in the same directory. Full access does not ask.
    - `PermissionsMode` is now `'full-access' | 'asks-you'`. Code that compares `config.permissions.mode` with `'manual'` or `'auto-approve'` must compare with the new values. `PERMISSIONS_MODE_LABELS`, `resolvePermissionsMode()` and `getDeprecatedPermissionsModeWarning()` are exported from `@dexto/core`.
    - The tool approval reason `auto-approve-mode` is renamed `full-access-mode`.
    - The TUI footer and `/config` show "Full access" or "Asks you".

### Patch Changes

- d57b42d: Tool schemas sent to the model are shorter: the `__meta.callActivity` schema on every tool keeps its fields and limits but carries two short examples instead of three long descriptions (765 to 341 characters), and uuid fields are described by `format: "uuid"` alone, without zod's long uuid pattern. Hosts that want detailed call-activity guidance give it once in their system prompt.
- e229d40: Stop runs from failing when an attachment is a file type the provider's SDK cannot send

    **Upgrade note: attachments the provider cannot receive now reach the model as a short text note instead of failing the run.** The model registry lists "document" support for models such as OpenAI's, but the provider SDKs only send some types (OpenAI sends images and PDFs; Anthropic images and PDFs; Groq, xAI and OpenAI-compatible endpoints images). A `.docx`, `.xlsx` or `.pptx` attached to such a model used to throw `AI_UnsupportedFunctionalityError` before any request was made, which failed the whole run. Core now checks each file part against what the provider SDK actually sends. Text-like files are still inlined as text. Any other unsupported file is replaced by a note naming the file and its type, so the model can read it with tools or tell the user. Supported types (images, PDFs and so on) are sent exactly as before. No configuration change is needed.

- 110d8e5: Keep a chat working after a provider rejects a request that carries media. A 400 on a request with images or files is retried once with that media as text placeholders; when the retry succeeds, the media is marked withheld so later turns stop resending it.
    - @dexto/llm@1.19.0

## 1.18.1

### Patch Changes

- c366586: A 401 that the host's request auth classifies as retryable (for example an expired gateway credential the host renews) is retried again instead of failing the turn with `llm_auth_failed`. Every other 401 stays final.
    - @dexto/llm@1.18.1

## 1.18.0

### Patch Changes

- 9a75f3a: `npm install dexto` and the dexto.ai installer work without a compiler or Python on Node.js 20, 22, 24 and 26. better-sqlite3 12.9 ships prebuilt binaries for Node.js 20, 22 and 24, and is now optional for the CLI: where it cannot install, as on Node.js 26, `@dexto/storage` opens SQLite with the `node:sqlite` built into Node.js instead. `openSqlite` is exported for other SQLite readers.
- 9a75f3a: `dexto` 2.0 drops the 1.x local-agent commands: `setup`, `connect`, `agents`, `which`, `init`, `create-app`, `init-app`, `image`, `create-image`, `plugin`, `mcp`, `search`, `--mode web|server|mcp` (with the embedded Web UI and the Docker server image), `--skip-setup`, `--no-auto-install`, `--image`, `--dev` and `--port`. The interactive chat, `dexto run`, `chat`, `upgrade`, `uninstall` and the cloud commands stay. The first start needs a provider key in the environment or `dexto login` (signed in, it starts on Dexto models) instead of opening setup. Hints in other packages no longer name the removed commands. packages/cli/CLI.md maps each removed command to its replacement.
- 9a75f3a: `dexto run` reports a failure once: in `--json` and `--stream-json`, stdout carries only JSON and stderr only the JSON error, and in text mode the error prints once with the command that fixes it. A run with no provider key and no Dexto sign-in exits 3 (needs sign-in) and points to `dexto login`; `--model` without that provider's key also exits 3. Logs go to stderr, so the first use of a bundled agent no longer prints install lines before the JSON. An unknown command exits 2 and points to `dexto --help` instead of trying to start the chat. Text mode no longer echoes the reply on stderr.
- 9a75f3a: Emit `session:deleted` after a chat is deleted, so a host can act on it (the CLI deletes the chat's synced copy).
- 9a75f3a: A 401 from a model provider is final: it is never retried, even if the provider marks it retryable, and it surfaces as `llm_auth_failed`. For the Dexto gateway the message says to sign in again with `dexto login` or create a new API key.
- 9a75f3a: Move `glob` from 12 to 14, `minimatch` from 10 to 11 and `@hono/node-server` from 1.19.17 to 2.1.5, so Dexto's own dependencies no longer carry their published advisories. The APIs Dexto calls are unchanged, and all three support the Node 20 floor Dexto already requires. The lockfile also moves the MCP SDK's `@hono/node-server` to 2.1.5, which its range already allows, so the Docker image and standalone binaries carry one patched copy. The WebUI is still served the same way.
- 9a75f3a: Three string clean-ups no longer slow down badly on long runs of the same character: trimming trailing slashes from the Cloud API base URL, redacting credentials in a resource URI that is not a valid URL, and joining a multi-line tool argument onto one row.
- 9a75f3a: Build, test and ship the Docker image and standalone binaries with `zod` 4.6.7 and `follow-redirects` 1.16.2 instead of `zod` 4.3.6 and `follow-redirects` 1.16.1, which have published advisories. The declared `zod` range is unchanged, so installs from npm already resolved a patched `zod`; this makes the repository's tests and bundled artifacts match what users get. The cancel-task route now declares its path parameter with `unknown().transform().pipe()` because `z.preprocess` no longer type-checks there.
    - @dexto/llm@1.18.0

## 1.17.0

### Minor Changes

- cd30ac1: Remove the unused `copyDirectory` helper from `@dexto/core`. It copied through symlinks without any check. `@dexto/agent-management` has its own guarded `copyDirectory`; use that instead.
- 1acdc07: MCP stdio servers no longer inherit the full host environment. A server now receives only a small allowlist of host variables (`PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LANGUAGE`, `LC_*`, `TERM`, `COLORTERM`, `TMPDIR`, `TZ`, `XDG_*`, CA bundle and proxy variables, and the Windows system variables), plus the `env` set in its own MCP config. Model provider keys and every other host variable are no longer visible to MCP servers. `PATH` is still passed, so `npx` and `node` servers start as before.

    If a server relied on an inherited variable, give it the variable in one of two ways. Set it under the server's `env`, with an explicit value or a `$VAR` reference that Dexto expands from the host when the config loads. Or name the host variable under the new per-server `passEnvironment` list, which forwards the host's value. For example, a GitHub server that needs `GITHUB_TOKEN`:

    ```yaml
    mcpServers:
        github:
            type: stdio
            command: npx
            args: ['-y', '@modelcontextprotocol/server-github']
            passEnvironment: [GITHUB_TOKEN]
    ```

    `passEnvironment` hands the named variables to that server only, so list just what the server should be able to use. A value in `env` overrides a forwarded variable of the same name.

- 2132ed2: Shell commands now start with a small environment instead of the full host environment, including commands run through a workspace (the CLI default). Commands receive only: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LANGUAGE`, `LC_*`, `TERM`, `COLORTERM`, `TMPDIR`, `TZ`, `XDG_*`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `CURL_CA_BUNDLE`, `REQUESTS_CA_BUNDLE`, `NODE_EXTRA_CA_CERTS`, `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY` (proxy names in upper or lower case), and the Windows system variables. Model provider keys, the server key and every other host variable are no longer visible to commands.

    If a command relied on another inherited variable, either name it under `passEnvironment` to forward the host's value, or set a value under `environment`, in the `process-tools` config:

    ```yaml
    tools:
        - type: process-tools
          passEnvironment: [GH_TOKEN, GITHUB_TOKEN, SSH_AUTH_SOCK]
          environment:
              MY_FLAG: '1'
    ```

    `passEnvironment` forwards credentials such as `GH_TOKEN`, `GITHUB_TOKEN` and `SSH_AUTH_SOCK` to every command the agent runs, so list only what the agent should be able to use. `environment` values are literal strings and are not expanded from the host. `environment` and per-call `env` now also apply to commands run through a workspace.

    Telemetry spans on agent classes no longer record method arguments by default. A class that wants them opts in with `captureArguments: true`.

### Patch Changes

- 2827371: Make foreground `bash_exec` through the workspace handle honour its timeout and the abort signal, stopping the command and everything it started. A non-zero exit is returned as a result instead of thrown. Background commands are now stopped as a process group, so their child processes stop too. `WorkspaceProcesses.exec` accepts an optional `signal` and may report `timedOut`.
- 8719e1e: The errors for a refused `http_request` target and a refused image download now name only the host that was requested. They no longer print the address a name resolved to or say whether it was a metadata or a private address.
- c0848d6: Close the remaining gaps in how model-driven requests are kept off private addresses. The private-address check now also blocks site-local (fec0::/10) and multicast (ff00::/8) IPv6 addresses and NAT64 (64:ff9b::/96) addresses that translate to a private IPv4 address. `http_request` refuses a redirect to another origin that would still send its request body, whatever the status or method. Image and file URLs that the AI SDK downloads for a model are now resolved first and refused when any answer is a private address, and the connection uses the address that was checked.
- 4619707: `http_request` and the AI SDK image and file downloader now also refuse a host name whose DNS answer is a cloud metadata address, such as the Azure WireServer address 168.63.129.16, which is not in a private range.
- 395eed2: `http_request` and the AI SDK image and file downloader now refuse cloud metadata host names (such as `metadata.google.internal`) by name, using the shared `isMetadataHost` check, before any DNS lookup or connection.
- 09be87c: Mask secrets the same way in both loggers. Log messages now hide quoted and unquoted values for secret-named keys (including `client_secret`, `Authorization`, `Cookie`, `X-Api-Key` and anything with secret, token, password or key in its name) and every value in `env` and `headers` maps, in the message and in the logged data. The structured logger now masks as well. Saving a custom agent logs only its id and size, not its configuration.
- 3034ae7: Log redaction now masks the password in connection URLs (`postgres://`, `redis://`, `mysql://`, `mongodb://`, `amqp://` and the like) in messages and data, keeping the scheme, user, host and database readable. An "@" in a URL's query or fragment is never read as part of its userinfo. An object that appears more than once in one log entry is written once and later references read `[Shared]`; an object that is also reached under an `env` or `headers` map reads `[REDACTED]` there, never `[Shared]`, so a densely linked object no longer makes a very large entry and a secret map is never left unmasked.
- fcb27f2: Add `isMetadataHost` and `isMetadataTarget` to recognise cloud metadata addresses, including IPv4-mapped IPv6, trailing-dot, numeric IPv4 and names that resolve to one.
- 15a8e9f: Connect `delegate_to_url` and webhook deliveries through the address that was checked for metadata addresses, so a name that answers differently to a second DNS lookup cannot reach one.
- 4b9dbc3: Refuse metadata IP literals at webhook delivery, add the Oracle Cloud, GCP IPv6 and Azure WireServer metadata addresses, and close the webhook dispatcher on cleanup.
- 6cbdd47: Stop listing and serving `.env` files (other than `.env.example`) as filesystem resources.
    - @dexto/llm@1.17.0

## 1.16.6

### Patch Changes

- 489e1a7: Keep parallel tool output within the step budget when complete read markers fit, and preserve Unicode characters in search results.
- 70960ab: Allow hosts to classify failed model requests using per-request credential provenance.

    Runtime base URLs and headers are now honored by Google, Groq, xAI, Cohere, OpenRouter, and Vertex. Vertex still requires Application Default Credentials and sends its ADC bearer to a runtime URL unless the host supplies an Authorization header; Vertex cannot use request authentication without ADC. Bedrock, local models, and the Codex app server reject gateway overrides they cannot use. Blank runtime URLs are rejected.

- c0a33d0: Keep parallel tool output previews within the step budget when possible, count the truncation marker in each preview, and preserve Unicode characters across preview and read-back boundaries.
    - @dexto/llm@1.16.6

## 1.16.5

### Patch Changes

- 3058397: Stop reading the whole stored history for every streamed text delta. `ContextManager` used to call `listMessages` to find the assistant message for each `appendAssistantText`, `addToolCall` and `updateAssistantMessage`, so a streamed reply of 200 deltas read and parsed the full history about 200 times in a host that parses it on every read (about 2.7 GB for a 13 MB history). The manager now holds the reply's assistant message for the model step and writes it through with `updateMessage` as before: the same stored messages and the same events. The held message is dropped when the step ends (`StreamProcessor.process` calls the new `ContextManager.releaseAssistantMessage()`), on any other write through the manager, and after a failed write, so a host's own write between steps is read again and never overwritten. An id the manager did not start is found with one read, then held. No `ConversationStore` change: stores must copy a message on save and on `updateMessage`, which the in-memory, database and cloud stores do.

    Called outside a step, `appendAssistantText`, `addToolCall` and `updateAssistantMessage` hold the message until the next `releaseAssistantMessage()` or manager write.
    - @dexto/llm@1.16.5

## 1.16.4

### Patch Changes

- e18778a: Load the model history once per turn step instead of five times, and count messages without loading them. A step used to load the full history to prepare each request and again for three length checks, which meant extra reads and parses per step in a host that parses the history on every read. The step now loads once, prepares from that load, and loads again only after pruning or compaction changes the stored messages. `ConversationStore` gains an optional `countModelMessages`; a store without it keeps working because core derives the count from `loadModelHistory`. `ContextManager` gains `loadModelHistory()`, which returns the same load the store returns; `getModelHistory()` stays as a deprecated alias for its messages.
    - @dexto/llm@1.16.4

## 1.16.3

### Patch Changes

- bfe6300: Keep less of one tool result in the conversation: about 16,000 characters (4,000 tokens) instead of about 24,000. A result stays in the history for every later step, and a host that loads the whole history for each step pays for every character of it in memory. Above the cap the model still sees the head and the tail with a marker naming `tool_output_read`, and the full output stays stored. Smaller context windows keep their existing limit of 10% of the window. One `tool_output_read` call now returns about 16,000 characters too, the same size as the cap, down from about 24,000.
    - @dexto/llm@1.16.3

## 1.16.2

### Patch Changes

- f80f6e7: Treat tool results with missing, null, or undefined error values as successful.
    - @dexto/llm@1.16.2

## 1.16.1

### Patch Changes

- 749f275: Allow an HTTP MCP client to use a caller-provided fetch implementation.
    - @dexto/llm@1.16.1

## 1.16.0

### Minor Changes

- 4c3b408: Let a tool ask the person afresh for every call. `needsApproval` may now return `{ kind: 'always-ask' }`. For that call, auto-approve mode, the allowed-tool lists and remembered approval keys no longer let it run unasked: core records the approval request before the call runs, with `autoApproval: 'disallowed'`, so a host may defer and resume it like any other approval. Approving it remembers nothing, and a remembered approval for a sibling call never settles it while it is pending. Core now reads a local tool's `needsApproval` before checking allowed-tool lists and auto-approve mode, and a tool with a per-call `needsApproval` function is described with `approval: 'possible'` in auto-approve mode.

### Patch Changes

- 5f6c02f: Allow callers to select reasoning for an individual prepared model step.
    - @dexto/llm@1.16.0

## 1.15.0

### Minor Changes

- e44ecb3: Let a host defer a model tool call's approval. The turn driver now passes `{ deferrable }` to the approval handler for a call's own approval, asked before the call runs; it is `false` when the batch starts a tool in the background, since a background start has no execution record to replay. Handlers asked without a context are still called with the request alone. The handler may throw `ApprovalDeferredError` instead of answering: `TurnDriver.executeToolCalls()` then returns `{ kind: 'deferred', approvalIds }` after every sibling settles, persists nothing, and leaves the batch unexecuted, so a driver resumed from its checkpoint asks again and replays completed siblings from the tool execution store. `executeToolCalls()` now returns `{ kind: 'executed' }` otherwise; `TurnExecutor.execute()` fails a turn whose approval is deferred.

### Patch Changes

- @dexto/llm@1.15.0

## 1.14.6

### Patch Changes

- 2e03ad2: Preserve paired tool results in imported transcripts whose parts interleave with other messages. Mark every message in the imported region with `IMPORTED_TRANSCRIPT_METADATA_KEY` so normal turns remain outside that region.
    - @dexto/llm@1.14.6

## 1.14.5

### Patch Changes

- 77101ce: `sanitizeToolResult` is exported from `@dexto/core/context`, so a host that runs a tool for another model, such as Dexto Cloud's tool relay to Claude Code, can give that model the same content a Dexto turn's model gets, its images as image parts.
- e17975f: Move `glob` from 12 to 14, `minimatch` from 10 to 11 and `@hono/node-server` from 1.19.17 to 2.1.5, so Dexto's own dependencies no longer carry their published advisories. The APIs Dexto calls are unchanged, and all three support the Node 20 floor Dexto already requires. The lockfile also moves the MCP SDK's `@hono/node-server` to 2.1.5, which its range already allows, so the Docker image and standalone binaries carry one patched copy. The WebUI is still served the same way.
- 3f3c456: A model stream that sends nothing for 15 minutes no longer holds the turn. Before any output the attempt is retried like a transient provider error; after output the turn fails with `llm_stream_stalled`. The `llm.stream` span now records `llm.stream.max_event_gap_ms`.
- 7cdf653: A tool can be left out of the model's tool list with `modelListing: 'unlisted'`. The model is not offered it and a model call to it is refused, while a host that reaches it another way (a script or a catalog) still prepares and runs it with its rules and approvals.
- ce63e57: Build, test and ship the Docker image and standalone binaries with `zod` 4.6.7 and `follow-redirects` 1.16.2 instead of `zod` 4.3.6 and `follow-redirects` 1.16.1, which have published advisories. The declared `zod` range is unchanged, so installs from npm already resolved a patched `zod`; this makes the repository's tests and bundled artifacts match what users get. The cancel-task route now declares its path parameter with `unknown().transform().pipe()` because `z.preprocess` no longer type-checks there.
    - @dexto/llm@1.14.5

## 1.14.4

### Patch Changes

- 3667848: A stream error part that is not an Error (a string, or an OpenAI-compatible gateway's `{ code, message }` object) now throws the mapped Error, keeping its message and the provider's code as `providerErrorCode`, instead of the raw value. Callers no longer see "[object Object]" when the run fails.
    - @dexto/llm@1.14.4

## 1.14.3

### Patch Changes

- f9cea71: Name the check that lets a tool call run without asking: the approval gate's ready result and each ready prepared call now carry `because` (`session-allowed`, `always-allow`, `allowed-tools`, `auto-approve-mode`, `tool-allows` or `session-approved-key`), and the turn executor records it on the `tool.prepare` span as `tool.approval_gate`.
- dbb401d: Update dependencies with published security advisories: `hono` 4.13.13, `@hono/node-server` 1.19.17, `tar` 7.5.22, `undici` 7.30.1, `ws` 8.22.0, `nanoid` 5.1.16 and `esbuild` 0.28. The AI SDK packages in `@dexto/core` are pinned to releases that use `@ai-sdk/provider-utils` 3.0.30, because 3.0.31 and later depend on `undici` 5, which has unpatched advisories.

    Telemetry now requires the OpenTelemetry 2.x SDK (`@opentelemetry/core`, `resources` and `sdk-trace-base` 2.12; `sdk-node`, `instrumentation-http` and the trace exporters 0.223; `instrumentation-undici` 0.33). The OpenTelemetry 1.x packages carry the advisories this release fixes, so they are no longer supported. The `dexto` CLI ships these packages itself and needs no action. Hosts that install the optional OpenTelemetry peer dependencies of `@dexto/core` themselves must upgrade them to these versions before enabling telemetry.
    - @dexto/llm@1.14.3

## 1.14.2

### Patch Changes

- 2424298: Retry a model step once when the reply ends with finish reason "other" and no text, tool calls or usage. If the retry is also empty, fail with "The model ended its reply without answering. Try again." `llm:retrying` now has a `reason` (`transient_error` or `empty_response`) and is sent on session event streams too. The Web UI and TUI drop the reasoning an empty reply streamed so it is not shown twice.
    - @dexto/llm@1.14.2

## 1.14.1

### Patch Changes

- de81ae5: Redact JSON Web Tokens in one pass over the text, so a long run of `eyJ…-` with no dot no longer takes seconds to redact
    - @dexto/llm@1.14.1

## 1.14.0

### Minor Changes

- feaa7aa: Add scope-aware session approval choices and a local `/permissions` selector to inspect and revoke remembered tool and action grants. Keep agent permission defaults and headless behavior unchanged. Honor mandatory manual approval policy in TUI auto modes and use exact approval scopes for complex shell commands.

### Patch Changes

- eec55be: Add opt-in MCP desired configuration ownership and safe status snapshots while preserving existing connection and restart APIs.
- f23f4ee: Add literal-identity MCP protocol tool calls with typed full results and caller-owned cancellation, preserving legacy agent execution behavior.
- 4cb931b: Retain displaced same-name MCP client identities so manager-wide cleanup closes original and replacement connections without eagerly interrupting captured calls.
- 331e59d: Clean up rejected MCP connection and restart candidates without replacing the original connection error or disturbing other registered servers. Retain failed restart configurations for retry and document standalone MCP usage and caller-owned authorization.
- 5fd0113: Keep Core MCP operational diagnostics while omitting raw transport configuration, operation payloads and provider errors from logs. Preserve existing caller results, errors and configuration inspection APIs.
- a7c393b: Update the MCP SDK v1 dependency to 1.32.1. HTTP/SSE connections now use upstream origin-restricted redirects: configure the final endpoint URL when a service redirects across origins. Preserve direct SDK tool/resource composition and document stdio buffering and OAuth issuer persistence compatibility.
- f5ee16a: Drain already-started MCP connection and restart operations through discovery before disconnecting clients and clearing caches. Stop starting new operations before teardown; existing outcomes and desired registrations are preserved without adding cancellation or timeouts.
    - @dexto/llm@1.14.0

## 1.13.5

### Patch Changes

- d956e72: Redact more secret shapes in logs, span attributes and stringified objects: `sk-` keys that contain hyphens or underscores (Anthropic API keys and OAuth tokens, OpenAI project keys), GitHub, Slack, Google OAuth and Stripe tokens, AWS access key ids, and PEM private key blocks.
- 6c70654: Keep less of one tool result in the conversation: about 24,000 characters instead of 100,000. A result stays in the history for every later step, so a large one was sent to the model again on each step. Above the cap the model still sees the head and the tail with a marker naming `tool_output_read`, and the full output stays stored for it to page through or search. Smaller context windows keep their existing limit of 10% of the window. One `tool_output_read` call now returns about 24,000 characters too, down from 50,000, counting its line numbers; a read-back says where the next page starts, and a search that runs out of room says how many matches it left out.
    - @dexto/llm@1.13.5

## 1.13.4

### Patch Changes

- d7277f2: Separate blocks of text, and blocks of reasoning, that a model sends in one step. The stream processor appended every delta to one string, so two text blocks read "…as ready.Implementation is underway…" and two reasoning titles read "**First\*\***Second\*\*". A delta that opens a new stream block (a different block id) now starts a new paragraph. The same separator goes into the stored assistant message, the returned text and reasoning, and the `llm:chunk` events, so a client that concatenates chunks ends with exactly the stored text. Streams that give no block ids, single-block responses and empty blocks are unchanged.
    - @dexto/llm@1.13.4

## 1.13.3

### Patch Changes

- f1086b2: Let a tool end the turn, and let hosts continue a turn once before it ends. A tool can set `endsTurn` (a boolean, or a function of its parsed input). After a successful call, core records the result and stops with finish reason `tool-ended` instead of asking the model for another step, unless a steered user message arrived during that step. `LLMExecutionControl.beforeTurnEnd` runs when the model ends a turn on its own. The host can return `continue` with a message to run one more step, for example to remind the model to deliver its answer through a reply tool.
    - @dexto/llm@1.13.3

## 1.13.2

### Patch Changes

- 8018f83: Keep a queued message's own metadata (such as a host event source) on the injected steer when that message is dequeued on its own.
    - @dexto/llm@1.13.2

## 1.13.1

### Patch Changes

- 7027137: Keep large tool outputs readable instead of cutting them. When a tool result is larger than min(25k tokens, 10% of the model's input window), or one step's results exceed 40% of the window, core stores the full text in a tool output store and keeps a head and tail preview in history that names the new core `tool_output_read` tool. The model reads stored or pruned results back by tool call id, by line range or pattern, within its own session. This replaces the 8,000-character cut of plain-string results and the 120,000-character cut of text parts. Pruned results now point to `tool_output_read` instead of suggesting a re-run.

    Hosts can provide a durable `toolOutputs` store in their `DextoStoreMap` (`DatabaseBackedToolOutputStore` works with any `Database`; `image-local` now does). Without one, core keeps stored outputs in memory for the life of the process.

- 10b2d79: Stop long runs from looping on pruned tool output. Pruning no longer clears tool results the model has not seen yet, and the protected tool-output budget now scales with the model's input window (the larger of 40k tokens or 30% of the window). A new `context:pruned-tool-call-repeated` event reports when the model repeats a call whose earlier result was pruned, so hosts can surface and alert on runs that stop making progress.
- 51d1104: Let a tool opt in with `resumable: true` to re-enter its own durable execution record when a host retry finds it still `running` with the same identity and input. Every other tool keeps failing with "already running", so an in-flight execution is never run twice by default.
    - @dexto/llm@1.13.1

## 1.13.0

### Minor Changes

- 0ce074d: Expose tool registry primitives for hosted Code Mode: `ToolManager.getToolDescriptors()` / `getToolDescriptor()` with canonical input/output schemas and schema fingerprints, nested tool calls via `parentToolCallId`, nested approval policy controls, a browser-safe `@dexto/core/tools/identity` entry point, MCP input validation before calls, and tool payloads kept out of telemetry.

### Patch Changes

- @dexto/llm@1.13.0

## 1.12.1

### Patch Changes

- 3226ccd: Let hosts supply an authoritative reasoning profile through `createModelRegistry(providers, { getReasoningProfile })`, so core accepts and sends reasoning variants the host allows (including on OpenRouter/Dexto Nova). Turning reasoning off on OpenRouter/Dexto Nova (`disabled` or `none`) now sends `reasoning: { enabled: false }` instead of only hiding reasoning output.
- Updated dependencies [3226ccd]
    - @dexto/llm@1.12.1

## 1.12.0

### Patch Changes

- @dexto/llm@1.12.0

## 1.11.0

### Minor Changes

- 3b220fd: Replace source-composed Skills with one injected exact-name `Skills` implementation and the
  `skill_load` tool contract. Local skills use the canonical `.agents/skills` roots, while hosted
  storage and resolution remain owned by the host image. This is an intentional forward-rolling
  migration: Cloud consumers will take the exact tested Core artifact/version before their dependent
  changes merge, so the removed source-composed APIs are not retained as compatibility exports.

### Patch Changes

- @dexto/llm@1.11.0

## 1.10.4

### Patch Changes

- 8d0d2d9: Add model-authored tool activity metadata plus explicit result presentation policies and reusable
  structured display data while keeping legacy display metadata out of model-visible tool results.
    - @dexto/llm@1.10.4

## 1.10.3

### Patch Changes

- cd4e593: Route user-facing CLI and package documentation links through `cli.dexto.ai`.
- dd77b34: Add injectable model-registry support so hosts can validate and execute against an actively managed registry while preserving the bundled registry as the default.
- Updated dependencies [dd77b34]
    - @dexto/llm@1.10.3

## 1.10.2

### Patch Changes

- Updated dependencies [69da86f]
    - @dexto/llm@1.10.2

## 1.10.1

### Patch Changes

- 91dd3f1: Keep provider-readable tool media as remote URLs while preparing model history so large artifacts are not downloaded and expanded into the model process heap.
- e8fa852: Add typed tool activity presentation metadata so hosts can render stable lifecycle labels and
  count-aware summaries while preserving serialized presentation details across tool execution.
    - @dexto/llm@1.10.1

## 1.10.0

### Minor Changes

- f700ba1: Add a per-request auto-approval policy so hosts can require an explicit approval even when the
  agent otherwise runs in auto-approve mode, including approvals delegated from sub-agents.

### Patch Changes

- @dexto/llm@1.10.0

## 1.9.8

### Patch Changes

- bceff08: Route Dexto Nova through the OpenRouter chat dialect so PDF, document, and inline audio file parts reach the gateway, and avoid retrying deterministic unsupported-functionality failures.
    - @dexto/llm@1.9.8

## 1.9.7

### Patch Changes

- 378fd48: Avoid loading old or unsupported canonical media resource bytes when building model context.
    - @dexto/llm@1.9.7

## 1.9.6

### Patch Changes

- Updated dependencies [c21d575]
    - @dexto/llm@1.9.6

## 1.9.5

### Patch Changes

- cc1ef74: Load only the selected model provider SDK when creating a language model. Model and LLM service
  factories now resolve asynchronously so provider modules can be imported on demand.
- Updated dependencies [c65884d]
    - @dexto/llm@1.9.5

## 1.9.4

### Patch Changes

- 4c76e49: Add model request diagnostics telemetry for formatted message size and media payloads.
    - @dexto/llm@1.9.4

## 1.9.3

### Patch Changes

- 469c76f: Load and compact model-visible history through the conversation store boundary to avoid full-history reads in long sessions.
    - @dexto/llm@1.9.3

## 1.9.2

### Patch Changes

- 12e9d09: Export `@dexto/core/session/title-generator` for hosted session title generation without spinning up a full agent runtime.
    - @dexto/llm@1.9.2

## 1.9.1

### Patch Changes

- 95cac59: Add typed assistant output lifecycle metadata for complete, draft, and stopped responses.
- 023f297: Regenerate the LLM model registry and preserve URL payloads while cloning structured messages.
- Updated dependencies [023f297]
    - @dexto/llm@1.9.1

## 1.9.0

### Minor Changes

- 5500bad: Update hosted Dexto defaults to use the app.dexto.ai domain for login, control-plane requests, and the Nova gateway.

### Patch Changes

- d0a8aa5: Refine agent loop approval, queue, and session persistence behavior.
- Updated dependencies [5500bad]
    - @dexto/llm@1.9.0

## 1.8.12

### Patch Changes

- da13bd1: Inline text-like file uploads as text in Vercel model messages so markdown attachments are understood by providers that do not accept them as native file parts.
    - @dexto/llm@1.8.12

## 1.8.11

### Patch Changes

- 1704a08: Hold steer messages queued before the first model request until the next model boundary and add redacted context audit logs for turn debugging.
    - @dexto/llm@1.8.11

## 1.8.10

### Patch Changes

- e316b08: Retain recent tool-returned media in LLM context so model-visible tool outputs are rehydrated like user attachments.
    - @dexto/llm@1.8.10

## 1.8.9

### Patch Changes

- Updated dependencies [c3bd5fd]
    - @dexto/llm@1.8.9

## 1.8.8

### Patch Changes

- 649b0a2: Fix Claude Fable 5 registry and adaptive reasoning handling
- Updated dependencies [649b0a2]
    - @dexto/llm@1.8.8

## 1.8.7

### Patch Changes

- Updated dependencies [5e2aaea]
    - @dexto/llm@1.8.7

## 1.8.6

### Patch Changes

- @dexto/llm@1.8.6

## 1.8.5

### Patch Changes

- ee05731: Add turn-loop tracing spans around setup, model steps, tool calls, and next-step decisions.
- Updated dependencies [a4a9d36]
    - @dexto/llm@1.8.5

## 1.8.4

### Patch Changes

- d29369b: Add OpenTelemetry spans around core turn preparation so hosted runtimes can diagnose agent-loop latency.
    - @dexto/llm@1.8.4

## 1.8.3

### Patch Changes

- 03e8fa9: Split blocked interactions from LLM response events and update event consumers.
    - @dexto/llm@1.8.3

## 1.8.2

### Patch Changes

- a93c02b: Add provider auth profiles and ChatGPT Login connect support
    - @dexto/llm@1.8.2

## 1.8.1

### Patch Changes

- a50dd28: Extract shared LLM catalog and reasoning metadata into @dexto/llm, wire core, CLI, TUI, server, and agent-management to consume it, and use OpenAI-compatible Dexto Nova transport semantics.
- Updated dependencies [a50dd28]
    - @dexto/llm@1.8.1

## 1.8.0

### Minor Changes

- 241875a: Rebuild runtime storage, skills, workspace-backed tools, and turn execution architecture.

## 1.7.2

### Patch Changes

- 867b718: Keep session history blob references compact for API consumers and avoid rehydrating tool media into later model prompts.

## 1.7.1

### Patch Changes

- d1da676: Preserve mixed text and media tool results as structured content parts instead of stringifying media objects into prompt text, and keep tool-result media payloads base64-only for Vercel AI SDK compatibility.
- 3083fc9: Refresh the generated LLM model registry snapshot from the upstream catalog.
- 9ad8077: Persist session message updates append-only to avoid truncating history during rehydration.

## 1.7.0

### Minor Changes

- e447084: Upgrade internal schemas and validation flows to Zod 4 across the stack.

    This preserves existing YAML parsing, env expansion, and default handling while
    moving package internals to the Zod 4 APIs.

## 1.6.27

### Patch Changes

- 6124420: Expose host-owned runtime IDs cleanly through core runtime flows.

    Hosts can now provide runtime-owned IDs through core agent runtime configuration,
    and those IDs are propagated consistently through runtime events, hooks, sessions,
    and telemetry baggage and span attributes.

- b2fa84d: Expand ignored directories and dotfiles in filesystem scanner

## 1.6.26

### Patch Changes

- f996287: Persist core-owned interaction state with the existing storage layers and update the TUI/CLI call sites for the new async session tool preference APIs.
- e5b1437: Allow hosts to override telemetry bootstrap during agent startup while preserving the default Node bootstrap path, and add the supporting hosted-telemetry registration seam in core.
- 0682d85: Add a host-only LLM service factory override seam for hosted runtimes without changing local config.
- b5f04bc: Drop persisted queued follow-up state on startup and best-effort shutdown so stale interrupted messages do not survive an agent restart.

## 1.6.25

## 1.6.24

### Patch Changes

- f2358d9: Allow `dexto-nova` to target non-production gateways via `llm.baseURL` or `DEXTO_API_URL`.

## 1.6.23

### Patch Changes

- 8f6330b: Publish LLM usage analytics cost metrics.
    - `dexto` / `@dexto/tui`: include estimated USD cost and per-bucket cost fields in CLI LLM usage analytics.
    - `@dexto/webui`: include estimated USD cost and per-bucket cost fields in WebUI LLM usage analytics.
    - `@dexto/analytics`: extend the shared `dexto_llm_tokens_consumed` event payload with cost fields.
    - `@dexto/core`: emit `costBreakdown` alongside `estimatedCost` from shared LLM pricing metadata.
    - `@dexto/server`: forward the emitted cost breakdown through usage delivery and A2A SSE events.

- 4671d88: Support extensible `__meta` on tool calls and forward that metadata through tool lifecycle events without passing it to tool execution.

## 1.6.22

### Patch Changes

- a87712a: Fix session streaming, cancellation, and Dexto auth fallback handling.
- 3bf5549: Add media-aware filesystem reads and resource-backed multimodal handling.

    This expands supported file type capabilities for audio, video, and document inputs, preserves resource references for history and UI rehydration, and updates prompt/session handling to project multimodal content more reliably across core, server, and WebUI flows.

## 1.6.21

## 1.6.20

## 1.6.19

### Patch Changes

- aa54df6: Replace browser-facing approval enums with const-list exports and string-union types.
- 015dd4f: Align workspace root resolution across Dexto and Codex, and ensure the CLI always stops the agent if workspace setup fails during startup.

## 1.6.18

### Patch Changes

- 29bd887: Update create-skill and formalized convention for new skill bundles in workspaces. Updated `dexto init` to initialize with create-skill default.
- 3d4fb3d: Pass explicit usage scope IDs through agent creation, LLM execution, and session load responses.
- beb8efa: Add session prompt contributors allowing adding and injecting context into at a session level.

## 1.6.17

### Patch Changes

- 302d1c3: Improve LLM usage delivery safety and summary completeness.

## 1.6.16

### Patch Changes

- 11acdc1: Add codex dependency resolution for ChatGPT login.

## 1.6.15

### Patch Changes

- 6a490b0: Added `dexto init` commands for scaffolding AGENTS.md, agents/ and skills/.

## 1.6.14

## 1.6.13

### Patch Changes

- 8ae630a: Adds ChatGPT login via codex so users can reuse their subscriptions.

## 1.6.12

## 1.6.11

## 1.6.10

## 1.6.9

### Patch Changes

- dfbabfc: Improve the `/models` picker with curated **Featured**, cross-session **Recents**, and synced **Favorites** sections across TUI/WebUI.

    Also improves featured-model selection fairness across providers and prevents stale deleted local models from being selectable.

- 1025ea7: Add session forking with visible lineage across core, API, and CLI UX:
    - Add `forkSession(parentSessionId)` in core and expose `POST /api/sessions/:sessionId/fork`.
    - Persist child lineage via `parentSessionId` and clone persisted message history.
    - Generate forked session titles as `Fork: ...` (from parent title or parent ID fallback).
    - Surface fork lineage in `/resume` and `dexto session list`, and add a new interactive `/fork` command.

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
- 19a4983: Update scripts to remove single quotes for windows compat

## 1.6.4

### Patch Changes

- 7cb9082: Bump to test binary distribution

## 1.6.3

## 1.6.2

### Patch Changes

- 5e6383d: Add reasoning presets + reasoning trace controls across CLI/WebUI:
    - Introduce structured reasoning config (preset + optional budget tokens) with provider-aware reasoning presets (`off|low|medium|high|max|xhigh`) and validate availability via the LLM registry (including the dynamic OpenRouter catalog).
    - Map presets to provider-native knobs (e.g. OpenAI `reasoningEffort`, budget-token models) and reuse the same behavior across gateways (OpenRouter / Dexto Nova / native).
    - Rename “reasoning effort” terminology to “reasoning preset” throughout the UX.
    - CLI: Tab cycles the active reasoning preset; reasoning traces can be displayed in the transcript.
    - Add `/reasoning` overlay to toggle reasoning trace visibility and (when supported) set/clear budget tokens.
    - Enable Claude interleaved thinking for Claude 4+ models and align gateway/provider request headers so reasoning tuning behaves consistently (OpenRouter / Dexto Nova / native).
    - Improve `/model` to surface all gateway models (OpenRouter/Dexto Nova) and their reasoning capability metadata.
    - Default spawned sub-agents to reduced/no reasoning to avoid long-running spawned tasks.

- 7b2c395: Added skill creation and management tools.

## 1.6.1

### Patch Changes

- 03d4564: consolidates scheduler runtime changes and workspace context propagation, and ensures sub‑agents inherit the parent workspace.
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

### Patch Changes

- d6b4368: Tool type-safety + validation improvements
    - Preserve Zod-derived input types through `defineTool()`/`Tool<TSchema>` so tool factories expose typed `execute()` inputs to callers.
    - Centralize local tool arg validation in ToolManager (and re-validate after hook mutation) so tools always receive schema-validated args and defaults/coercions are consistently applied.
    - Refactor filesystem tool directory-access approvals to share a single helper and keep approval/execution path resolution consistent.
    - Small UX/consistency fixes across plan/process/orchestration tools and the CLI config summary output.

- 99cf1c6: Refactors
    - Agent config terminology updates:
        - `toolConfirmation` → `permissions`
        - `internalResources` → `resources` (and removes the unused `enabled` flag)
        - runtime “plugins” → “hooks” (to avoid confusion with Claude Code-style plugins)
    - CLI UX: removes headless/positional prompt mode; `--prompt` now starts the interactive CLI with an initial prompt.
    - CLI UX: the “Agent config updates available” sync prompt reappears on subsequent runs until agents are synced (no per-version dismissal).
    - Tool surface refactor: removes `custom`/`internal` tool ID prefixes; MCP tools remain namespaced.
    - Approval UX:
        - Directory access prompts now auto-approve parallel pending requests after the first approval (reduces repetitive prompts during multi-tool flows).
        - Remembering a tool for the session now auto-approves parallel pending tool approvals for that tool.
    - New and updated tools:
        - Adds built-in Exa `web_search` + `code_search` tools.
        - Enables built-in `http_request` (“Fetch”) in the default and coding agents.
        - Refines tool display names for readability (e.g. “Update Todos”, “Web Search”, “Code Search”, “Check Task”, “List Tasks”).
        - Adds `@dexto/tools-lifecycle` (view logs + memory management) and moves session search into lifecycle tools.
    - UI terminology: “task list” → “todo list”.
    - Images:
        - `DextoImageModule` renamed to `DextoImage`.
        - `dexto image create` scaffold includes minimal examples for tools/hooks/storage/compaction.
- c862605: Add workspace management across core and server, improve MCP server configuration handling, and expand tool behavior (streaming tool-input events, new built-in http_request/sleep with safer request handling, and workspace-aware filesystem/process tools).
- 8d37b8a: Add per-model token usage tracking for multi-model sessions

    **Features:**
    - Track token usage and costs separately for each model used within a session
    - New `modelStats` field in session metadata provides per-model breakdown:
        - Provider and model identifiers
        - Message count per model
        - Token usage breakdown (input, output, reasoning, cache read/write)
        - Estimated cost per model
        - First and last used timestamps
    - Session-level aggregates (total tokens, total cost) now accurately sum across all models
    - Pricing calculations now use the actual model from response payload, ensuring correct cost attribution when switching models mid-session

    **Implementation:**
    - Added `ModelStatistics` interface and schema for per-model tracking
    - Added `SessionTokenUsageSchema` for comprehensive token accounting
    - Extracted `accumulateTokensInto()` helper to eliminate duplication
    - Updated OpenAPI documentation with new schema fields

    **Bug Fixes:**
    - Fixed pricing calculation to use response payload's model instead of session config, preventing incorrect costs when models are switched via `/model` command

    This enables accurate resource tracking and cost attribution in sessions that use multiple models (e.g., switching from GPT-4 to Claude mid-conversation).

- 7ffa399: Added scheduler service and related tool providers.

## 1.5.8

### Patch Changes

- 8687817: Add granular control for tools. /tools now allows you to view and update the following settings:
    - Enable/disable tools by scope (session/global)
    - Auto-approve tools for session (global scope updates can be added if required)
- fc77b59: - Replace the hardcoded LLM registry with a `models.dev`-synced snapshot, manual overlays, and a Node-only cached auto-update path.
    - Enforce gateway providers (e.g. `dexto`, `openrouter`) use OpenRouter-format model IDs (`vendor/model`) and improve model capability filtering.
    - Improve model selection UX in CLI and Web UI (curated lists by default, clearer post-setup path for custom model IDs).
    - Tighten server LLM route query validation and keep OpenAPI docs in sync.
- 9417803: Updated setup flow for OpenRouter with option to set maxInput tokens. Enabled /model to allow setting default model. Added toggle for auto-reading AGENTS.MD or other instructions file via `agentFile` param in config.
- 5618ac1: Added DEXTO_BACKGROUND_TASKS_ENABLED with default false to toggle bg task and async capabilities
- ef90f6f: - Fix resource path display and suggestion logic in CLI to correctly handle filesystem URIs.
    - Refine resource references to prioritize project-relative paths (e.g., `@src/main.ts`) over filenames to avoid ambiguity.
    - Improve resource discoverability by implementing directory exclusions (`node_modules`, `.git`, `.turbo`, etc.) in `FileSystemResourceHandler`.
    - Refine exclusion logic to ensure project files with names similar to ignored directories are not incorrectly skipped.
- 20a2b91: Rename gateway provider from dexto to dexto-nova and other relevant updates. Updated setup flow to include credit buying options along with `dexto billing --buy` flag option.
- 9990e4f: Add toolServices injection support to DextoAgent constructor, enabling dependency injection for custom tool factories. Fixes type compatibility issue with InternalToolsServices interface.
- c49bc44: Introduced multi-task orchestration with background task tools, signals, and CLI panels; improved background task summaries/logging and cancellation handling; tightened LLM override persistence/restore safeguards; and migrated LLM execution to the Responses API.

## 1.5.7

### Patch Changes

- 7de0cbe: Add Dexto authentication and gateway provider support

    **Feature Flag**: `DEXTO_FEATURE_AUTH=true` (default OFF for gradual rollout)

    ### New CLI Commands
    - `dexto login` - OAuth browser login or `--api-key` for CI/automation
    - `dexto logout` - Clear stored credentials
    - `dexto auth status` - Show current auth state
    - `dexto billing` - View credit balance and usage

    ### New Provider: `dexto`
    - Gateway provider routing requests through Dexto API
    - Supports all OpenRouter models via `supportsAllRegistryModels` flag
    - Curated model list shown during setup (mix of free and SOTA models)
    - New users receive $5 credits on first login

    ### Model Registry Enhancements
    - Added `openrouterId` field to map native model names to OpenRouter format
    - Model transformation in LLM resolver for gateway providers
    - New `/llm/capabilities` API for accurate capability checking across providers

    ### Sub-Agent Support
    - LLM preferences now apply to ALL agents, not just default
    - `modelLocked` feature for agents requiring specific models (e.g., explore-agent)
    - Sub-agent resolution inherits parent LLM config including baseURL

    ### Web UI
    - Settings panel for managing Dexto API keys
    - Model picker updated with Dexto provider support
    - "via Dexto" visual indicator when using gateway

    ### Security
    - CSRF state validation in OAuth flow
    - 10s timeouts on all Supabase auth fetch calls
    - Secure credential storage in `~/.dexto/auth.json`

- c4ae9e7: Added support for skills and plugins. Create a custom plugin for plan tools and skills along with support for Plan mode.
- a2c7092: Fix command discovery, update skills permissions, and rewrite AGENTS.md

    **AGENTS.md:**
    - Fix outdated stack info: WebUI is Vite + TanStack Router/Query (not Next.js)
    - Fix API layer location: Hono routes in packages/server (not packages/cli/src/api)
    - Add Stack Rules section (WebUI/Server/Core constraints)
    - Add Avoiding Duplication section (search before adding utilities)
    - Update Zod conventions: z.input/z.output instead of z.infer
    - Remove verbose code examples and outdated architecture diagrams

    **Slash commands/skills:**
    - Restore .claude/commands/ and .cursor/commands/ discovery paths
    - Change `allowed-tools` to additive semantics (auto-approve listed tools, don't block others)
    - Reset session auto-approve tools on `run:complete` event
    - Add tests for command discovery and permissions

    **Other:**
    - Skip changeset requirement for Dependabot PRs

- 1e0ac05: Added first class support for GLM and Minimax providers. Also updated setup flow with better config syncing prompts. Improved API key handling during `dexto setup` flow when switching default models.
- ee3f1f8: Added support for OAuth 2.1 flow for MCP connections. Updated search_files tool logic for file type. Added new Swiggy mcp servers to registry.
- 1960235: Add GLM and Minimax to Dexto gateway and onboarding. Split agent logging per session. Persist /model overrides per session. Other bug fixes for message filtering.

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

### Patch Changes

- 63fa083: Session and context management fixes:
    - Remove continuation session logic after compaction, now sticks to same session
    - `/clear` continues same session and resets context (frees up AI context window)
    - `/new` command creates new session with fresh context and clears screen
    - Add context tokens remaining to footer, align context calculations everywhere
    - Fix context calculation logic by including cache read tokens

    Other improvements:
    - Fix code block syntax highlighting in terminal (uses cli-highlight)
    - Make terminal the default mode during onboarding
    - Reduce OTEL dependency bloat by replacing auto-instrumentation with specific packages (47 MB saved: 65 MB → 18 MB)

- 6df3ca9: Updated readme. Removed stale filesystem and process tool from dexto/core.

## 1.5.4

### Patch Changes

- 0016cd3: Bug fixes and updates for compaction. Also added UI enhancements for compaction.
- 499b890: Fix model override persistence after compaction and improve context token tracking

    **Bug Fixes:**
    - Fix model override resetting to config model after compaction (now respects session overrides)

    **Context Tracking Improvements:**
    - New algorithm uses actual `input_tokens` and `output_tokens` from LLM responses as source of truth
    - Self-correcting estimates: inaccuracies auto-correct when next LLM response arrives
    - Handles pruning automatically (next response's input_tokens reflects pruned state)
    - `/context` and compaction decisions now share common calculation logic
    - Removed `outputBuffer` concept in favor of single configurable threshold
    - Default compaction threshold lowered to 90%

    **New `/context` Command:**
    - Interactive overlay with stacked token bar visualization
    - Breakdown by component: system prompt, tools, messages, free space, auto-compact buffer
    - Expandable per-tool token details
    - Shows pruned tool count and compaction history

    **Observability:**
    - Comparison logging between estimated vs actual tokens for calibration
    - `dexto_llm_tokens_consumed` metric now includes estimated input tokens and accuracy metrics

- aa2c9a0: - new --dev flag for using dev mode with the CLI (for maintainers) (sets DEXTO_DEV_MODE=true and ensures local files are used)
    - improved bash tool descriptions
    - fixed explore agent task description getting truncated
    - fixed some alignment issues
    - fix search/find tools not asking approval for working outside directory
    - add sound feature (sounds when approval reqd, when loop done)
        - configurable in `preferences.yml` (on by default) and in `~/.dexto/sounds`, instructions in comment in `~/.dexto/preferences.yml`
    - add new `env` system prompt contributor that includes info about os, working directory, git status. useful for coding agent to get enough context to improve cmd construction without unnecessary directory shifts
    - support for loading `.claude/commands` and `.cursor/commands` global and local commands in addition to `.dexto/commands`

## 1.5.3

### Patch Changes

- 4f00295: Added spawn-agent tools and explore agent.
- 69c944c: File integrity & performance improvements, approval system fixes, and developer experience enhancements

    ### File System Improvements
    - **File integrity protection**: Store file hashes to prevent edits from corrupting files when content changes between operations (resolves #516)
    - **Performance optimization**: Disable backups and remove redundant reads, switch to async non-blocking reads for faster file writes

    ### Approval System Fixes
    - **Coding agent auto-approve**: Fix auto-approve not working due to incorrect tool names in auto-approve policies
    - **Parallel tool calls**: Fix multiple parallel same-tool calls requiring redundant approvals - now checks all waiting approvals and resolves ones affected by newly approved commands
    - **Refactored CLI approval handler**: Decoupled approval handler pattern from server for better separation of concerns

    ### Shell & Scripting Fixes
    - **Bash mode aliases**: Fix bash mode not honoring zsh aliases
    - **Script improvements**: Miscellaneous script improvements for better developer experience

## 1.5.2

### Patch Changes

- 8a85ea4: Fix maxsteps in agent loop causing early termination
- 527f3f9: Fixes for interactive CLI

## 1.5.1

### Patch Changes

- bfcc7b1: PostgreSQL improvements and privacy mode

    **PostgreSQL enhancements:**
    - Add connection resilience for serverless databases (Neon, Supabase, etc.) with automatic retry on connection failures
    - Support custom PostgreSQL schemas via `options.schema` config
    - Add schema name validation to prevent SQL injection
    - Improve connection pool error handling to prevent process crashes

    **Privacy mode:**
    - Add `--privacy-mode` CLI flag to hide file paths from output (useful for screen recording/sharing)
    - Can also be enabled via `DEXTO_PRIVACY_MODE=true` environment variable

    **Session improvements:**
    - Add message deduplication in history provider to handle data corruption gracefully
    - Add warning when conversation history hits 10k message limit
    - Improve session deletion to ensure messages are always cleaned up

    **Other fixes:**
    - Sanitize explicit `agentId` for filesystem safety
    - Change verbose flush logs to debug level
    - Export `BaseTypedEventEmitter` from events module

- 4aabdb7: Fix claude caching, added gpt-5.2 models and reasoning effort options in user flows.

## 1.5.0

### Minor Changes

- e7722e5: Minor version bump for new release with bundler, custom tool pkgs, etc.

### Patch Changes

- ee12727: Added support for node-llama (llama.cpp) for local GGUF models. Added Ollama as first-class provider. Updated onboarding/setup flow.
- 1e7e974: Added image bundler, @dexto/image-local and moved tool services outside core. Added registry providers to select core services.
- 4c05310: Improve local model/GGUF model support, bash permission fixes in TUI, and add local/ollama switching/deleting support in web UI
- 5fa79fa: Renamed compression to compaction, added context-awareness to hono, updated cli tool display formatting and added integration test for image-local.
- ef40e60: Upgrades package versions and related changes to MCP SDK. CLI colors improved and token streaming added to status bar.

    Security: Resolve all Dependabot security vulnerabilities. Updated @modelcontextprotocol/sdk to 1.25.2, esbuild to 0.25.0, langchain to 0.3.37, and @langchain/core to 0.3.80. Added pnpm overrides for indirect vulnerabilities (preact@10.27.3, qs@6.14.1, jws@3.2.3, mdast-util-to-hast@13.2.1). Fixed type errors from MCP SDK breaking changes.

- e714418: Added providers for db and cache storages. Expanded settings panel for API keys and other app preferences in WebUI along with other UI/UX enhancements.
- 7d5ab19: Updated WebUI design, event and state management and forms
- 436a900: Add support for openrouter, bedrock, glama, vertex ai, fix model switching issues and new model experience for each

## 1.4.0

### Minor Changes

- f73a519: Revamp CLI. Breaking change to DextoAgent.generate() and stream() apis and hono message APIs, so new minor version. Other fixes for logs, web UI related to message streaming/generating

### Patch Changes

- bd5c097: Add features check for internal tools, fix coding agent and logger agent elicitation
- 3cdce89: Revamp CLI for coding agent, add new events, improve mcp management, custom models, minor UI changes, prompt management
- d640e40: Remove LLM services, tokenizers, just stick with vercel, remove 'router' from schema and all types and docs
- 6f5627d: - Approval timeouts are now optional, defaulting to no timeout (infinite wait)
    - Tool call history now includes success/failure status tracking
- 6e6a3e7: Fix message typings to use proper discriminated unions in core and webui
- c54760f: Revamp context management layer - add partial stream cancellation, message queueing, context compression with LLM, MCP UI support and gaming agent. New APIs and UI changes for these things
- ab47df8: Add approval metadata and ui badge
- 3b4b919: Fixed Ink CLI bugs and updated state management system.

## 1.3.0

### Minor Changes

- eb266af: Migrate WebUI from next-js to vite. Fix any typing in web UI. Improve types in core. minor renames in event schemas

### Patch Changes

- e2f770b: Add changeset for updated schema defaults and updated docs.
- f843b62: Change otel and storage deps to peer dependencies with dynamic imports to reduce bloat

## 1.2.6

### Patch Changes

- 7feb030: Update memory and prompt configs, fix agent install bug

## 1.2.5

### Patch Changes

- c1e814f: ## Logger v2 & Config Enrichment

    ### New Features
    - **Multi-transport logging system**: Configure console, file, and remote logging transports via `logger` field in agent.yml. Supports log levels (error, warn, info, debug, silly) and automatic log rotation for file transports.
    - **Per-agent isolation**: CLI automatically creates per-agent log files at `~/.dexto/logs/<agent-id>.log`, database at `~/.dexto/database/<agent-id>.db`, and blob storage at `~/.dexto/blobs/<agent-id>/`
    - **Agent ID derivation**: Agent ID is now automatically derived from `agentCard.name` (sanitized) or config filename, enabling proper multi-agent isolation without manual configuration

    ### Breaking Changes
    - **Storage blob default changed**: Default blob storage type changed from `local` to `in-memory`. Existing configs with explicit `blob: { type: 'local' }` are unaffected. CLI enrichment provides automatic paths for SQLite and local blob storage.

    ### Improvements
    - **Config enrichment layer**: New `enrichAgentConfig()` in agent-management package adds per-agent paths before initialization, eliminating path resolution in core services
    - **Logger error factory**: Added typed error factory pattern for logger errors following project conventions
    - **Removed wildcard exports**: Logger module now uses explicit named exports for better tree-shaking

    ### Documentation
    - Added complete logger configuration section to agent.yml documentation
    - Documented agentId field and derivation rules
    - Updated storage documentation with CLI auto-configuration notes
    - Added logger v2 architecture notes to core README

- f9bca72: Add changeset for dropping defaultSessions from core layers.
- c0a10cd: Add changeset for mcp http mode patches.
- 81598b5: Decoupled elicitation from tool confirmation. Added `DenialReason` enum and structured error messages to approval responses.
    - Tool approvals and elicitation now independently configurable via `elicitation.enabled` config
    - Approval errors include `reason` (user_denied, timeout, system_denied, etc.) and `message` fields
    - Enables `auto-approve` for tools while preserving interactive elicitation

    Config files without the new `elicitation` section will use defaults. No legacy code paths.

- 4c90ffe: Add changeset for updated telemetry spans.
- 1a20506: update source context usage to also go through preferences + registry flow. added dexto_dev_mode flag for maintainers
- 8f373cc: Migrate server API to Hono framework with feature flag
    - Migrated Express server to Hono with OpenAPI schema generation
    - Added DEXTO_USE_HONO environment variable flag (default: false for backward compatibility)
    - Fixed WebSocket test isolation by adding sessionId filtering
    - Fixed logger context to pass structured objects instead of stringified JSON
    - Fixed CI workflow for OpenAPI docs synchronization
    - Updated documentation links and fixed broken API references

- f28ad7e: Migrate webUI to use client-sdk, add agents.md file to webui,improve types in apis for consumption
- 4dd4998: Add changeset for command approval enhancement and orphaned tool handling
- 5e27806: Add changeset for updated agentCard with protocol version 0.3.0
- a35a256: Migrate from WebSocket to Server-Sent Events (SSE) for real-time streaming
    - Replace WebSocket with SSE for message streaming via new `/api/message-stream` endpoint
    - Refactor approval system from event-based providers to simpler handler pattern
    - Add new APIs for session approval
    - Move session title generation to a separate API
    - Add `ApprovalCoordinator` for multi-client SSE routing with sessionId mapping
    - Add stream and generate methods to DextoAgent and integ tests for itq=

- 0fa6ef5: add gpt 5 codex
- e2fb5f8: Add claude 4.5 opus
- a154ae0: UI refactor with TanStack Query, new agent management package, and Hono as default server

    **Server:**
    - Make Hono the default API server (use `DEXTO_USE_EXPRESS=true` env var to use Express)
    - Fix agentId propagation to Hono server for correct agent name display
    - Fix circular reference crashes in error logging by using structured logger context

    **WebUI:**
    - Integrate TanStack Query for server state management with automatic caching and invalidation
    - Add centralized query key factory and API client with structured error handling
    - Replace manual data fetching with TanStack Query hooks across all components
    - Add Zustand for client-side persistent state (recent agents in localStorage)
    - Add keyboard shortcuts support with react-hotkeys-hook
    - Add optimistic updates for session management via WebSocket events
    - Fix Dialog auto-close bug in CreateMemoryModal
    - Add defensive null handling in MemoryPanel
    - Standardize Prettier formatting (single quotes, 4-space indentation)

    **Agent Management:**
    - Add `@dexto/agent-management` package for centralized agent configuration management
    - Extract agent registry, preferences, and path utilities into dedicated package

    **Internal:**
    - Improve build orchestration and fix dependency imports
    - Add `@dexto/agent-management` to global CLI installation

- ac649fd: Fix error handling and UI bugs, add gpt-5.1, gemini-3

## 1.2.4

### Patch Changes

- cd706e7: bump up version after fixing node-machine-id

## 1.2.3

### Patch Changes

- 5d6ae73: Bump up version to fix bugs

## 1.2.2

## 1.2.1

## 1.2.0

### Minor Changes

- 1e25f91: Update web UI to be default, fix port bugs, update docs

### Patch Changes

- b51e4d9: Add changeset for blob mimetype check patch
- a27ddf0: Add OTEL telemetry to trace agent execution
- 155813c: Add changeset for coding internal tools
- 3a65cde: Update older LLMs to new LLMs, update docs
- 5ba5d38: **Features:**
    - Agent switcher now supports file-based agents loaded via CLI (e.g., `dexto --agent path/to/agent.yml`)
    - Agent selector UI remembers recent agents (up to 5) with localStorage persistence
    - WebUI displays currently active file-based agent and recent agent history
    - Dev server (`pnpm dev`) now auto-opens browser when WebUI is ready
    - Added `/test-api` custom command for automated API test coverage analysis

    **Bug Fixes:**
    - Fixed critical bug where Memory, A2A, and MCP API routes used stale agent references after switching
    - Fixed telemetry shutdown blocking agent switches when observability infrastructure (Jaeger/OTLP) is unavailable
    - Fixed dark mode styling issues when Chrome's Auto Dark Mode is enabled
    - Fixed agent card not updating for A2A and MCP routes after agent switch

    **Improvements:**
    - Refactored `Dexto.createAgent()` to static method, removing unnecessary singleton pattern
    - Improved error handling for agent switching with typed errors (CONFLICT error type, `AgentError.switchInProgress()`)
    - Telemetry now disabled by default (opt-in) in default agent configuration
    - Added localStorage corruption recovery for recent agents list

- 930a4ca: Fixes in UI, docs and agents
- ecad345: Add changeset for allow/deny tool policies.
- 930d75a: Add mcp server restart feature and button in webUI

## 1.1.11

### Patch Changes

- c40b675: - Updated toolResult sanitization flow
    - Added support for video rendering to WebUI
- 015100c: Added new memory manager for creating, storing and managing memories.
    - FileContributor has a new memories contributor for loading memories into SystemPrompt.
- 0760f8a: Fixes to postgres data parsing and url env parsing.
- 5cc6933: Fixes for prompts/resource management, UI improvements, custom slash command support, add support for embedded/linked resources, proper argument handling for prompts
- 40f89f5: Add New Agent buttons, form editor, new APIs, Dexto class
- 3a24d08: Add claude haiku 4.5 support
- 01167a2: Refactors
- a53b87a: feat: Redesign agent registry system with improved agent switching
    - **@dexto/core**: Enhanced agent registry with better ID-based resolution, improved error handling, and normalized registry entries
    - **dexto**: Added agent switching capabilities via API with proper state management
    - **@dexto/webui**: Updated agent selector UI with better UX for switching between agents
    - Agent resolution now uses `agentId` instead of `agentName` throughout the system
    - Registry entries now require explicit `id` field matching the registry key

- 24e5093: Add customize agent capabilities
- c695e57: Add blob storage system for persistent binary data management:
    - Implement blob storage backend with local filesystem support
    - Add blob:// URI scheme for referencing stored blobs
    - Integrate blob storage with resource system for seamless @resource references
    - Add automatic blob expansion in chat history and message references
    - Add real-time cache invalidation events for resources and prompts
    - Fix prompt cache invalidation WebSocket event handling in WebUI
    - Add robustness improvements: empty text validation after resource expansion and graceful blob expansion error handling
    - Support image/file uploads with automatic blob storage
    - Add WebUI components for blob resource display and autocomplete
- 0700f6f: Support for in-built and custom plugins
- 0a5636c: Added a new Approval System and support MCP Elicitations
- 35d48c5: Add chat summary generation

## 1.1.10

## 1.1.9

### Patch Changes

- 27778ba: Add claude 4.5 sonnet and make it default

## 1.1.8

### Patch Changes

- d79d358: Add new functions for agent management to DextoAgent()

## 1.1.7

## 1.1.6

## 1.1.5

### Patch Changes

- e2bd0ce: Update build to not bundle
- 11cbec0: Update READMEs and docs
- 795c7f1: feat: Add @dexto/client-sdk package
    - New lightweight cross-environment client SDK
    - HTTP + optional WebSocket support for messaging
    - Streaming and non-streaming message support
    - Session management, LLM config/catalog access
    - MCP tools integration and search functionality
    - Real-time events support
    - Comprehensive TypeScript types and validation
    - Unit tests and documentation included

- 9d7541c: Add posthog telemetry

## 1.1.4

### Patch Changes

- 2fccffd: Migrating to monorepo

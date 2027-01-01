# @dexto/tui

## 1.25.5

### Patch Changes

- Updated dependencies [601d936]
- Updated dependencies [82bb11d]
    - @dexto/core@1.25.5
    - @dexto/agent-management@1.25.5
    - @dexto/llm@1.25.5
    - @dexto/registry@1.25.5

## 1.25.4

### Patch Changes

- Updated dependencies [3c27e1e]
    - @dexto/core@1.25.4
    - @dexto/agent-management@1.25.4
    - @dexto/llm@1.25.4
    - @dexto/registry@1.25.4

## 1.25.3

### Patch Changes

- Updated dependencies [0743717]
- Updated dependencies [15edf2c]
    - @dexto/core@1.25.3
    - @dexto/agent-management@1.25.3
    - @dexto/llm@1.25.3
    - @dexto/registry@1.25.3

## 1.25.2

### Patch Changes

- Updated dependencies [7c3202f]
    - @dexto/core@1.25.2
    - @dexto/agent-management@1.25.2
    - @dexto/llm@1.25.2
    - @dexto/registry@1.25.2

## 1.25.1

### Patch Changes

- Updated dependencies [e9c88f1]
    - @dexto/agent-management@1.25.1
    - @dexto/core@1.25.1
    - @dexto/llm@1.25.1
    - @dexto/registry@1.25.1

## 1.25.0

### Patch Changes

- e300bdf: Choosing a model with no endpoint now uses its provider's default endpoint instead of keeping the previous model's custom `baseURL`. LLM switch updates accept `baseURL: null` to ask for the default endpoint; leaving `baseURL` out still keeps the current one. The TUI model picker and `dexto acp` model selection use it.
- Updated dependencies [0e29c12]
- Updated dependencies [e300bdf]
- Updated dependencies [72c2292]
    - @dexto/agent-management@1.25.0
    - @dexto/core@1.25.0
    - @dexto/llm@1.25.0
    - @dexto/registry@1.25.0

## 1.24.0

### Patch Changes

- Updated dependencies [272efb7]
- Updated dependencies [9400b4e]
    - @dexto/agent-management@1.24.0
    - @dexto/core@1.24.0
    - @dexto/llm@1.24.0
    - @dexto/registry@1.24.0

## 1.23.0

### Patch Changes

- Updated dependencies [faff83d]
- Updated dependencies [cf21e1a]
- Updated dependencies [85808af]
    - @dexto/agent-management@1.23.0
    - @dexto/core@1.23.0
    - @dexto/llm@1.23.0
    - @dexto/registry@1.23.0

## 1.22.8

### Patch Changes

- Updated dependencies [46883c5]
    - @dexto/core@1.22.8
    - @dexto/agent-management@1.22.8
    - @dexto/llm@1.22.8
    - @dexto/registry@1.22.8

## 1.22.7

### Patch Changes

- Updated dependencies [dd1c029]
    - @dexto/core@1.22.7
    - @dexto/agent-management@1.22.7
    - @dexto/llm@1.22.7
    - @dexto/registry@1.22.7

## 1.22.6

### Patch Changes

- Updated dependencies [b2423a4]
- Updated dependencies [2f79955]
    - @dexto/core@1.22.6
    - @dexto/agent-management@1.22.6
    - @dexto/llm@1.22.6
    - @dexto/registry@1.22.6

## 1.22.5

### Patch Changes

- Updated dependencies [63bb38a]
- Updated dependencies [402e883]
    - @dexto/core@1.22.5
    - @dexto/agent-management@1.22.5
    - @dexto/llm@1.22.5
    - @dexto/registry@1.22.5

## 1.22.4

### Patch Changes

- Updated dependencies [6a32494]
    - @dexto/core@1.22.4
    - @dexto/agent-management@1.22.4
    - @dexto/llm@1.22.4
    - @dexto/registry@1.22.4

## 1.22.3

### Patch Changes

- Updated dependencies [0bb051d]
    - @dexto/agent-management@1.22.3
    - @dexto/core@1.22.3
    - @dexto/llm@1.22.3
    - @dexto/registry@1.22.3

## 1.22.2

### Patch Changes

- Updated dependencies [bc4bf99]
    - @dexto/agent-management@1.22.2
    - @dexto/core@1.22.2
    - @dexto/llm@1.22.2
    - @dexto/registry@1.22.2

## 1.22.1

### Patch Changes

- e7383ce: A failed compaction summary no longer compacts. The chat keeps its full history instead of a lossy fallback that kept only the last three user messages. A failed summary is retried once in two halves. If the history is over the model's context window and compaction still fails (for example, after switching to a smaller model), the turn stops before the model call with a clear `context_compaction_failed` error and leaves the history untouched. Before, that request was sent and failed with the provider's raw overflow error. The error is not retried automatically and emits no `context:compacted` event; its hints tell the person to send again or switch to a model with a larger window. The TUI clears its compacting indicator when a fatal error ends the turn.
- Updated dependencies [e7383ce]
- Updated dependencies [d12c5fd]
    - @dexto/core@1.22.1
    - @dexto/agent-management@1.22.1
    - @dexto/llm@1.22.1
    - @dexto/registry@1.22.1

## 1.22.0

### Patch Changes

- Updated dependencies [dfeb7d4]
- Updated dependencies [dfeb7d4]
    - @dexto/agent-management@1.22.0
    - @dexto/core@1.22.0
    - @dexto/llm@1.22.0
    - @dexto/registry@1.22.0

## 1.21.6

### Patch Changes

- @dexto/core@1.21.6
- @dexto/llm@1.21.6
- @dexto/agent-management@1.21.6
- @dexto/registry@1.21.6

## 1.21.5

### Patch Changes

- Updated dependencies [d086378]
- Updated dependencies [e3bb41c]
    - @dexto/core@1.21.5
    - @dexto/agent-management@1.21.5
    - @dexto/llm@1.21.5
    - @dexto/registry@1.21.5

## 1.21.4

### Patch Changes

- Updated dependencies [9c46e0f]
    - @dexto/agent-management@1.21.4
    - @dexto/core@1.21.4
    - @dexto/llm@1.21.4
    - @dexto/registry@1.21.4

## 1.21.3

### Patch Changes

- Updated dependencies [30dcdf5]
    - @dexto/agent-management@1.21.3
    - @dexto/core@1.21.3
    - @dexto/llm@1.21.3
    - @dexto/registry@1.21.3

## 1.21.2

### Patch Changes

- Updated dependencies [3b32b70]
    - @dexto/core@1.21.2
    - @dexto/agent-management@1.21.2
    - @dexto/llm@1.21.2
    - @dexto/registry@1.21.2

## 1.21.1

### Patch Changes

- Updated dependencies [9c42c9c]
    - @dexto/core@1.21.1
    - @dexto/agent-management@1.21.1
    - @dexto/llm@1.21.1
    - @dexto/registry@1.21.1

## 1.21.0

### Patch Changes

- Updated dependencies [e729ddd]
- Updated dependencies [92d3f66]
- Updated dependencies [e9283f4]
    - @dexto/agent-management@1.21.0
    - @dexto/core@1.21.0
    - @dexto/llm@1.21.0
    - @dexto/registry@1.21.0

## 1.20.0

### Patch Changes

- Updated dependencies [c34d726]
    - @dexto/agent-management@1.20.0
    - @dexto/core@1.20.0
    - @dexto/llm@1.20.0
    - @dexto/registry@1.20.0

## 1.19.10

### Patch Changes

- Updated dependencies [db49ce8]
    - @dexto/core@1.19.10
    - @dexto/agent-management@1.19.10
    - @dexto/llm@1.19.10
    - @dexto/registry@1.19.10

## 1.19.9

### Patch Changes

- Updated dependencies [d688240]
    - @dexto/core@1.19.9
    - @dexto/agent-management@1.19.9
    - @dexto/llm@1.19.9
    - @dexto/registry@1.19.9

## 1.19.8

### Patch Changes

- Updated dependencies [98eb8fb]
    - @dexto/core@1.19.8
    - @dexto/agent-management@1.19.8
    - @dexto/llm@1.19.8
    - @dexto/registry@1.19.8

## 1.19.7

### Patch Changes

- Updated dependencies [ee6dfd5]
    - @dexto/core@1.19.7
    - @dexto/agent-management@1.19.7
    - @dexto/llm@1.19.7
    - @dexto/registry@1.19.7

## 1.19.6

### Patch Changes

- 1b3fe94: `dexto acp` sessions offer the TUI's four modes (Asks you, Plan, Accept edits, Full access), list and run the agent's slash commands, and report context usage after each turn. `@dexto/tui` exports the shared rules as `@dexto/tui/host-rules`.
- Updated dependencies [234787b]
- Updated dependencies [197b5f5]
    - @dexto/agent-management@1.19.6
    - @dexto/core@1.19.6
    - @dexto/llm@1.19.6
    - @dexto/registry@1.19.6

## 1.19.5

### Patch Changes

- Updated dependencies [80e53da]
- Updated dependencies [f4475d7]
- Updated dependencies [7cc877f]
- Updated dependencies [0572e3d]
- Updated dependencies [0689ed2]
- Updated dependencies [ed1c456]
- Updated dependencies [1c0e47d]
- Updated dependencies [fb815eb]
- Updated dependencies [eec24ce]
    - @dexto/agent-management@1.19.5
    - @dexto/core@1.19.5
    - @dexto/llm@1.19.5
    - @dexto/registry@1.19.5

## 1.19.4

### Patch Changes

- Updated dependencies [ccca53c]
    - @dexto/core@1.19.4
    - @dexto/agent-management@1.19.4
    - @dexto/llm@1.19.4
    - @dexto/registry@1.19.4

## 1.19.3

### Patch Changes

- Updated dependencies [023c262]
- Updated dependencies [0cd288b]
    - @dexto/core@1.19.3
    - @dexto/agent-management@1.19.3
    - @dexto/llm@1.19.3
    - @dexto/registry@1.19.3

## 1.19.2

### Patch Changes

- Updated dependencies [5293e60]
    - @dexto/agent-management@1.19.2
    - @dexto/core@1.19.2
    - @dexto/llm@1.19.2
    - @dexto/registry@1.19.2

## 1.19.1

### Patch Changes

- Updated dependencies [5d74a71]
- Updated dependencies [6042c83]
- Updated dependencies [e0db54d]
    - @dexto/core@1.19.1
    - @dexto/agent-management@1.19.1
    - @dexto/llm@1.19.1
    - @dexto/registry@1.19.1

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

- Updated dependencies [46915b1]
- Updated dependencies [d57b42d]
- Updated dependencies [e229d40]
- Updated dependencies [110d8e5]
    - @dexto/core@1.19.0
    - @dexto/agent-management@1.19.0
    - @dexto/llm@1.19.0
    - @dexto/registry@1.19.0

## 1.18.1

### Patch Changes

- Updated dependencies [c366586]
    - @dexto/core@1.18.1
    - @dexto/agent-management@1.18.1
    - @dexto/llm@1.18.1
    - @dexto/registry@1.18.1

## 1.18.0

### Minor Changes

- 9a75f3a: Support for dexto 2.0's sign-in:
    - `@dexto/agent-management`: the Dexto sign-in store and OAuth client (`dextoAccounts`, `dextoSignIn`, `dextoCloud`), Dexto models on the sign-in (`dextoGateway`, used by `createModelAuthResolver` for `dexto-nova`), and the Dexto MCP for local sessions (`dextoMcp`). `isDextoAuthenticated` and `canUseDextoProvider` read the sign-in; `getDextoApiKeyFromAuth` is removed.
    - `@dexto/cloud-client`: new, a typed client for Dexto's public `/v1` API.
    - `@dexto/tui`: the host's sign-in services are `currentSignIn`, `signIn`, `signOut` and `dextoCreditBalance`, replacing 1.x's login internals.

### Patch Changes

- 9a75f3a: Chats in the interactive CLI can sync to the signed-in person's Dexto Cloud account, redacted. Sync is off until you turn it on with `/sync on`, which says what syncs before anything does. `/sync` shows or changes sync (`/sync off`, `/sync on project`, `/sync off project`), `/private` keeps a chat on this machine and deletes its cloud copy, and `dexto chat delete` deletes the cloud copy too. Signing in asks for the `chats:sync` scope only while sync is on. A 2.0 beta's saved default of sync on now reads as off; run `/sync on` to keep syncing.
- 9a75f3a: `dexto` 2.0 drops the 1.x local-agent commands: `setup`, `connect`, `agents`, `which`, `init`, `create-app`, `init-app`, `image`, `create-image`, `plugin`, `mcp`, `search`, `--mode web|server|mcp` (with the embedded Web UI and the Docker server image), `--skip-setup`, `--no-auto-install`, `--image`, `--dev` and `--port`. The interactive chat, `dexto run`, `chat`, `upgrade`, `uninstall` and the cloud commands stay. The first start needs a provider key in the environment or `dexto login` (signed in, it starts on Dexto models) instead of opening setup. Hints in other packages no longer name the removed commands. packages/cli/CLI.md maps each removed command to its replacement.
- 9a75f3a: Three string clean-ups no longer slow down badly on long runs of the same character: trimming trailing slashes from the Cloud API base URL, redacting credentials in a resource URI that is not a valid URL, and joining a multi-line tool argument onto one row.
- 9a75f3a: With `DEXTO_PALETTE=signal`, the first run, `dexto login` (browser and `--device`), `whoami`, errors, `--help` and the update notice use the Signal look. Without it, output is unchanged. `@dexto/agent-management` sign-in now hands the CLI a prompt to show (`SignInPrompt`) and says why a sign-in ended (`SignInEnded`).
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
    - @dexto/core@1.18.0
    - @dexto/agent-management@1.18.0
    - @dexto/llm@1.18.0
    - @dexto/registry@1.18.0

## 1.17.0

### Patch Changes

- Updated dependencies [da25d8c]
- Updated dependencies [2827371]
- Updated dependencies [960e656]
- Updated dependencies [503c31d]
- Updated dependencies [cd30ac1]
- Updated dependencies [cc28d92]
- Updated dependencies [8719e1e]
- Updated dependencies [c0848d6]
- Updated dependencies [4619707]
- Updated dependencies [395eed2]
- Updated dependencies [09be87c]
- Updated dependencies [3034ae7]
- Updated dependencies [e361868]
- Updated dependencies [4df6177]
- Updated dependencies [f38dc1f]
- Updated dependencies [1acdc07]
- Updated dependencies [fcb27f2]
- Updated dependencies [15a8e9f]
- Updated dependencies [4b9dbc3]
- Updated dependencies [65d848a]
- Updated dependencies [6cbdd47]
- Updated dependencies [2132ed2]
- Updated dependencies [005da68]
    - @dexto/agent-management@1.17.0
    - @dexto/core@1.17.0
    - @dexto/llm@1.17.0
    - @dexto/registry@1.17.0

## 1.16.6

### Patch Changes

- Updated dependencies [489e1a7]
- Updated dependencies [70960ab]
- Updated dependencies [c0a33d0]
    - @dexto/core@1.16.6
    - @dexto/agent-management@1.16.6
    - @dexto/llm@1.16.6
    - @dexto/registry@1.16.6

## 1.16.5

### Patch Changes

- Updated dependencies [3058397]
    - @dexto/core@1.16.5
    - @dexto/agent-management@1.16.5
    - @dexto/llm@1.16.5
    - @dexto/registry@1.16.5

## 1.16.4

### Patch Changes

- Updated dependencies [e18778a]
    - @dexto/core@1.16.4
    - @dexto/agent-management@1.16.4
    - @dexto/llm@1.16.4
    - @dexto/registry@1.16.4

## 1.16.3

### Patch Changes

- Updated dependencies [bfe6300]
    - @dexto/core@1.16.3
    - @dexto/agent-management@1.16.3
    - @dexto/llm@1.16.3
    - @dexto/registry@1.16.3

## 1.16.2

### Patch Changes

- Updated dependencies [f80f6e7]
    - @dexto/core@1.16.2
    - @dexto/agent-management@1.16.2
    - @dexto/llm@1.16.2
    - @dexto/registry@1.16.2

## 1.16.1

### Patch Changes

- Updated dependencies [1064696]
- Updated dependencies [77dc15c]
- Updated dependencies [749f275]
- Updated dependencies [360a05f]
- Updated dependencies [5471dd3]
- Updated dependencies [ff72927]
    - @dexto/agent-management@1.16.1
    - @dexto/core@1.16.1
    - @dexto/llm@1.16.1
    - @dexto/registry@1.16.1

## 1.16.0

### Patch Changes

- Updated dependencies [4c3b408]
- Updated dependencies [5f6c02f]
    - @dexto/core@1.16.0
    - @dexto/agent-management@1.16.0
    - @dexto/llm@1.16.0
    - @dexto/registry@1.16.0

## 1.15.0

### Patch Changes

- Updated dependencies [e44ecb3]
    - @dexto/core@1.15.0
    - @dexto/agent-management@1.15.0
    - @dexto/llm@1.15.0
    - @dexto/registry@1.15.0

## 1.14.6

### Patch Changes

- Updated dependencies [2e03ad2]
    - @dexto/core@1.14.6
    - @dexto/agent-management@1.14.6
    - @dexto/llm@1.14.6
    - @dexto/registry@1.14.6

## 1.14.5

### Patch Changes

- Updated dependencies [77101ce]
- Updated dependencies [e17975f]
- Updated dependencies [3f3c456]
- Updated dependencies [7cdf653]
- Updated dependencies [ce63e57]
    - @dexto/core@1.14.5
    - @dexto/agent-management@1.14.5
    - @dexto/llm@1.14.5
    - @dexto/registry@1.14.5

## 1.14.4

### Patch Changes

- Updated dependencies [3667848]
    - @dexto/core@1.14.4
    - @dexto/agent-management@1.14.4
    - @dexto/llm@1.14.4
    - @dexto/registry@1.14.4

## 1.14.3

### Patch Changes

- Updated dependencies [f9cea71]
- Updated dependencies [dbb401d]
    - @dexto/core@1.14.3
    - @dexto/agent-management@1.14.3
    - @dexto/llm@1.14.3
    - @dexto/registry@1.14.3

## 1.14.2

### Patch Changes

- 2424298: Retry a model step once when the reply ends with finish reason "other" and no text, tool calls or usage. If the retry is also empty, fail with "The model ended its reply without answering. Try again." `llm:retrying` now has a `reason` (`transient_error` or `empty_response`) and is sent on session event streams too. The Web UI and TUI drop the reasoning an empty reply streamed so it is not shown twice.
- Updated dependencies [2424298]
    - @dexto/core@1.14.2
    - @dexto/agent-management@1.14.2
    - @dexto/llm@1.14.2
    - @dexto/registry@1.14.2

## 1.14.1

### Patch Changes

- Updated dependencies [b60cc45]
- Updated dependencies [de81ae5]
    - @dexto/agent-management@1.14.1
    - @dexto/core@1.14.1
    - @dexto/llm@1.14.1
    - @dexto/registry@1.14.1

## 1.14.0

### Minor Changes

- feaa7aa: Add scope-aware session approval choices and a local `/permissions` selector to inspect and revoke remembered tool and action grants. Keep agent permission defaults and headless behavior unchanged. Honor mandatory manual approval policy in TUI auto modes and use exact approval scopes for complex shell commands.

### Patch Changes

- d5ebf16: Honor configured permissions across TUI and headless runs, add a shared permissions-mode option and consistent auto-approval aliases, expose correlated approval-required output without interrupting model recovery, and display configured approvals in the TUI.
- 69bfcc3: Restore resumed conversation and input history before submitting startup or fast manual prompts, preserving each submission and newer drafts. Keep transcript output in chronological order, including static terminal scrollback, and ignore stale history after switching sessions.
- cf92822: Keep steer and follow-up queue previews scoped to the active TUI session, including pending snapshots that finish after a session switch.
- Updated dependencies [eec55be]
- Updated dependencies [f23f4ee]
- Updated dependencies [4cb931b]
- Updated dependencies [331e59d]
- Updated dependencies [5fd0113]
- Updated dependencies [a7c393b]
- Updated dependencies [f5ee16a]
- Updated dependencies [feaa7aa]
    - @dexto/core@1.14.0
    - @dexto/agent-management@1.14.0
    - @dexto/llm@1.14.0
    - @dexto/registry@1.14.0

## 1.13.5

### Patch Changes

- Updated dependencies [d956e72]
- Updated dependencies [6c70654]
    - @dexto/core@1.13.5
    - @dexto/agent-management@1.13.5
    - @dexto/llm@1.13.5
    - @dexto/registry@1.13.5

## 1.13.4

### Patch Changes

- Updated dependencies [d7277f2]
    - @dexto/core@1.13.4
    - @dexto/agent-management@1.13.4
    - @dexto/llm@1.13.4
    - @dexto/registry@1.13.4

## 1.13.3

### Patch Changes

- Updated dependencies [f1086b2]
    - @dexto/core@1.13.3
    - @dexto/agent-management@1.13.3
    - @dexto/llm@1.13.3
    - @dexto/registry@1.13.3

## 1.13.2

### Patch Changes

- Updated dependencies [8018f83]
    - @dexto/core@1.13.2
    - @dexto/agent-management@1.13.2
    - @dexto/llm@1.13.2
    - @dexto/registry@1.13.2

## 1.13.1

### Patch Changes

- Updated dependencies [7027137]
- Updated dependencies [10b2d79]
- Updated dependencies [51d1104]
    - @dexto/core@1.13.1
    - @dexto/agent-management@1.13.1
    - @dexto/llm@1.13.1
    - @dexto/registry@1.13.1

## 1.13.0

### Patch Changes

- Updated dependencies [0ce074d]
    - @dexto/core@1.13.0
    - @dexto/agent-management@1.13.0
    - @dexto/llm@1.13.0
    - @dexto/registry@1.13.0

## 1.12.1

### Patch Changes

- Updated dependencies [3226ccd]
    - @dexto/llm@1.12.1
    - @dexto/core@1.12.1
    - @dexto/agent-management@1.12.1
    - @dexto/registry@1.12.1

## 1.12.0

### Patch Changes

- Updated dependencies [ac56fbf]
    - @dexto/registry@1.12.0
    - @dexto/core@1.12.0
    - @dexto/llm@1.12.0
    - @dexto/agent-management@1.12.0

## 1.11.0

### Minor Changes

- 3b220fd: Replace source-composed Skills with one injected exact-name `Skills` implementation and the
  `skill_load` tool contract. Local skills use the canonical `.agents/skills` roots, while hosted
  storage and resolution remain owned by the host image. This is an intentional forward-rolling
  migration: Cloud consumers will take the exact tested Core artifact/version before their dependent
  changes merge, so the removed source-composed APIs are not retained as compatibility exports.

### Patch Changes

- Updated dependencies [3b220fd]
    - @dexto/core@1.11.0
    - @dexto/agent-management@1.11.0
    - @dexto/llm@1.11.0
    - @dexto/registry@1.11.0

## 1.10.4

### Patch Changes

- Updated dependencies [8d0d2d9]
    - @dexto/core@1.10.4
    - @dexto/agent-management@1.10.4
    - @dexto/llm@1.10.4
    - @dexto/registry@1.10.4

## 1.10.3

### Patch Changes

- cd4e593: Route user-facing CLI and package documentation links through `cli.dexto.ai`.
- Updated dependencies [cd4e593]
- Updated dependencies [dd77b34]
    - @dexto/agent-management@1.10.3
    - @dexto/core@1.10.3
    - @dexto/llm@1.10.3
    - @dexto/registry@1.10.3

## 1.10.2

### Patch Changes

- Updated dependencies [69da86f]
    - @dexto/llm@1.10.2
    - @dexto/agent-management@1.10.2
    - @dexto/core@1.10.2
    - @dexto/registry@1.10.2

## 1.10.1

### Patch Changes

- e8fa852: Add typed tool activity presentation metadata so hosts can render stable lifecycle labels and
  count-aware summaries while preserving serialized presentation details across tool execution.
- Updated dependencies [91dd3f1]
- Updated dependencies [e8fa852]
    - @dexto/core@1.10.1
    - @dexto/agent-management@1.10.1
    - @dexto/llm@1.10.1
    - @dexto/registry@1.10.1

## 1.10.0

### Patch Changes

- Updated dependencies [f700ba1]
    - @dexto/agent-management@1.10.0
    - @dexto/core@1.10.0
    - @dexto/llm@1.10.0
    - @dexto/registry@1.10.0

## 1.9.8

### Patch Changes

- Updated dependencies [bceff08]
    - @dexto/core@1.9.8
    - @dexto/agent-management@1.9.8
    - @dexto/llm@1.9.8
    - @dexto/registry@1.9.8

## 1.9.7

### Patch Changes

- Updated dependencies [378fd48]
    - @dexto/core@1.9.7
    - @dexto/agent-management@1.9.7
    - @dexto/llm@1.9.7
    - @dexto/registry@1.9.7

## 1.9.6

### Patch Changes

- Updated dependencies [c21d575]
    - @dexto/llm@1.9.6
    - @dexto/agent-management@1.9.6
    - @dexto/core@1.9.6
    - @dexto/registry@1.9.6

## 1.9.5

### Patch Changes

- Updated dependencies [c65884d]
- Updated dependencies [cc1ef74]
    - @dexto/llm@1.9.5
    - @dexto/core@1.9.5
    - @dexto/agent-management@1.9.5
    - @dexto/registry@1.9.5

## 1.9.4

### Patch Changes

- Updated dependencies [4c76e49]
    - @dexto/core@1.9.4
    - @dexto/agent-management@1.9.4
    - @dexto/llm@1.9.4
    - @dexto/registry@1.9.4

## 1.9.3

### Patch Changes

- Updated dependencies [469c76f]
    - @dexto/core@1.9.3
    - @dexto/agent-management@1.9.3
    - @dexto/llm@1.9.3
    - @dexto/registry@1.9.3

## 1.9.2

### Patch Changes

- Updated dependencies [12e9d09]
    - @dexto/core@1.9.2
    - @dexto/agent-management@1.9.2
    - @dexto/llm@1.9.2
    - @dexto/registry@1.9.2

## 1.9.1

### Patch Changes

- Updated dependencies [95cac59]
- Updated dependencies [023f297]
    - @dexto/core@1.9.1
    - @dexto/llm@1.9.1
    - @dexto/agent-management@1.9.1
    - @dexto/registry@1.9.1

## 1.9.0

### Patch Changes

- d0a8aa5: Refine agent loop approval, queue, and session persistence behavior.
- Updated dependencies [5500bad]
- Updated dependencies [d0a8aa5]
    - @dexto/core@1.9.0
    - @dexto/llm@1.9.0
    - @dexto/agent-management@1.9.0
    - @dexto/registry@1.9.0

## 1.8.12

### Patch Changes

- Updated dependencies [da13bd1]
    - @dexto/core@1.8.12
    - @dexto/agent-management@1.8.12
    - @dexto/llm@1.8.12
    - @dexto/registry@1.8.12

## 1.8.11

### Patch Changes

- Updated dependencies [1704a08]
    - @dexto/core@1.8.11
    - @dexto/agent-management@1.8.11
    - @dexto/llm@1.8.11
    - @dexto/registry@1.8.11

## 1.8.10

### Patch Changes

- Updated dependencies [e316b08]
    - @dexto/core@1.8.10
    - @dexto/agent-management@1.8.10
    - @dexto/llm@1.8.10
    - @dexto/registry@1.8.10

## 1.8.9

### Patch Changes

- Updated dependencies [c3bd5fd]
    - @dexto/llm@1.8.9
    - @dexto/agent-management@1.8.9
    - @dexto/core@1.8.9
    - @dexto/registry@1.8.9

## 1.8.8

### Patch Changes

- Updated dependencies [649b0a2]
    - @dexto/core@1.8.8
    - @dexto/llm@1.8.8
    - @dexto/agent-management@1.8.8
    - @dexto/registry@1.8.8

## 1.8.7

### Patch Changes

- Updated dependencies [5e2aaea]
    - @dexto/llm@1.8.7
    - @dexto/agent-management@1.8.7
    - @dexto/core@1.8.7
    - @dexto/registry@1.8.7

## 1.8.6

### Patch Changes

- @dexto/core@1.8.6
- @dexto/llm@1.8.6
- @dexto/agent-management@1.8.6
- @dexto/registry@1.8.6

## 1.8.5

### Patch Changes

- Updated dependencies [a4a9d36]
- Updated dependencies [ee05731]
    - @dexto/llm@1.8.5
    - @dexto/core@1.8.5
    - @dexto/agent-management@1.8.5
    - @dexto/registry@1.8.5

## 1.8.4

### Patch Changes

- Updated dependencies [d29369b]
    - @dexto/core@1.8.4
    - @dexto/agent-management@1.8.4
    - @dexto/llm@1.8.4
    - @dexto/registry@1.8.4

## 1.8.3

### Patch Changes

- 03e8fa9: Split blocked interactions from LLM response events and update event consumers.
- Updated dependencies [03e8fa9]
    - @dexto/core@1.8.3
    - @dexto/agent-management@1.8.3
    - @dexto/llm@1.8.3
    - @dexto/registry@1.8.3

## 1.8.2

### Patch Changes

- a93c02b: Add provider auth profiles and ChatGPT Login connect support
- Updated dependencies [a93c02b]
    - @dexto/agent-management@1.8.2
    - @dexto/core@1.8.2
    - @dexto/llm@1.8.2
    - @dexto/registry@1.8.2

## 1.8.1

### Patch Changes

- a50dd28: Extract shared LLM catalog and reasoning metadata into @dexto/llm, wire core, CLI, TUI, server, and agent-management to consume it, and use OpenAI-compatible Dexto Nova transport semantics.
- Updated dependencies [a50dd28]
    - @dexto/llm@1.8.1
    - @dexto/core@1.8.1
    - @dexto/agent-management@1.8.1
    - @dexto/registry@1.8.1

## 1.8.0

### Minor Changes

- 241875a: Rebuild runtime storage, skills, workspace-backed tools, and turn execution architecture.

### Patch Changes

- Updated dependencies [241875a]
    - @dexto/agent-management@1.8.0
    - @dexto/core@1.8.0
    - @dexto/registry@1.8.0

## 1.7.2

### Patch Changes

- Updated dependencies [867b718]
    - @dexto/core@1.7.2
    - @dexto/agent-management@1.7.2
    - @dexto/registry@1.7.2

## 1.7.1

### Patch Changes

- Updated dependencies [d1da676]
- Updated dependencies [3083fc9]
- Updated dependencies [9ad8077]
    - @dexto/core@1.7.1
    - @dexto/agent-management@1.7.1
    - @dexto/registry@1.7.1

## 1.7.0

### Patch Changes

- Updated dependencies [e447084]
    - @dexto/core@1.7.0
    - @dexto/agent-management@1.7.0
    - @dexto/registry@1.7.0

## 1.6.27

### Patch Changes

- Updated dependencies [6124420]
- Updated dependencies [b2fa84d]
    - @dexto/core@1.6.27
    - @dexto/agent-management@1.6.27
    - @dexto/registry@1.6.27

## 1.6.26

### Patch Changes

- f996287: Persist core-owned interaction state with the existing storage layers and update the TUI/CLI call sites for the new async session tool preference APIs.
- Updated dependencies [f996287]
- Updated dependencies [ef83053]
- Updated dependencies [e5b1437]
- Updated dependencies [0682d85]
- Updated dependencies [b5f04bc]
    - @dexto/core@1.6.26
    - @dexto/agent-management@1.6.26
    - @dexto/registry@1.6.26

## 1.6.25

### Patch Changes

- 0e00c51: Improve the Ink CLI insufficient-credits experience with an interactive billing recovery flow.

    Users can now open billing directly from the TUI, choose a top-up amount, launch a hosted checkout session, and refresh their balance after payment instead of seeing a raw insufficient-balance exception.
    - @dexto/core@1.6.25
    - @dexto/agent-management@1.6.25
    - @dexto/registry@1.6.25

## 1.6.24

### Patch Changes

- Updated dependencies [f2358d9]
    - @dexto/core@1.6.24
    - @dexto/agent-management@1.6.24
    - @dexto/registry@1.6.24

## 1.6.23

### Patch Changes

- 8f6330b: Publish LLM usage analytics cost metrics.
    - `dexto` / `@dexto/tui`: include estimated USD cost and per-bucket cost fields in CLI LLM usage analytics.
    - `@dexto/webui`: include estimated USD cost and per-bucket cost fields in WebUI LLM usage analytics.
    - `@dexto/analytics`: extend the shared `dexto_llm_tokens_consumed` event payload with cost fields.
    - `@dexto/core`: emit `costBreakdown` alongside `estimatedCost` from shared LLM pricing metadata.
    - `@dexto/server`: forward the emitted cost breakdown through usage delivery and A2A SSE events.

- Updated dependencies [8f6330b]
- Updated dependencies [4671d88]
    - @dexto/core@1.6.23
    - @dexto/agent-management@1.6.23
    - @dexto/registry@1.6.23

## 1.6.22

### Patch Changes

- 3bf5549: Add media-aware filesystem reads and resource-backed multimodal handling.

    This expands supported file type capabilities for audio, video, and document inputs, preserves resource references for history and UI rehydration, and updates prompt/session handling to project multimodal content more reliably across core, server, and WebUI flows.

- Updated dependencies [a87712a]
- Updated dependencies [3bf5549]
    - @dexto/agent-management@1.6.22
    - @dexto/core@1.6.22
    - @dexto/registry@1.6.22

## 1.6.21

### Patch Changes

- Updated dependencies [c51501e]
- Updated dependencies [80608eb]
    - @dexto/agent-management@1.6.21
    - @dexto/core@1.6.21
    - @dexto/registry@1.6.21

## 1.6.20

### Patch Changes

- Updated dependencies [059b3d1]
    - @dexto/agent-management@1.6.20
    - @dexto/core@1.6.20
    - @dexto/registry@1.6.20

## 1.6.19

### Patch Changes

- Updated dependencies [aa54df6]
- Updated dependencies [015dd4f]
    - @dexto/core@1.6.19
    - @dexto/agent-management@1.6.19
    - @dexto/registry@1.6.19

## 1.6.18

### Patch Changes

- Updated dependencies [29bd887]
- Updated dependencies [3d4fb3d]
- Updated dependencies [beb8efa]
    - @dexto/agent-management@1.6.18
    - @dexto/core@1.6.18
    - @dexto/registry@1.6.18

## 1.6.17

### Patch Changes

- 2b4603a: Add direct cloud-agent chat support to the CLI, including agent selection, shared Ink UI support through a backend adapter layer, and cloud session,
  streaming, approval, and cancel flows. Also align cloud behavior with the local CLI for command availability, approval handling, and context clearing.
- Updated dependencies [302d1c3]
    - @dexto/core@1.6.17
    - @dexto/agent-management@1.6.17
    - @dexto/registry@1.6.17

## 1.6.16

### Patch Changes

- Updated dependencies [11acdc1]
    - @dexto/core@1.6.16
    - @dexto/agent-management@1.6.16
    - @dexto/registry@1.6.16

## 1.6.15

### Patch Changes

- Updated dependencies [6a490b0]
    - @dexto/agent-management@1.6.15
    - @dexto/core@1.6.15
    - @dexto/registry@1.6.15

## 1.6.14

### Patch Changes

- @dexto/core@1.6.14
- @dexto/agent-management@1.6.14
- @dexto/registry@1.6.14

## 1.6.13

### Patch Changes

- 8ae630a: Adds ChatGPT login via codex so users can reuse their subscriptions.
- Updated dependencies [663ac8e]
- Updated dependencies [8ae630a]
    - @dexto/agent-management@1.6.13
    - @dexto/core@1.6.13
    - @dexto/registry@1.6.13

## 1.6.12

### Patch Changes

- @dexto/core@1.6.12
- @dexto/agent-management@1.6.12
- @dexto/registry@1.6.12

## 1.6.11

### Patch Changes

- @dexto/core@1.6.11
- @dexto/agent-management@1.6.11
- @dexto/registry@1.6.11

## 1.6.10

### Patch Changes

- @dexto/core@1.6.10
- @dexto/agent-management@1.6.10
- @dexto/registry@1.6.10

## 1.6.9

### Patch Changes

- dfbabfc: Improve the `/models` picker with curated **Featured**, cross-session **Recents**, and synced **Favorites** sections across TUI/WebUI.

    Also improves featured-model selection fairness across providers and prevents stale deleted local models from being selectable.

- 1025ea7: Add session forking with visible lineage across core, API, and CLI UX:
    - Add `forkSession(parentSessionId)` in core and expose `POST /api/sessions/:sessionId/fork`.
    - Persist child lineage via `parentSessionId` and clone persisted message history.
    - Generate forked session titles as `Fork: ...` (from parent title or parent ID fallback).
    - Surface fork lineage in `/resume` and `dexto session list`, and add a new interactive `/fork` command.

- Updated dependencies [dfbabfc]
- Updated dependencies [1025ea7]
    - @dexto/agent-management@1.6.9
    - @dexto/core@1.6.9
    - @dexto/registry@1.6.9

## 1.6.8

### Patch Changes

- @dexto/core@1.6.8
- @dexto/agent-management@1.6.8
- @dexto/registry@1.6.8

## 1.6.7

### Patch Changes

- 785978b: Fix upload standalone bianries release tag finding logic
- Updated dependencies [785978b]
    - @dexto/agent-management@1.6.7
    - @dexto/core@1.6.7
    - @dexto/registry@1.6.7

## 1.6.6

### Patch Changes

- 7e2bcd2: fix windows escape sequence
- Updated dependencies [7e2bcd2]
    - @dexto/agent-management@1.6.6
    - @dexto/core@1.6.6
    - @dexto/registry@1.6.6

## 1.6.5

### Patch Changes

- 60aab0e: Fix windows build for binary distribution
- Updated dependencies [60aab0e]
- Updated dependencies [19a4983]
    - @dexto/agent-management@1.6.5
    - @dexto/core@1.6.5
    - @dexto/registry@1.6.5

## 1.6.4

### Patch Changes

- 7cb9082: Bump to test binary distribution
- Updated dependencies [7cb9082]
    - @dexto/agent-management@1.6.4
    - @dexto/core@1.6.4
    - @dexto/registry@1.6.4

## 1.6.3

### Patch Changes

- @dexto/core@1.6.3
- @dexto/agent-management@1.6.3
- @dexto/registry@1.6.3

## 1.6.2

### Patch Changes

- 1b3a411: Migrate ink-cli stuff to separate TUI package
- Updated dependencies [5e6383d]
- Updated dependencies [7b2c395]
    - @dexto/agent-management@1.6.2
    - @dexto/core@1.6.2
    - @dexto/registry@1.6.2

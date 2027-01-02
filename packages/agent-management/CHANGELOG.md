# @dexto/agent-management

## 1.25.5

### Patch Changes

- Updated dependencies [601d936]
- Updated dependencies [82bb11d]
    - @dexto/core@1.25.5
    - @dexto/agent-config@1.25.5
    - @dexto/tools-builtins@1.25.5
    - @dexto/llm@1.25.5

## 1.25.4

### Patch Changes

- 3c27e1e: Use `DEXTO_API_KEY` before a saved sign-in, as the CLI docs say, so a key set for a run acts and bills as its own account and organization instead of whatever sign-in is saved on the machine. `dexto whoami` notes a saved sign-in that the key overrides.

    A `DEXTO_API_KEY` in a project `.env` now beats the user's sign-in, which changes which organization gets billed.

- Updated dependencies [3c27e1e]
    - @dexto/core@1.25.4
    - @dexto/agent-config@1.25.4
    - @dexto/tools-builtins@1.25.4
    - @dexto/llm@1.25.4

## 1.25.3

### Patch Changes

- Updated dependencies [0743717]
- Updated dependencies [15edf2c]
    - @dexto/core@1.25.3
    - @dexto/agent-config@1.25.3
    - @dexto/tools-builtins@1.25.3
    - @dexto/llm@1.25.3

## 1.25.2

### Patch Changes

- Updated dependencies [7c3202f]
    - @dexto/core@1.25.2
    - @dexto/agent-config@1.25.2
    - @dexto/tools-builtins@1.25.2
    - @dexto/llm@1.25.2

## 1.25.1

### Patch Changes

- e9c88f1: Add `dexto workspace postgres create <name>`, `migrate <resource_id> <migration_id> <file|->` and `grant <resource_id> <function_id> --access read|write`. They call `dexto_postgres_create`, `dexto_postgres_migrate` and `dexto_postgres_grant`, need `data_resources:write` (now a scope the CLI can ask for), ask first and take `--yes`, `--dry-run` and `--json`.
    - @dexto/core@1.25.1
    - @dexto/llm@1.25.1
    - @dexto/agent-config@1.25.1
    - @dexto/tools-builtins@1.25.1

## 1.25.0

### Minor Changes

- 0e29c12: `dexto gpus provision|start|stop|delete` and `dexto gpus process start|stop` provision, start, stop and delete your Dexto-managed GPU sandboxes and start or stop processes in them, with `--json`, `--dry-run` and `--yes`. They need the `gpu:write` permission, which the CLI can now ask for at sign-in.

### Patch Changes

- Updated dependencies [e300bdf]
- Updated dependencies [72c2292]
    - @dexto/core@1.25.0
    - @dexto/agent-config@1.25.0
    - @dexto/tools-builtins@1.25.0
    - @dexto/llm@1.25.0

## 1.24.0

### Minor Changes

- 272efb7: Add `dexto workspace gigs` commands to search and read Dexto Gigs: search, get, posted, proposals, bids, match and thread. They need `gigs:read`, which `dexto login` now asks for.

### Patch Changes

- 9400b4e: `dexto login` now asks for every read permission the CLI's own commands need, including ones Dexto Cloud does not advertise, such as `artifacts:read`. After a fresh sign-in, `dexto artifacts list` and the other read-only commands work without `--scope`.
    - @dexto/core@1.24.0
    - @dexto/llm@1.24.0
    - @dexto/agent-config@1.24.0
    - @dexto/tools-builtins@1.24.0

## 1.23.0

### Minor Changes

- cf21e1a: Add `dexto feedback submit` to send Dexto a structured bug report as you, from a JSON file, stdin or `--data`, and print its receipt with `--json`. The CLI now names the `feedback:write` sign-in scope.

### Patch Changes

- faff83d: Deploy an Agent bundle, Site, or Function with `dexto cloud deploy ./folder`. A bundle can publish private Function tools and an optional Site bound to the Agent version. Inspect the deploy with `--dry-run` and use `--json` in CI.
- 85808af: `dexto gpus profiles|list|get|process|logs` inspect your Dexto-managed GPU profiles, sandboxes, processes and one bounded page of a process's stdout or stderr, with `--json`. They need the `gpu:read` permission, which the CLI can now ask for at sign-in.
    - @dexto/core@1.23.0
    - @dexto/llm@1.23.0
    - @dexto/agent-config@1.23.0
    - @dexto/tools-builtins@1.23.0

## 1.22.8

### Patch Changes

- Updated dependencies [46883c5]
    - @dexto/core@1.22.8
    - @dexto/agent-config@1.22.8
    - @dexto/tools-builtins@1.22.8
    - @dexto/llm@1.22.8

## 1.22.7

### Patch Changes

- Updated dependencies [dd1c029]
    - @dexto/core@1.22.7
    - @dexto/agent-config@1.22.7
    - @dexto/tools-builtins@1.22.7
    - @dexto/llm@1.22.7

## 1.22.6

### Patch Changes

- Updated dependencies [b2423a4]
- Updated dependencies [2f79955]
    - @dexto/core@1.22.6
    - @dexto/agent-config@1.22.6
    - @dexto/tools-builtins@1.22.6
    - @dexto/llm@1.22.6

## 1.22.5

### Patch Changes

- Updated dependencies [63bb38a]
- Updated dependencies [402e883]
    - @dexto/core@1.22.5
    - @dexto/agent-config@1.22.5
    - @dexto/tools-builtins@1.22.5
    - @dexto/llm@1.22.5

## 1.22.4

### Patch Changes

- Updated dependencies [6a32494]
    - @dexto/core@1.22.4
    - @dexto/agent-config@1.22.4
    - @dexto/tools-builtins@1.22.4
    - @dexto/llm@1.22.4

## 1.22.3

### Patch Changes

- 0bb051d: Add `dexto connections github-settings get` and `set` to show and change a GitHub connection's settings (push and open pull requests as Dexto, merged-PR reviews, dispatchable workflows) over `dexto_connection_get` and `dexto_github_settings_set`, with `--json` and `--dry-run` (DEXTO-4514). The CLI can now ask for the `connections:write` sign-in permission these changes need.
    - @dexto/core@1.22.3
    - @dexto/llm@1.22.3
    - @dexto/agent-config@1.22.3
    - @dexto/tools-builtins@1.22.3

## 1.22.2

### Patch Changes

- bc4bf99: Add a CLI command to import a selected remote MCP server using OAuth or a saved Vault reference, and allow sign-in to request the import scope.
    - @dexto/core@1.22.2
    - @dexto/llm@1.22.2
    - @dexto/agent-config@1.22.2
    - @dexto/tools-builtins@1.22.2

## 1.22.1

### Patch Changes

- d12c5fd: Add `dexto workspace functions list`, `get` and `invoke` to list the managed Functions you can reach, read one you own, and invoke one through Dexto's proxy (DEXTO-3487). `functions:invoke` joins `CLI_LOGIN_SCOPES`.
- Updated dependencies [e7383ce]
    - @dexto/core@1.22.1
    - @dexto/agent-config@1.22.1
    - @dexto/tools-builtins@1.22.1
    - @dexto/llm@1.22.1

## 1.22.0

### Minor Changes

- dfeb7d4: Operators sign in once to the admin MCP with `dexto admin login` (`--credits` adds credit grants) and manage per-person early access with `dexto admin access list|get|grant|revoke` and find people with `dexto admin users find`, each calling one admin MCP tool.
- dfeb7d4: Add a separately authorized operator CLI for bounded credit grants and grant history.

### Patch Changes

- @dexto/core@1.22.0
- @dexto/llm@1.22.0
- @dexto/agent-config@1.22.0
- @dexto/tools-builtins@1.22.0

## 1.21.6

### Patch Changes

- @dexto/core@1.21.6
- @dexto/llm@1.21.6
- @dexto/agent-config@1.21.6
- @dexto/tools-builtins@1.21.6

## 1.21.5

### Patch Changes

- e3bb41c: `dexto subscriptions add claude` and `sign-in` of a Claude account point a refusal at `dexto connect claude`; only a refused account id or name points at `dexto subscriptions list`, and a declined `remove` suggests nothing. `remove` checks the account exists before asking and names it in the question. A device sign-in code with under a minute left says "less than a minute".
- Updated dependencies [d086378]
    - @dexto/core@1.21.5
    - @dexto/agent-config@1.21.5
    - @dexto/tools-builtins@1.21.5
    - @dexto/llm@1.21.5

## 1.21.4

### Patch Changes

- 9c46e0f: `dexto projects update` takes `--repository` (start the Project's new chats from that GitHub repository's Environment) and `--handle`; `dexto projects create` takes `--repository` and says the handle the Project got. A repository is a billed call: it needs `computers:write` and `--yes`. `dexto login --device` now says when its code expires, and an expired code fails with `dexto login --device` as its fix in plain and JSON output too.
    - @dexto/core@1.21.4
    - @dexto/llm@1.21.4
    - @dexto/agent-config@1.21.4
    - @dexto/tools-builtins@1.21.4

## 1.21.3

### Patch Changes

- 30dcdf5: Add `dexto workspace gigs publish` to publish a Dexto Gig as yourself, with its title, description, timeline, tags, optional budget and optional contract; it asks first, takes `--yes`, `--dry-run` and `--json`, and needs `gigs:write`.
    - @dexto/core@1.21.3
    - @dexto/llm@1.21.3
    - @dexto/agent-config@1.21.3
    - @dexto/tools-builtins@1.21.3

## 1.21.2

### Patch Changes

- Updated dependencies [3b32b70]
    - @dexto/core@1.21.2
    - @dexto/agent-config@1.21.2
    - @dexto/tools-builtins@1.21.2
    - @dexto/llm@1.21.2

## 1.21.1

### Patch Changes

- Updated dependencies [9c42c9c]
    - @dexto/core@1.21.1
    - @dexto/agent-config@1.21.1
    - @dexto/tools-builtins@1.21.1
    - @dexto/llm@1.21.1

## 1.21.0

### Minor Changes

- e729ddd: Add `dexto applications create`, `deploy`, `rollback`, `release delete`, `suspend`, `resume`, `retire`, `purge` and `install` to manage a Dockerfile Application from the CLI. Each one asks first (or takes `--yes`), offers `--dry-run`, and needs the new `applications:write` sign-in scope; `purge` also takes `--confirm-application-id`.

### Patch Changes

- Updated dependencies [92d3f66]
- Updated dependencies [e9283f4]
    - @dexto/core@1.21.0
    - @dexto/agent-config@1.21.0
    - @dexto/tools-builtins@1.21.0
    - @dexto/llm@1.21.0

## 1.20.0

### Minor Changes

- c34d726: A saved `dexto login` sign-in now comes before `DEXTO_API_KEY`. Every command, Dexto models and the Dexto MCP pick a credential in one order: `--api-key`, then the profile's sign-in, then `DEXTO_API_KEY`, then a saved API key. A key left in the environment (for example in dexto 1.x's `~/.dexto/.env`) no longer overrides the sign-in.
    - A sign-in that can no longer refresh (revoked or expired) now fails the command instead of falling back to `DEXTO_API_KEY`, and the error names the profile: "Your Dexto sign-in (profile <name>) has expired. Run dexto login, or pass --api-key." Dexto models and the Dexto MCP take no `--api-key`, so there it says only "Run dexto login." To go back to the key for good, run `dexto logout`.
    - With only `DEXTO_API_KEY` set, Dexto models go through the same gateway path as a sign-in, to `DEXTO_PUBLIC_API_URL` (default `https://api.dexto.ai/v1`). `DEXTO_API_URL` and the agent config's `llm.baseURL` and `llm.apiKey` are ignored for `dexto-nova`.
    - `dexto whoami` names the source. In `--json`, `source` is `flag`, `sign_in`, `environment` or `saved_key`; a saved API key was `login` before, and the signed-in result now has `source` too. In text, a saved key reads `(saved key, profile <name>)`, and a sign-in starts with a `source  sign-in` row.
    - `CredentialSource` in `@dexto/agent-management` drops `login` for `sign_in` and `saved_key`; `chooseCredential` is new.

### Patch Changes

- @dexto/core@1.20.0
- @dexto/llm@1.20.0
- @dexto/agent-config@1.20.0
- @dexto/tools-builtins@1.20.0

## 1.19.10

### Patch Changes

- Updated dependencies [db49ce8]
    - @dexto/core@1.19.10
    - @dexto/agent-config@1.19.10
    - @dexto/tools-builtins@1.19.10
    - @dexto/llm@1.19.10

## 1.19.9

### Patch Changes

- Updated dependencies [d688240]
    - @dexto/core@1.19.9
    - @dexto/agent-config@1.19.9
    - @dexto/tools-builtins@1.19.9
    - @dexto/llm@1.19.9

## 1.19.8

### Patch Changes

- Updated dependencies [98eb8fb]
    - @dexto/core@1.19.8
    - @dexto/agent-config@1.19.8
    - @dexto/tools-builtins@1.19.8
    - @dexto/llm@1.19.8

## 1.19.7

### Patch Changes

- Updated dependencies [ee6dfd5]
    - @dexto/core@1.19.7
    - @dexto/agent-config@1.19.7
    - @dexto/tools-builtins@1.19.7
    - @dexto/llm@1.19.7

## 1.19.6

### Patch Changes

- 234787b: `dexto acp` offers the Dexto account's models and reasoning effort, explains a model that needs a key or sign-in, and starts on the saved model even with `--agent`. A saved model on another provider no longer keeps the agent's endpoint or key. Installed agents that still enable `invoke_skill` load with `skill_load`. A model switch to another provider no longer keeps the previous provider's `baseURL`.
- Updated dependencies [234787b]
- Updated dependencies [197b5f5]
    - @dexto/core@1.19.6
    - @dexto/agent-config@1.19.6
    - @dexto/tools-builtins@1.19.6
    - @dexto/llm@1.19.6

## 1.19.5

### Patch Changes

- 80e53da: `dexto connections list` and `dexto connections status` now ask a sign-in without `connections:read` to sign in again, instead of listing only the model sign-ins and hiding the person's connectors (DEXTO-2923). `connections:read` joins `CLI_LOGIN_SCOPES`.
- f4475d7: `contacts:read`, `contacts:write` join `CLI_LOGIN_SCOPES`, so `dexto workspace contacts` can ask a sign-in that lacks them to sign in again.
- 7cc877f: `apps:write`, `marketplace:read`, `marketplace:write`, `skills:read`, `skills:write` join `CLI_LOGIN_SCOPES`, so `dexto marketplace` can ask a sign-in that lacks them to sign in again.
- 0572e3d: `network:read`, `network:write` join `CLI_LOGIN_SCOPES`, so `dexto workspace network` can ask a sign-in that lacks them to sign in again.
- 0689ed2: `autobots:read` and `autobots:write` join `CLI_LOGIN_SCOPES`, so `dexto autobots` can ask a sign-in that lacks them to sign in again.
- ed1c456: `applications:read` joins `CLI_LOGIN_SCOPES`, so `dexto applications` can ask a sign-in that lacks it to sign in again.
- 1c0e47d: `messages:read`, `messages:write`, `notifications:read` and `notifications:write` join `CLI_LOGIN_SCOPES`, so `dexto channels` and `dexto notifications` can ask a sign-in that lacks them to sign in again.
- fb815eb: `dexto projects recipes` lists the Loop recipes a Project can install, and `dexto projects install-recipe <project> <recipe>` installs one, or resumes it when paused, after asking (or with `--yes`). It schedules future runs only; `--timezone` defaults to this computer's (DEXTO-3483). `automations:read` and `automations:write` join `CLI_LOGIN_SCOPES`.
- Updated dependencies [eec24ce]
    - @dexto/core@1.19.5
    - @dexto/agent-config@1.19.5
    - @dexto/tools-builtins@1.19.5
    - @dexto/llm@1.19.5

## 1.19.4

### Patch Changes

- Updated dependencies [ccca53c]
    - @dexto/core@1.19.4
    - @dexto/agent-config@1.19.4
    - @dexto/tools-builtins@1.19.4
    - @dexto/llm@1.19.4

## 1.19.3

### Patch Changes

- 0cd288b: Export `dextoSignIn.CLI_LOGIN_SCOPES`, every scope the CLI asks a sign-in for by name, so Dexto Cloud can test that its sign-in accepts each one. The CLI's own scope checks now only accept scopes from that list.
- Updated dependencies [023c262]
    - @dexto/core@1.19.3
    - @dexto/agent-config@1.19.3
    - @dexto/tools-builtins@1.19.3
    - @dexto/llm@1.19.3

## 1.19.2

### Patch Changes

- 5293e60: Refresh a saved Dexto sign-in one at a time: concurrent requests in a process share one refresh, and other processes wait on a lock file beside the login and use the tokens it saved, so two refreshes of one rotating token no longer race (DEXTO-3437). Each refresh is bounded at 10 s whatever its caller, the lock names its holder and only the holder releases it, and a crashed process's lock is taken over atomically.
    - @dexto/core@1.19.2
    - @dexto/llm@1.19.2
    - @dexto/agent-config@1.19.2
    - @dexto/tools-builtins@1.19.2

## 1.19.1

### Patch Changes

- Updated dependencies [5d74a71]
- Updated dependencies [6042c83]
- Updated dependencies [e0db54d]
    - @dexto/core@1.19.1
    - @dexto/agent-config@1.19.1
    - @dexto/tools-builtins@1.19.1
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

- Updated dependencies [46915b1]
- Updated dependencies [d57b42d]
- Updated dependencies [e229d40]
- Updated dependencies [110d8e5]
    - @dexto/core@1.19.0
    - @dexto/agent-config@1.19.0
    - @dexto/tools-builtins@1.19.0
    - @dexto/llm@1.19.0

## 1.18.1

### Patch Changes

- Updated dependencies [c366586]
    - @dexto/core@1.18.1
    - @dexto/agent-config@1.18.1
    - @dexto/tools-builtins@1.18.1
    - @dexto/llm@1.18.1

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

- 9a75f3a: `dexto` 2.0 drops the 1.x local-agent commands: `setup`, `connect`, `agents`, `which`, `init`, `create-app`, `init-app`, `image`, `create-image`, `plugin`, `mcp`, `search`, `--mode web|server|mcp` (with the embedded Web UI and the Docker server image), `--skip-setup`, `--no-auto-install`, `--image`, `--dev` and `--port`. The interactive chat, `dexto run`, `chat`, `upgrade`, `uninstall` and the cloud commands stay. The first start needs a provider key in the environment or `dexto login` (signed in, it starts on Dexto models) instead of opening setup. Hints in other packages no longer name the removed commands. packages/cli/CLI.md maps each removed command to its replacement.
- 9a75f3a: `dexto run` reports a failure once: in `--json` and `--stream-json`, stdout carries only JSON and stderr only the JSON error, and in text mode the error prints once with the command that fixes it. A run with no provider key and no Dexto sign-in exits 3 (needs sign-in) and points to `dexto login`; `--model` without that provider's key also exits 3. Logs go to stderr, so the first use of a bundled agent no longer prints install lines before the JSON. An unknown command exits 2 and points to `dexto --help` instead of trying to start the chat. Text mode no longer echoes the reply on stderr.
- 9a75f3a: `dexto login` ends on the Dexto app's sign-in page, in light or dark, instead of a bare localhost page. When you deny access or the authorization server returns an error, the page now says so; the old page said "Signed in" even then. A failure after the redirect, such as the token exchange, still shows only in the terminal.
- 9a75f3a: `dexto login --device` keeps polling through a dropped connection or a server error, including an HTML gateway error page, instead of failing while the code is still valid.
- 9a75f3a: With `DEXTO_PALETTE=signal`, the first run, `dexto login` (browser and `--device`), `whoami`, errors, `--help` and the update notice use the Signal look. Without it, output is unchanged. `@dexto/agent-management` sign-in now hands the CLI a prompt to show (`SignInPrompt`) and says why a sign-in ended (`SignInEnded`).
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
    - @dexto/core@1.18.0
    - @dexto/agent-config@1.18.0
    - @dexto/tools-builtins@1.18.0
    - @dexto/llm@1.18.0

## 1.17.0

### Patch Changes

- da25d8c: Reject agent ids that resolve to the agents directory itself when installing or uninstalling agents.
- 960e656: Accept only well-formed blob ids (16 hex characters, with or without the `blob:` prefix) in the local and in-memory blob stores. A2A JSON-RPC no longer returns internal error messages to callers: unexpected failures answer with a generic "Internal error", while missing or unknown parameters keep their message and now use the JSON-RPC invalid-params code. `dexto plugin marketplace add` now rejects a `--name` (or a name derived from the source) that is not a safe single path segment.
- 503c31d: Copy plugin and agent folders without following links that are swapped in while the copy runs. Every directory and file is now opened and checked before it is read, and the copy stops with an error if anything it was reading is replaced by a link to somewhere else.
- cc28d92: Trim surrounding whitespace from values saved to a `.env` file, refuse values with an inner line break as a user error (a 400 from the server), reject invalid names, and keep that file readable by its owner only.
- e361868: Run `git clone` for plugin marketplaces without a shell, so a marketplace source is passed to git as plain text.
- 4df6177: Check the real path of every marketplace plugin directory (manifest entries, `plugins/`, `external_plugins/` and root-level directories), fail closed when a path cannot be resolved, and install from the checked real path. `copyDirectory` now refuses a source directory that is itself a symbolic link, and a marketplace install discards its copy and fails if the plugin directory was replaced while it was being copied.
- f38dc1f: Ignore marketplace plugin entries whose `source` points outside the marketplace directory, by path or through a symlink.
- 65d848a: Require plugin names to be a single safe path segment so installing a plugin cannot write outside the plugins directory.
- 005da68: Keep skills and plugin copies from following links out of their directory. A `SKILL.md` that links outside its skill directory is no longer listed or loaded. `skill_create` and `skill_update` refuse to write through a linked `SKILL.md` or a skill directory that resolves outside the skills root. Directory copies, including plugin installs, skip links that point outside the source.
- Updated dependencies [2827371]
- Updated dependencies [cd30ac1]
- Updated dependencies [fcb27f2]
- Updated dependencies [8719e1e]
- Updated dependencies [c0848d6]
- Updated dependencies [4619707]
- Updated dependencies [395eed2]
- Updated dependencies [09be87c]
- Updated dependencies [3034ae7]
- Updated dependencies [1acdc07]
- Updated dependencies [fcb27f2]
- Updated dependencies [15a8e9f]
- Updated dependencies [4b9dbc3]
- Updated dependencies [6cbdd47]
- Updated dependencies [2132ed2]
    - @dexto/core@1.17.0
    - @dexto/tools-builtins@1.17.0
    - @dexto/agent-config@1.17.0
    - @dexto/orchestration@1.17.0
    - @dexto/llm@1.17.0

## 1.16.6

### Patch Changes

- Updated dependencies [489e1a7]
- Updated dependencies [70960ab]
- Updated dependencies [c0a33d0]
    - @dexto/core@1.16.6
    - @dexto/agent-config@1.16.6
    - @dexto/orchestration@1.16.6
    - @dexto/tools-builtins@1.16.6
    - @dexto/llm@1.16.6

## 1.16.5

### Patch Changes

- Updated dependencies [3058397]
    - @dexto/core@1.16.5
    - @dexto/agent-config@1.16.5
    - @dexto/orchestration@1.16.5
    - @dexto/tools-builtins@1.16.5
    - @dexto/llm@1.16.5

## 1.16.4

### Patch Changes

- Updated dependencies [e18778a]
    - @dexto/core@1.16.4
    - @dexto/agent-config@1.16.4
    - @dexto/orchestration@1.16.4
    - @dexto/tools-builtins@1.16.4
    - @dexto/llm@1.16.4

## 1.16.3

### Patch Changes

- Updated dependencies [bfe6300]
    - @dexto/core@1.16.3
    - @dexto/agent-config@1.16.3
    - @dexto/orchestration@1.16.3
    - @dexto/tools-builtins@1.16.3
    - @dexto/llm@1.16.3

## 1.16.2

### Patch Changes

- Updated dependencies [f80f6e7]
    - @dexto/core@1.16.2
    - @dexto/agent-config@1.16.2
    - @dexto/orchestration@1.16.2
    - @dexto/tools-builtins@1.16.2
    - @dexto/llm@1.16.2

## 1.16.1

### Patch Changes

- 1064696: Keep rewritten agent configs private while ensuring the owner can read and write them.
- 77dc15c: Keep agent configuration rewrites private and create temporary files exclusively.
- 360a05f: Reject prototype-sensitive keys in agent configuration.
- 5471dd3: Avoid sending agent names and error messages in CLI analytics. Show the path of a forbidden configuration key when loading an agent config; keys named `constructor` or `prototype` are rejected even in custom config maps.
- ff72927: Reject unsafe keys when processing agent configuration.
  The keys `__proto__`, `constructor`, and `prototype` are now refused anywhere in a config.
- Updated dependencies [749f275]
- Updated dependencies [7544d08]
- Updated dependencies [ff72927]
    - @dexto/core@1.16.1
    - @dexto/tools-builtins@1.16.1
    - @dexto/agent-config@1.16.1
    - @dexto/orchestration@1.16.1
    - @dexto/llm@1.16.1

## 1.16.0

### Patch Changes

- Updated dependencies [4c3b408]
- Updated dependencies [5f6c02f]
    - @dexto/core@1.16.0
    - @dexto/agent-config@1.16.0
    - @dexto/orchestration@1.16.0
    - @dexto/tools-builtins@1.16.0
    - @dexto/llm@1.16.0

## 1.15.0

### Patch Changes

- Updated dependencies [e44ecb3]
    - @dexto/core@1.15.0
    - @dexto/agent-config@1.15.0
    - @dexto/orchestration@1.15.0
    - @dexto/tools-builtins@1.15.0
    - @dexto/llm@1.15.0

## 1.14.6

### Patch Changes

- Updated dependencies [2e03ad2]
    - @dexto/core@1.14.6
    - @dexto/agent-config@1.14.6
    - @dexto/orchestration@1.14.6
    - @dexto/tools-builtins@1.14.6
    - @dexto/llm@1.14.6

## 1.14.5

### Patch Changes

- Updated dependencies [77101ce]
- Updated dependencies [e17975f]
- Updated dependencies [3f3c456]
- Updated dependencies [7cdf653]
- Updated dependencies [ce63e57]
    - @dexto/core@1.14.5
    - @dexto/agent-config@1.14.5
    - @dexto/orchestration@1.14.5
    - @dexto/tools-builtins@1.14.5
    - @dexto/llm@1.14.5

## 1.14.4

### Patch Changes

- Updated dependencies [3667848]
    - @dexto/core@1.14.4
    - @dexto/agent-config@1.14.4
    - @dexto/orchestration@1.14.4
    - @dexto/tools-builtins@1.14.4
    - @dexto/llm@1.14.4

## 1.14.3

### Patch Changes

- Updated dependencies [f9cea71]
- Updated dependencies [dbb401d]
    - @dexto/core@1.14.3
    - @dexto/tools-builtins@1.14.3
    - @dexto/agent-config@1.14.3
    - @dexto/orchestration@1.14.3
    - @dexto/llm@1.14.3

## 1.14.2

### Patch Changes

- Updated dependencies [2424298]
    - @dexto/core@1.14.2
    - @dexto/agent-config@1.14.2
    - @dexto/orchestration@1.14.2
    - @dexto/tools-builtins@1.14.2
    - @dexto/llm@1.14.2

## 1.14.1

### Patch Changes

- b60cc45: Restore loading of configured bundled local-agent instruction files through skill_load. Preserve standalone skill precedence and private file metadata while keeping configured files instruction-only.
- Updated dependencies [de81ae5]
    - @dexto/core@1.14.1
    - @dexto/agent-config@1.14.1
    - @dexto/orchestration@1.14.1
    - @dexto/tools-builtins@1.14.1
    - @dexto/llm@1.14.1

## 1.14.0

### Patch Changes

- Updated dependencies [eec55be]
- Updated dependencies [f23f4ee]
- Updated dependencies [4cb931b]
- Updated dependencies [331e59d]
- Updated dependencies [5fd0113]
- Updated dependencies [a7c393b]
- Updated dependencies [f5ee16a]
- Updated dependencies [feaa7aa]
    - @dexto/core@1.14.0
    - @dexto/agent-config@1.14.0
    - @dexto/orchestration@1.14.0
    - @dexto/tools-builtins@1.14.0
    - @dexto/llm@1.14.0

## 1.13.5

### Patch Changes

- Updated dependencies [d956e72]
- Updated dependencies [6c70654]
    - @dexto/core@1.13.5
    - @dexto/agent-config@1.13.5
    - @dexto/orchestration@1.13.5
    - @dexto/tools-builtins@1.13.5
    - @dexto/llm@1.13.5

## 1.13.4

### Patch Changes

- Updated dependencies [d7277f2]
    - @dexto/core@1.13.4
    - @dexto/agent-config@1.13.4
    - @dexto/orchestration@1.13.4
    - @dexto/tools-builtins@1.13.4
    - @dexto/llm@1.13.4

## 1.13.3

### Patch Changes

- Updated dependencies [f1086b2]
    - @dexto/core@1.13.3
    - @dexto/agent-config@1.13.3
    - @dexto/orchestration@1.13.3
    - @dexto/tools-builtins@1.13.3
    - @dexto/llm@1.13.3

## 1.13.2

### Patch Changes

- Updated dependencies [8018f83]
    - @dexto/core@1.13.2
    - @dexto/agent-config@1.13.2
    - @dexto/orchestration@1.13.2
    - @dexto/tools-builtins@1.13.2
    - @dexto/llm@1.13.2

## 1.13.1

### Patch Changes

- Updated dependencies [7027137]
- Updated dependencies [10b2d79]
- Updated dependencies [51d1104]
    - @dexto/core@1.13.1
    - @dexto/agent-config@1.13.1
    - @dexto/orchestration@1.13.1
    - @dexto/tools-builtins@1.13.1
    - @dexto/llm@1.13.1

## 1.13.0

### Patch Changes

- Updated dependencies [0ce074d]
    - @dexto/core@1.13.0
    - @dexto/agent-config@1.13.0
    - @dexto/orchestration@1.13.0
    - @dexto/tools-builtins@1.13.0
    - @dexto/llm@1.13.0

## 1.12.1

### Patch Changes

- Updated dependencies [3226ccd]
    - @dexto/llm@1.12.1
    - @dexto/core@1.12.1
    - @dexto/agent-config@1.12.1
    - @dexto/orchestration@1.12.1
    - @dexto/tools-builtins@1.12.1

## 1.12.0

### Patch Changes

- @dexto/core@1.12.0
- @dexto/llm@1.12.0
- @dexto/agent-config@1.12.0
- @dexto/tools-builtins@1.12.0
- @dexto/orchestration@1.12.0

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
    - @dexto/agent-config@1.11.0
    - @dexto/tools-builtins@1.11.0
    - @dexto/orchestration@1.11.0
    - @dexto/llm@1.11.0

## 1.10.4

### Patch Changes

- Updated dependencies [8d0d2d9]
    - @dexto/core@1.10.4
    - @dexto/agent-config@1.10.4
    - @dexto/orchestration@1.10.4
    - @dexto/tools-builtins@1.10.4
    - @dexto/llm@1.10.4

## 1.10.3

### Patch Changes

- cd4e593: Route user-facing CLI and package documentation links through `cli.dexto.ai`.
- Updated dependencies [cd4e593]
- Updated dependencies [dd77b34]
    - @dexto/core@1.10.3
    - @dexto/llm@1.10.3
    - @dexto/agent-config@1.10.3
    - @dexto/orchestration@1.10.3
    - @dexto/tools-builtins@1.10.3

## 1.10.2

### Patch Changes

- Updated dependencies [69da86f]
    - @dexto/llm@1.10.2
    - @dexto/core@1.10.2
    - @dexto/agent-config@1.10.2
    - @dexto/orchestration@1.10.2
    - @dexto/tools-builtins@1.10.2

## 1.10.1

### Patch Changes

- e8fa852: Add typed tool activity presentation metadata so hosts can render stable lifecycle labels and
  count-aware summaries while preserving serialized presentation details across tool execution.
- Updated dependencies [91dd3f1]
- Updated dependencies [e8fa852]
    - @dexto/core@1.10.1
    - @dexto/orchestration@1.10.1
    - @dexto/tools-builtins@1.10.1
    - @dexto/agent-config@1.10.1
    - @dexto/llm@1.10.1

## 1.10.0

### Patch Changes

- f700ba1: Add a per-request auto-approval policy so hosts can require an explicit approval even when the
  agent otherwise runs in auto-approve mode, including approvals delegated from sub-agents.
- Updated dependencies [f700ba1]
    - @dexto/core@1.10.0
    - @dexto/agent-config@1.10.0
    - @dexto/orchestration@1.10.0
    - @dexto/tools-builtins@1.10.0
    - @dexto/llm@1.10.0

## 1.9.8

### Patch Changes

- Updated dependencies [bceff08]
    - @dexto/core@1.9.8
    - @dexto/agent-config@1.9.8
    - @dexto/orchestration@1.9.8
    - @dexto/tools-builtins@1.9.8
    - @dexto/llm@1.9.8

## 1.9.7

### Patch Changes

- Updated dependencies [378fd48]
    - @dexto/core@1.9.7
    - @dexto/agent-config@1.9.7
    - @dexto/orchestration@1.9.7
    - @dexto/tools-builtins@1.9.7
    - @dexto/llm@1.9.7

## 1.9.6

### Patch Changes

- Updated dependencies [c21d575]
    - @dexto/llm@1.9.6
    - @dexto/core@1.9.6
    - @dexto/agent-config@1.9.6
    - @dexto/orchestration@1.9.6
    - @dexto/tools-builtins@1.9.6

## 1.9.5

### Patch Changes

- Updated dependencies [c65884d]
- Updated dependencies [cc1ef74]
    - @dexto/llm@1.9.5
    - @dexto/core@1.9.5
    - @dexto/agent-config@1.9.5
    - @dexto/orchestration@1.9.5
    - @dexto/tools-builtins@1.9.5

## 1.9.4

### Patch Changes

- Updated dependencies [4c76e49]
    - @dexto/core@1.9.4
    - @dexto/agent-config@1.9.4
    - @dexto/orchestration@1.9.4
    - @dexto/tools-builtins@1.9.4
    - @dexto/llm@1.9.4

## 1.9.3

### Patch Changes

- Updated dependencies [469c76f]
    - @dexto/core@1.9.3
    - @dexto/agent-config@1.9.3
    - @dexto/orchestration@1.9.3
    - @dexto/tools-builtins@1.9.3
    - @dexto/llm@1.9.3

## 1.9.2

### Patch Changes

- Updated dependencies [12e9d09]
    - @dexto/core@1.9.2
    - @dexto/agent-config@1.9.2
    - @dexto/orchestration@1.9.2
    - @dexto/tools-builtins@1.9.2
    - @dexto/llm@1.9.2

## 1.9.1

### Patch Changes

- Updated dependencies [95cac59]
- Updated dependencies [023f297]
    - @dexto/core@1.9.1
    - @dexto/llm@1.9.1
    - @dexto/agent-config@1.9.1
    - @dexto/orchestration@1.9.1
    - @dexto/tools-builtins@1.9.1

## 1.9.0

### Patch Changes

- Updated dependencies [5500bad]
- Updated dependencies [d0a8aa5]
    - @dexto/core@1.9.0
    - @dexto/llm@1.9.0
    - @dexto/agent-config@1.9.0
    - @dexto/orchestration@1.9.0
    - @dexto/tools-builtins@1.9.0

## 1.8.12

### Patch Changes

- Updated dependencies [da13bd1]
    - @dexto/core@1.8.12
    - @dexto/agent-config@1.8.12
    - @dexto/orchestration@1.8.12
    - @dexto/tools-builtins@1.8.12
    - @dexto/llm@1.8.12

## 1.8.11

### Patch Changes

- Updated dependencies [1704a08]
    - @dexto/core@1.8.11
    - @dexto/agent-config@1.8.11
    - @dexto/orchestration@1.8.11
    - @dexto/tools-builtins@1.8.11
    - @dexto/llm@1.8.11

## 1.8.10

### Patch Changes

- Updated dependencies [e316b08]
    - @dexto/core@1.8.10
    - @dexto/agent-config@1.8.10
    - @dexto/orchestration@1.8.10
    - @dexto/tools-builtins@1.8.10
    - @dexto/llm@1.8.10

## 1.8.9

### Patch Changes

- Updated dependencies [c3bd5fd]
    - @dexto/llm@1.8.9
    - @dexto/core@1.8.9
    - @dexto/agent-config@1.8.9
    - @dexto/orchestration@1.8.9
    - @dexto/tools-builtins@1.8.9

## 1.8.8

### Patch Changes

- Updated dependencies [649b0a2]
    - @dexto/core@1.8.8
    - @dexto/llm@1.8.8
    - @dexto/agent-config@1.8.8
    - @dexto/orchestration@1.8.8
    - @dexto/tools-builtins@1.8.8

## 1.8.7

### Patch Changes

- Updated dependencies [5e2aaea]
    - @dexto/llm@1.8.7
    - @dexto/core@1.8.7
    - @dexto/agent-config@1.8.7
    - @dexto/orchestration@1.8.7
    - @dexto/tools-builtins@1.8.7

## 1.8.6

### Patch Changes

- @dexto/core@1.8.6
- @dexto/llm@1.8.6
- @dexto/agent-config@1.8.6
- @dexto/tools-builtins@1.8.6
- @dexto/orchestration@1.8.6

## 1.8.5

### Patch Changes

- Updated dependencies [a4a9d36]
- Updated dependencies [ee05731]
    - @dexto/llm@1.8.5
    - @dexto/core@1.8.5
    - @dexto/agent-config@1.8.5
    - @dexto/orchestration@1.8.5
    - @dexto/tools-builtins@1.8.5

## 1.8.4

### Patch Changes

- Updated dependencies [d29369b]
    - @dexto/core@1.8.4
    - @dexto/agent-config@1.8.4
    - @dexto/orchestration@1.8.4
    - @dexto/tools-builtins@1.8.4
    - @dexto/llm@1.8.4

## 1.8.3

### Patch Changes

- Updated dependencies [03e8fa9]
    - @dexto/core@1.8.3
    - @dexto/agent-config@1.8.3
    - @dexto/orchestration@1.8.3
    - @dexto/tools-builtins@1.8.3
    - @dexto/llm@1.8.3

## 1.8.2

### Patch Changes

- a93c02b: Add provider auth profiles and ChatGPT Login connect support
- Updated dependencies [a93c02b]
    - @dexto/core@1.8.2
    - @dexto/agent-config@1.8.2
    - @dexto/orchestration@1.8.2
    - @dexto/tools-builtins@1.8.2
    - @dexto/llm@1.8.2

## 1.8.1

### Patch Changes

- a50dd28: Extract shared LLM catalog and reasoning metadata into @dexto/llm, wire core, CLI, TUI, server, and agent-management to consume it, and use OpenAI-compatible Dexto Nova transport semantics.
- Updated dependencies [a50dd28]
    - @dexto/llm@1.8.1
    - @dexto/core@1.8.1
    - @dexto/agent-config@1.8.1
    - @dexto/orchestration@1.8.1
    - @dexto/tools-builtins@1.8.1

## 1.8.0

### Minor Changes

- 241875a: Rebuild runtime storage, skills, workspace-backed tools, and turn execution architecture.

### Patch Changes

- Updated dependencies [241875a]
    - @dexto/agent-config@1.8.0
    - @dexto/core@1.8.0
    - @dexto/orchestration@1.8.0
    - @dexto/tools-builtins@1.8.0

## 1.7.2

### Patch Changes

- Updated dependencies [867b718]
    - @dexto/core@1.7.2
    - @dexto/agent-config@1.7.2
    - @dexto/orchestration@1.7.2
    - @dexto/tools-builtins@1.7.2

## 1.7.1

### Patch Changes

- Updated dependencies [d1da676]
- Updated dependencies [3083fc9]
- Updated dependencies [9ad8077]
    - @dexto/core@1.7.1
    - @dexto/agent-config@1.7.1
    - @dexto/orchestration@1.7.1
    - @dexto/tools-builtins@1.7.1

## 1.7.0

### Patch Changes

- Updated dependencies [e447084]
    - @dexto/core@1.7.0
    - @dexto/agent-config@1.7.0
    - @dexto/orchestration@1.7.0
    - @dexto/tools-builtins@1.7.0

## 1.6.27

### Patch Changes

- 6124420: Expose host-owned runtime IDs cleanly through core runtime flows.

    Hosts can now provide runtime-owned IDs through core agent runtime configuration,
    and those IDs are propagated consistently through runtime events, hooks, sessions,
    and telemetry baggage and span attributes.

- Updated dependencies [6124420]
- Updated dependencies [b2fa84d]
    - @dexto/core@1.6.27
    - @dexto/agent-config@1.6.27
    - @dexto/orchestration@1.6.27
    - @dexto/tools-builtins@1.6.27

## 1.6.26

### Patch Changes

- ef83053: Add optional host-context plumbing to image and service resolution so hosted runtimes can
  adapt resolved services and runtime config without changing the local agent YAML shape.
- Updated dependencies [f996287]
- Updated dependencies [ef83053]
- Updated dependencies [e5b1437]
- Updated dependencies [0682d85]
- Updated dependencies [b5f04bc]
    - @dexto/core@1.6.26
    - @dexto/agent-config@1.6.26
    - @dexto/orchestration@1.6.26
    - @dexto/tools-builtins@1.6.26

## 1.6.25

### Patch Changes

- @dexto/core@1.6.25
- @dexto/agent-config@1.6.25
- @dexto/tools-builtins@1.6.25
- @dexto/orchestration@1.6.25

## 1.6.24

### Patch Changes

- Updated dependencies [f2358d9]
    - @dexto/core@1.6.24
    - @dexto/agent-config@1.6.24
    - @dexto/orchestration@1.6.24
    - @dexto/tools-builtins@1.6.24

## 1.6.23

### Patch Changes

- Updated dependencies [8f6330b]
- Updated dependencies [4671d88]
    - @dexto/core@1.6.23
    - @dexto/agent-config@1.6.23
    - @dexto/orchestration@1.6.23
    - @dexto/tools-builtins@1.6.23

## 1.6.22

### Patch Changes

- a87712a: Fix session streaming, cancellation, and Dexto auth fallback handling.
- 3bf5549: Add media-aware filesystem reads and resource-backed multimodal handling.

    This expands supported file type capabilities for audio, video, and document inputs, preserves resource references for history and UI rehydration, and updates prompt/session handling to project multimodal content more reliably across core, server, and WebUI flows.

- Updated dependencies [a87712a]
- Updated dependencies [3bf5549]
    - @dexto/core@1.6.22
    - @dexto/tools-builtins@1.6.22
    - @dexto/orchestration@1.6.22
    - @dexto/agent-config@1.6.22

## 1.6.21

### Patch Changes

- c51501e: Fix local server smoke regressions in prompt/resource serialization, A2A task cancel handling, and custom agent install/switch registry behavior.
- 80608eb: Simplify first-run setup and default Dexto to CLI.
    - @dexto/core@1.6.21
    - @dexto/agent-config@1.6.21
    - @dexto/tools-builtins@1.6.21
    - @dexto/orchestration@1.6.21

## 1.6.20

### Patch Changes

- 059b3d1: Patch release for the recent Hono contract cleanup and package export fix.
    - `@dexto/server`: publish the Hono inference contract/schema cleanup so downstream typed clients stop seeing opaque response shapes.
    - `@dexto/agent-management`: publish the `exports["."].types` fix so NodeNext consumers resolve declarations correctly.
    - @dexto/core@1.6.20
    - @dexto/agent-config@1.6.20
    - @dexto/tools-builtins@1.6.20
    - @dexto/orchestration@1.6.20

## 1.6.19

### Patch Changes

- Updated dependencies [aa54df6]
- Updated dependencies [015dd4f]
    - @dexto/core@1.6.19
    - @dexto/agent-config@1.6.19
    - @dexto/orchestration@1.6.19
    - @dexto/tools-builtins@1.6.19

## 1.6.18

### Patch Changes

- 29bd887: Update create-skill and formalized convention for new skill bundles in workspaces. Updated `dexto init` to initialize with create-skill default.
- 3d4fb3d: Pass explicit usage scope IDs through agent creation, LLM execution, and session load responses.
- Updated dependencies [29bd887]
- Updated dependencies [3d4fb3d]
- Updated dependencies [beb8efa]
    - @dexto/tools-builtins@1.6.18
    - @dexto/core@1.6.18
    - @dexto/agent-config@1.6.18
    - @dexto/orchestration@1.6.18

## 1.6.17

### Patch Changes

- Updated dependencies [302d1c3]
    - @dexto/core@1.6.17
    - @dexto/agent-config@1.6.17
    - @dexto/orchestration@1.6.17
    - @dexto/tools-builtins@1.6.17

## 1.6.16

### Patch Changes

- Updated dependencies [11acdc1]
    - @dexto/core@1.6.16
    - @dexto/agent-config@1.6.16
    - @dexto/orchestration@1.6.16
    - @dexto/tools-builtins@1.6.16

## 1.6.15

### Patch Changes

- 6a490b0: Added `dexto init` commands for scaffolding AGENTS.md, agents/ and skills/.
- Updated dependencies [6a490b0]
    - @dexto/core@1.6.15
    - @dexto/agent-config@1.6.15
    - @dexto/orchestration@1.6.15
    - @dexto/tools-builtins@1.6.15

## 1.6.14

### Patch Changes

- @dexto/core@1.6.14
- @dexto/agent-config@1.6.14
- @dexto/tools-builtins@1.6.14
- @dexto/orchestration@1.6.14

## 1.6.13

### Patch Changes

- 663ac8e: Added `dexto deploy` for creating cloud workspaces from any local folder.
- 8ae630a: Adds ChatGPT login via codex so users can reuse their subscriptions.
- Updated dependencies [8ae630a]
    - @dexto/core@1.6.13
    - @dexto/agent-config@1.6.13
    - @dexto/orchestration@1.6.13
    - @dexto/tools-builtins@1.6.13

## 1.6.12

### Patch Changes

- @dexto/core@1.6.12
- @dexto/agent-config@1.6.12
- @dexto/tools-builtins@1.6.12
- @dexto/orchestration@1.6.12

## 1.6.11

### Patch Changes

- @dexto/core@1.6.11
- @dexto/agent-config@1.6.11
- @dexto/tools-builtins@1.6.11
- @dexto/orchestration@1.6.11

## 1.6.10

### Patch Changes

- @dexto/core@1.6.10
- @dexto/agent-config@1.6.10
- @dexto/tools-builtins@1.6.10
- @dexto/orchestration@1.6.10

## 1.6.9

### Patch Changes

- dfbabfc: Improve the `/models` picker with curated **Featured**, cross-session **Recents**, and synced **Favorites** sections across TUI/WebUI.

    Also improves featured-model selection fairness across providers and prevents stale deleted local models from being selectable.

- Updated dependencies [dfbabfc]
- Updated dependencies [1025ea7]
    - @dexto/core@1.6.9
    - @dexto/agent-config@1.6.9
    - @dexto/orchestration@1.6.9
    - @dexto/tools-builtins@1.6.9

## 1.6.8

### Patch Changes

- @dexto/core@1.6.8
- @dexto/agent-config@1.6.8
- @dexto/tools-builtins@1.6.8
- @dexto/orchestration@1.6.8

## 1.6.7

### Patch Changes

- 785978b: Fix upload standalone bianries release tag finding logic
- Updated dependencies [785978b]
    - @dexto/agent-config@1.6.7
    - @dexto/core@1.6.7
    - @dexto/orchestration@1.6.7
    - @dexto/tools-builtins@1.6.7

## 1.6.6

### Patch Changes

- 7e2bcd2: fix windows escape sequence
- Updated dependencies [7e2bcd2]
    - @dexto/agent-config@1.6.6
    - @dexto/core@1.6.6
    - @dexto/orchestration@1.6.6
    - @dexto/tools-builtins@1.6.6

## 1.6.5

### Patch Changes

- 60aab0e: Fix windows build for binary distribution
- 19a4983: Update scripts to remove single quotes for windows compat
- Updated dependencies [60aab0e]
- Updated dependencies [19a4983]
    - @dexto/agent-config@1.6.5
    - @dexto/core@1.6.5
    - @dexto/orchestration@1.6.5
    - @dexto/tools-builtins@1.6.5

## 1.6.4

### Patch Changes

- 7cb9082: Bump to test binary distribution
- Updated dependencies [7cb9082]
    - @dexto/agent-config@1.6.4
    - @dexto/core@1.6.4
    - @dexto/orchestration@1.6.4
    - @dexto/tools-builtins@1.6.4

## 1.6.3

### Patch Changes

- @dexto/core@1.6.3
- @dexto/agent-config@1.6.3
- @dexto/tools-builtins@1.6.3
- @dexto/orchestration@1.6.3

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
- Updated dependencies [5e6383d]
- Updated dependencies [7b2c395]
    - @dexto/core@1.6.2
    - @dexto/tools-builtins@1.6.2
    - @dexto/agent-config@1.6.2
    - @dexto/orchestration@1.6.2

## 1.6.1

### Patch Changes

- 03d4564: consolidates scheduler runtime changes and workspace context propagation, and ensures sub‑agents inherit the parent workspace.
- 526d906: - Add a `/sounds` overlay to preview and select notification sounds (startup/approval/completion), including custom files from `~/.dexto/sounds/`.
    - Play an optional startup sound when the interactive CLI launches.
    - Add preferences to select per-event sound files via paths relative to `~/.dexto/sounds` (`sounds.*SoundFile`).
- 112dadf: - CLI/TUI: cleaner overlays (selectors, approvals, elicitation) with consistent sizing to reduce flicker on small terminals.
    - Tools: richer pre-approval previews (files/diffs, bash commands, plans) and clearer tool output formatting in message history.
    - Filesystem approvals: directory access checks now handle symlinks/realpaths consistently so approved directories actually work (e.g. `/tmp` on macOS).
    - ask_user: wizard-style elicitation flow with a deterministic schema contract (field `title`/`description` + `x-dexto.stepLabel`).
    - Reliability & build: deterministic `http_request` tests (no network) and faster builds by separating JS bundling from DTS generation.
- Updated dependencies [03d4564]
- Updated dependencies [112dadf]
    - @dexto/core@1.6.1
    - @dexto/tools-builtins@1.6.1
    - @dexto/orchestration@1.6.1
    - @dexto/agent-config@1.6.1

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
- Updated dependencies [d6b4368]
- Updated dependencies [facabe1]
- Updated dependencies [99cf1c6]
- Updated dependencies [c862605]
- Updated dependencies [8d37b8a]
- Updated dependencies [7ffa399]
    - @dexto/tools-builtins@1.6.0
    - @dexto/orchestration@1.6.0
    - @dexto/agent-config@1.6.0
    - @dexto/core@1.6.0

## 1.5.8

### Patch Changes

- 8687817: Add granular control for tools. /tools now allows you to view and update the following settings:
    - Enable/disable tools by scope (session/global)
    - Auto-approve tools for session (global scope updates can be added if required)
- 9417803: Updated setup flow for OpenRouter with option to set maxInput tokens. Enabled /model to allow setting default model. Added toggle for auto-reading AGENTS.MD or other instructions file via `agentFile` param in config.
- 5618ac1: Added DEXTO_BACKGROUND_TASKS_ENABLED with default false to toggle bg task and async capabilities
- 20a2b91: Rename gateway provider from dexto to dexto-nova and other relevant updates. Updated setup flow to include credit buying options along with `dexto billing --buy` flag option.
- c49bc44: Introduced multi-task orchestration with background task tools, signals, and CLI panels; improved background task summaries/logging and cancellation handling; tightened LLM override persistence/restore safeguards; and migrated LLM execution to the Responses API.
- Updated dependencies [8687817]
- Updated dependencies [fc77b59]
- Updated dependencies [9417803]
- Updated dependencies [5618ac1]
- Updated dependencies [ef90f6f]
- Updated dependencies [20a2b91]
- Updated dependencies [9990e4f]
- Updated dependencies [c49bc44]
    - @dexto/core@1.5.8
    - @dexto/orchestration@1.5.8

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
- eb71ec9: Updated LLM fallback handling in subagent spawn tool. Spawn tool now checks for any LLM-errors and falls back to parent's active runtime config - accounts for model switching during session runtime.
- 1960235: Add GLM and Minimax to Dexto gateway and onboarding. Split agent logging per session. Persist /model overrides per session. Other bug fixes for message filtering.
- Updated dependencies [7de0cbe]
- Updated dependencies [c4ae9e7]
- Updated dependencies [a2c7092]
- Updated dependencies [1e0ac05]
- Updated dependencies [ee3f1f8]
- Updated dependencies [1960235]
    - @dexto/core@1.5.7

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

- Updated dependencies [042f4f0]
    - @dexto/core@1.5.6

## 1.5.5

### Patch Changes

- Updated dependencies [63fa083]
- Updated dependencies [6df3ca9]
    - @dexto/core@1.5.5

## 1.5.4

### Patch Changes

- aa2c9a0: - new --dev flag for using dev mode with the CLI (for maintainers) (sets DEXTO_DEV_MODE=true and ensures local files are used)
    - improved bash tool descriptions
    - fixed explore agent task description getting truncated
    - fixed some alignment issues
    - fix search/find tools not asking approval for working outside directory
    - add sound feature (sounds when approval reqd, when loop done)
        - configurable in `preferences.yml` (on by default) and in `~/.dexto/sounds`, instructions in comment in `~/.dexto/preferences.yml`
    - add new `env` system prompt contributor that includes info about os, working directory, git status. useful for coding agent to get enough context to improve cmd construction without unnecessary directory shifts
    - support for loading `.claude/commands` and `.cursor/commands` global and local commands in addition to `.dexto/commands`
- Updated dependencies [0016cd3]
- Updated dependencies [499b890]
- Updated dependencies [aa2c9a0]
    - @dexto/core@1.5.4

## 1.5.3

### Patch Changes

- 4f00295: Added spawn-agent tools and explore agent.
- Updated dependencies [4f00295]
- Updated dependencies [69c944c]
    - @dexto/core@1.5.3

## 1.5.2

### Patch Changes

- 91acb03: Fix typo in agents.md detection
- Updated dependencies [8a85ea4]
- Updated dependencies [527f3f9]
    - @dexto/core@1.5.2

## 1.5.1

### Patch Changes

- a25d3ee: Add shell command execution (`!command` shortcut), token counting display, and auto-discovery of agent instruction files (agent.md, claude.md, gemini.md)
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
- Updated dependencies [bfcc7b1]
- Updated dependencies [4aabdb7]
    - @dexto/core@1.5.1

## 1.5.0

### Minor Changes

- e7722e5: Minor version bump for new release with bundler, custom tool pkgs, etc.

### Patch Changes

- ee12727: Added support for node-llama (llama.cpp) for local GGUF models. Added Ollama as first-class provider. Updated onboarding/setup flow.
- 4c05310: Improve local model/GGUF model support, bash permission fixes in TUI, and add local/ollama switching/deleting support in web UI
- 436a900: Add support for openrouter, bedrock, glama, vertex ai, fix model switching issues and new model experience for each
- Updated dependencies [ee12727]
- Updated dependencies [1e7e974]
- Updated dependencies [4c05310]
- Updated dependencies [5fa79fa]
- Updated dependencies [ef40e60]
- Updated dependencies [e714418]
- Updated dependencies [e7722e5]
- Updated dependencies [7d5ab19]
- Updated dependencies [436a900]
    - @dexto/core@1.5.0

## 1.4.0

### Minor Changes

- f73a519: Revamp CLI. Breaking change to DextoAgent.generate() and stream() apis and hono message APIs, so new minor version. Other fixes for logs, web UI related to message streaming/generating

### Patch Changes

- 7a64414: Updated agent-management to use AgentManager instead of AgentOrchestrator.
- 3cdce89: Revamp CLI for coding agent, add new events, improve mcp management, custom models, minor UI changes, prompt management
- d640e40: Remove LLM services, tokenizers, just stick with vercel, remove 'router' from schema and all types and docs
- c54760f: Revamp context management layer - add partial stream cancellation, message queueing, context compression with LLM, MCP UI support and gaming agent. New APIs and UI changes for these things
- Updated dependencies [bd5c097]
- Updated dependencies [3cdce89]
- Updated dependencies [d640e40]
- Updated dependencies [6f5627d]
- Updated dependencies [6e6a3e7]
- Updated dependencies [f73a519]
- Updated dependencies [c54760f]
- Updated dependencies [ab47df8]
- Updated dependencies [3b4b919]
    - @dexto/core@1.4.0

## 1.3.0

### Patch Changes

- Updated dependencies [e2f770b]
- Updated dependencies [f843b62]
- Updated dependencies [eb266af]
    - @dexto/core@1.3.0

## 1.2.6

### Patch Changes

- Updated dependencies [7feb030]
    - @dexto/core@1.2.6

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
- Updated dependencies [c1e814f]
- Updated dependencies [f9bca72]
- Updated dependencies [c0a10cd]
- Updated dependencies [81598b5]
- Updated dependencies [4c90ffe]
- Updated dependencies [1a20506]
- Updated dependencies [8f373cc]
- Updated dependencies [f28ad7e]
- Updated dependencies [4dd4998]
- Updated dependencies [5e27806]
- Updated dependencies [a35a256]
- Updated dependencies [0fa6ef5]
- Updated dependencies [e2fb5f8]
- Updated dependencies [a154ae0]
- Updated dependencies [ac649fd]
    - @dexto/core@1.2.5

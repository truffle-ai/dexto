# dexto

## 3.2.2

### Patch Changes

- cac83e0: Add `dexto apps services propose` to submit an app service request for review in a selected Dexto session.
- ed3264a: Show versioned operations in apps services and let Project tasks request a specific delegated operation while preserving existing requests.
- a1e445e: Recognize the optional exportRef field for versioned Project service requests in the CLI tool catalog.
- bc87939: For an expired top-up link, `dexto credits topup` now says that a payment made on it is still credited and to check the balance before starting another top-up, instead of telling you to rerun.
- 0600141: Find workspace teammates with `dexto messages find`, open a conversation with `dexto messages open`, and search joined channels with `dexto channels search`.
- Updated dependencies [601d936]
- Updated dependencies [82bb11d]
    - @dexto/core@1.25.5
    - @dexto/agent-config@1.25.5
    - @dexto/agent-management@1.25.5
    - @dexto/analytics@1.25.5
    - @dexto/client-sdk@1.25.5
    - @dexto/image-local@1.25.5
    - @dexto/image-logger-agent@1.25.5
    - @dexto/storage@1.25.5
    - @dexto/tui@1.25.5
    - @dexto/llm@1.25.5
    - @dexto/cloud-client@1.25.5
    - @dexto/registry@1.25.5

## 3.2.1

### Patch Changes

- 3c27e1e: Use `DEXTO_API_KEY` before a saved sign-in, as the CLI docs say, so a key set for a run acts and bills as its own account and organization instead of whatever sign-in is saved on the machine. `dexto whoami` notes a saved sign-in that the key overrides.

    A `DEXTO_API_KEY` in a project `.env` now beats the user's sign-in, which changes which organization gets billed.

- Updated dependencies [3c27e1e]
    - @dexto/core@1.25.4
    - @dexto/agent-management@1.25.4
    - @dexto/agent-config@1.25.4
    - @dexto/analytics@1.25.4
    - @dexto/client-sdk@1.25.4
    - @dexto/image-local@1.25.4
    - @dexto/image-logger-agent@1.25.4
    - @dexto/storage@1.25.4
    - @dexto/tui@1.25.4
    - @dexto/llm@1.25.4
    - @dexto/cloud-client@1.25.4
    - @dexto/registry@1.25.4

## 3.2.0

### Minor Changes

- 7c97e08: Add `dexto apps remove-data <app_id> --confirm-app-id <app_id>` to permanently remove an uninstalled App's retained data. It removes only the install and authority revision from `dexto apps uninstalled` that the person reviewed (`--install-id` and `--authority-revision`, required with `--yes`), asks first (or takes `--yes`), offers `--dry-run`, and needs `apps:read` and `apps:write`.

### Patch Changes

- Updated dependencies [0743717]
- Updated dependencies [15edf2c]
    - @dexto/core@1.25.3
    - @dexto/agent-config@1.25.3
    - @dexto/agent-management@1.25.3
    - @dexto/analytics@1.25.3
    - @dexto/client-sdk@1.25.3
    - @dexto/image-local@1.25.3
    - @dexto/image-logger-agent@1.25.3
    - @dexto/storage@1.25.3
    - @dexto/tui@1.25.3
    - @dexto/llm@1.25.3
    - @dexto/cloud-client@1.25.3
    - @dexto/registry@1.25.3

## 3.1.2

### Patch Changes

- 8e973ec: Add `dexto projects handoff` to hand a brief with files, chat outputs, chats and links to a Project's coordinator.

## 3.1.1

### Patch Changes

- Updated dependencies [7c3202f]
    - @dexto/core@1.25.2
    - @dexto/agent-config@1.25.2
    - @dexto/agent-management@1.25.2
    - @dexto/analytics@1.25.2
    - @dexto/client-sdk@1.25.2
    - @dexto/image-local@1.25.2
    - @dexto/image-logger-agent@1.25.2
    - @dexto/storage@1.25.2
    - @dexto/tui@1.25.2
    - @dexto/llm@1.25.2
    - @dexto/cloud-client@1.25.2
    - @dexto/registry@1.25.2

## 3.1.0

### Minor Changes

- 8739ae3: Add `dexto workspace gigs propose` and `withdraw` to send and take back a Gig proposal; both need `gigs:write` and ask first.
- 9d60bef: Add `dexto workspace sites collections list` to list a Site's managed data collections, with each one's schema and access policy.
- e9c88f1: Add `dexto workspace postgres create <name>`, `migrate <resource_id> <migration_id> <file|->` and `grant <resource_id> <function_id> --access read|write`. They call `dexto_postgres_create`, `dexto_postgres_migrate` and `dexto_postgres_grant`, need `data_resources:write` (now a scope the CLI can ask for), ask first and take `--yes`, `--dry-run` and `--json`.

### Patch Changes

- Updated dependencies [e9c88f1]
    - @dexto/agent-management@1.25.1
    - @dexto/analytics@1.25.1
    - @dexto/image-local@1.25.1
    - @dexto/image-logger-agent@1.25.1
    - @dexto/tui@1.25.1
    - @dexto/client-sdk@1.25.1
    - @dexto/core@1.25.1
    - @dexto/storage@1.25.1
    - @dexto/llm@1.25.1
    - @dexto/agent-config@1.25.1
    - @dexto/cloud-client@1.25.1
    - @dexto/registry@1.25.1

## 3.0.0

### Major Changes

- db89858: **Breaking: every cloud command's `--json` output has one shape** (DEXTO-3899).

    **Migrating a script.** Three mechanical changes cover every command; the lists below name each one.
    1. A list's items are under `data`. Replace the command's old list key with `data` (for example `dexto loops list --json | jq '.automations'` becomes `jq '.data'`), and page with `has_more` and `next_after` (pass it back as `--after`).
    2. Every key the CLI prints is `snake_case`. Rename each camelCase key the script reads (`.updatedAt` → `.updated_at`, `.pagination.nextCursor` → `.pagination.next_cursor`). The rule is exact: each word break in a camelCase key becomes `_` and the key is lowercased, a run of capitals staying one word (`pdfURL` → `pdf_url`); a key that isn't camelCase (it has `_`, `-` or starts with a capital) is printed as is. Keys inside your own data (listed in the `snake_case` keys section below) keep their case.
    3. Check exit codes: a malformed id now exits 2 (`invalid_input`) before any request, and a well-formed id that matches nothing exits 5 (`not_found`).

    `dexto <command> --help --json` prints each command's `json_output` schema with the new names.

    **Lists.** Every list prints `{data: [...], has_more, next_after}`. A list that isn't paged prints `has_more: false, next_after: null`. Other facts about the list sit beside `data`. Commands whose shape changed:
    - `loops list`: `automations` → `data`; `nextCursor` → `next_after` (+ `has_more`)
    - `apps list`, `apps uninstalled`: `apps` → `data`
    - `applications list`: `applications` → `data`; `deployments` stays beside it
    - `chat agents` / `chat computers` / `chat browser-profiles`: `agents` / `computers` / `profiles` → `data`
    - `workspace sites records list`: `records` → `data`
    - `workspace share received`: `shared` → `data`; `invitations` stays beside it
    - `docs search`, `cloud search`: `results` → `data`
    - `connections list`: `connections` → `data`
    - `import list`: `sessions` → `data`; `skills` stays beside it
    - `cloud files list`, `cloud models runs list`: the deprecated `next_cursor` is no longer printed; use `next_after`
    - `subscriptions list`: `accounts` → `data`
    - `chat queue list`: `followUps` → `data`; `paused` and `session_id` stay beside it
    - `admin access list`: `features` → `data`
    - `admin users find`: `users` → `data`; `hasMore` → `has_more`, `nextCursor` → `next_after`; `--after <cursor>` reads the next page; `since` and `totals` stay beside it
    - `applications operations`, `applications history`: `operations` / `events` → `data`
    - `apps services`: `services` → `data`; `untrusted_content` stays beside it
    - `loops slack-destinations`: `destinations` → `data`; `message` stays beside it
    - `workspace gigs search` / `posted` / `bids` / `proposals`: `gigs` / `bids` → `data`; `action`, `content_notice` and `limit` stay beside it
    - Lists that printed only `{data}` now also print `has_more: false, next_after: null` (`messages list`, `issues list`, `issues projects`, `projects tasks list`, `workspace functions list`, `gpus profiles`, `cloud environments list`, `cloud environments builds list`, `admin credits list` among them)
    - `profile get`, `profile set`: print the profile itself, not `{profile: ...}`

    **snake_case keys.** Every key the CLI prints is snake_case: workspace-tool results, `/v1` values and the CLI's own objects alike. The keys inside someone's data keep their case. These are a tool's input and schemas (`input_schema`, `confirm_schema`, `arguments`, `input`), `_meta`, a record's `value`, `metadata`, `headers`, `env`, `variables`, and `data` when it is an object. Input you send with `--data` is unchanged. Renamed keys, by where they appear:
    - Chats: `updatedAt` → `updated_at`, `createdAt` → `created_at`, `activeRunId` → `active_run_id`, `lastRun` → `last_run`, `lastActivity` → `last_activity`, `pagination.nextCursor` → `pagination.next_cursor`, `pagination.hasMore` → `pagination.has_more`, `isSystem` → `is_system`, `nextAction` → `next_action`, `sessionId` → `session_id`, `timedOut` → `timed_out`, `pullRequests` → `pull_requests`, `startedAt` → `started_at`, `leftOut` → `left_out`, `mimeType` → `mime_type`, `sizeBytes` → `size_bytes`, `billingRoutes` → `billing_routes`, `chatId` → `chat_id`
    - Loops: `nextRunAt` → `next_run_at`, `scheduleType` → `schedule_type`, `triggeredAt` → `triggered_at`
    - Apps and Applications: `actionsAvailable` → `actions_available`, `launchUrl` → `launch_url`, `toolName` → `tool_name`, `appId` → `app_id`, `dataDeletedOn` → `data_deleted_on`, `endpointUrl` → `endpoint_url`, `activeAppId` → `active_app_id`
    - AutoBots: `waitingOnYou` → `waiting_on_you`, `conversationSessionId` → `conversation_session_id`, `createdAt` → `created_at`, `updatedAt` → `updated_at`
    - Direct messages: `conversationId` → `conversation_id`, `readSequence` → `read_sequence`, `lastSequence` → `last_sequence`, `unreadCount` → `unread_count`, `lastActivityAt` → `last_activity_at`, `participants[].userId` / `displayName` / `avatarUrl` → `user_id` / `display_name` / `avatar_url`, `messageId` → `message_id`, `requestKey` → `request_key`, `threadRoot` → `thread_root`, `untrustedContent` → `untrusted_content`
    - Issues and Project tasks: `issueLink` → `issue_link`, `waitingOn` → `waiting_on`, `canTriage` → `can_triage`, `openAsk` → `open_ask`, `taskId` → `task_id`, `requestId` → `request_id`
    - Chat queue, continue and delete: `followUp` → `follow_up`, `queuedAt` → `queued_at`, `sessionId` → `session_id`, `idempotencyKey` → `idempotency_key`, `cloudCopy` → `cloud_copy`
    - Subscriptions: `organizationId` → `organization_id`, `usage.observedAt` → `usage.observed_at`, `attemptId` → `attempt_id`, `nextCommand` → `next_command`
    - GitHub connection settings: `pushAndOpenPrsAsDexto` → `push_and_open_prs_as_dexto`, `dispatchableWorkflows` → `dispatchable_workflows`, `reviewMergedPullRequests` → `review_merged_pull_requests`
    - Gigs: `contentNotice` → `content_notice`, `contentTrust` → `content_trust`, `amountMinor` → `amount_minor`, `deliveryEstimate` → `delivery_estimate`, `checkedByDexto` → `checked_by_dexto`
    - GPUs and Functions: `profileId` → `profile_id`, `estimatedUsdPerHour` → `estimated_usd_per_hour`, `maximumRuntimeMinutes` → `maximum_runtime_minutes`, `exitCode` → `exit_code`, `requiredScope` → `required_scope`
    - Applications lifecycle and publish: `desiredState` → `desired_state`, `completedAt` → `completed_at`, `currentVisibility` → `current_visibility`, `currentSiteId` → `current_site_id`
    - Loops Slack destinations: `channelId` → `channel_id`, `channelName` → `channel_name`, `installationId` → `installation_id`, `teamName` → `team_name`
    - Every `--dry-run`: `dryRun` → `dry_run` (the `arguments` it shows keep their names); error `details.requestKey` → `details.request_key`; feedback receipts: `requestId` → `request_id`
    - Channels and network: `authorName` → `author_name`, `messageId` → `message_id`, `nextTextOffset` → `next_text_offset`, `previousCursor` → `previous_cursor`, `nextCursor` → `next_cursor`, `threadId` → `thread_id`, `readSequence` → `read_sequence`, `lastActivityAt` → `last_activity_at`
    - Projects: `conversationSessionId` → `conversation_session_id`, `dailyChatCap` → `daily_chat_cap`, `startPolicy` → `start_policy`, `pinnedAt` → `pinned_at`, `folderId` → `folder_id`
    - Notifications and site records: `createdAt` → `created_at`, `readAt` → `read_at`, `updatedAt` → `updated_at`
    - Artifacts: `artifactId` → `artifact_id`, `preferredSurface` → `preferred_surface`, `htmlPath` → `html_path`
    - Skills and marketplace: `contentPath` → `content_path`, `versionId` → `version_id`, `savedBy.displayName` → `saved_by.display_name`, `installsCount` → `installs_count`, `latestRelease.releaseId` → `latest_release.release_id`, `fileCount` → `file_count`, `listingId` → `listing_id`, `skillId` → `skill_id`
    - Contacts and sharing: `contactId` → `contact_id`, `userId` → `user_id`, `organizationId` → `organization_id`, `displayName` → `display_name`
    - Computer keys: `enrolledComputers` → `enrolled_computers`, `maxComputers` → `max_computers`, `expiresAt` → `expires_at`
    - Connections: `authType` → `auth_type`, `methodId` → `method_id`, `lastTestedAt` → `last_tested_at`, `maskedIdentifier` → `masked_identifier`, `nextAction` → `next_action`, `nextCommand` → `next_command`, `attemptId` → `attempt_id`
    - Credits: `credits balance` prints `balance_usd` (was `creditsUsd`), the same name `billing` uses. Checkouts: `topupId` → `topup_id`, `checkoutUrl` → `checkout_url`, `expiresAt` → `expires_at`, `balanceUsd` → `balance_usd`, `lastFailureReason` → `last_failure_reason`
    - Workspace tools: `inputSchema` → `input_schema`, `confirmSchema` → `confirm_schema`, `actionLevels` → `action_levels` (the schemas inside keep their property names)
    - Models (`models list`, `cloud models list`, `cloud models get`): `pricing.inputPerM` → `input_per_m`, `outputPerM` → `output_per_m`, `cacheReadPerM` → `cache_read_per_m`, `cacheWritePerM` → `cache_write_per_m`, `reasoningPerM` → `reasoning_per_m`, `contextOver200kPerM` → `context_over200k_per_m`, `inputTokensAbove` → `input_tokens_above`; `capabilities.maxInputTokens` → `max_input_tokens`, `supportsToolCall` → `supports_tool_call`
    - `workspace call` and `workspace <app> <operation>` print the tool's result with the same rule. A camelCase key not listed here becomes snake_case the same way.
    - Help's `json_output` schemas use the printed names.

    **Exit codes.** A malformed id fails before any request, with error code `invalid_input` and exit code 2. A well-formed id that matches nothing exits 5 (`not_found`).
    - Run ids (`trace view`, `span list`) and Site and record ids must be UUIDs. A chat must be named by its id or a link (a chat's or its Project's, which Dexto reads as before). A Project must be named by its id or link.
    - `chat get nope`, `projects get nope` and `trace view nope` now exit 2 instead of 5.
    - `cloud models get <unknown>` and `cloud models run <unknown>` now exit 5 instead of 2.
    - A tool's invalid-arguments error exits 2 (`invalid_input`) instead of 1.

### Minor Changes

- 0c5b70e: `dexto asks answer <ask-id>` answers an ask that waits on you from the terminal: each `--pick` is the option label for the next question, in order, and `--note` says the answer in your own words (alone, it answers without a pick). It has `--json` and `--dry-run`, never prompts, and needs the `sessions:write` permission.
- 0e29c12: `dexto gpus provision|start|stop|delete` and `dexto gpus process start|stop` provision, start, stop and delete your Dexto-managed GPU sandboxes and start or stop processes in them, with `--json`, `--dry-run` and `--yes`. They need the `gpu:write` permission, which the CLI can now ask for at sign-in.
- 292f3ab: Add `dexto subscriptions status [--chat <id>]`: each Claude and ChatGPT account's headroom, the account new work uses per product and, with `--chat`, the source that chat's last run actually used. It reads `dexto_accounts_status` and needs `models:read`.

### Patch Changes

- 82922f3: Fix Anthropic API key verification in the CLI by probing Claude Haiku 4.5.
- c63eade: Declare the CLI's Node.js requirement in npm and show upgrade instructions before login or startup on unsupported versions, instead of crashing on a missing runtime API.
- e300bdf: Choosing a model with no endpoint now uses its provider's default endpoint instead of keeping the previous model's custom `baseURL`. LLM switch updates accept `baseURL: null` to ask for the default endpoint; leaving `baseURL` out still keeps the current one. The TUI model picker and `dexto acp` model selection use it.
- Updated dependencies [0e29c12]
- Updated dependencies [e300bdf]
- Updated dependencies [72c2292]
    - @dexto/agent-management@1.25.0
    - @dexto/core@1.25.0
    - @dexto/tui@1.25.0
    - @dexto/analytics@1.25.0
    - @dexto/image-local@1.25.0
    - @dexto/image-logger-agent@1.25.0
    - @dexto/agent-config@1.25.0
    - @dexto/client-sdk@1.25.0
    - @dexto/storage@1.25.0
    - @dexto/llm@1.25.0
    - @dexto/cloud-client@1.25.0
    - @dexto/registry@1.25.0

## 2.18.0

### Minor Changes

- 95fc4bf: `dexto chat delete` deletes one of your own cloud chats, the same way `dexto_chat_delete` does, and takes `--json`, `--profile`, `--yes` and `--dry-run` like the other cloud chat commands. A chat stored on this machine is deleted with `--local`, which also deletes its synced copy. Both ask first; pass `--yes` when not at a terminal.
- 272efb7: Add `dexto workspace gigs` commands to search and read Dexto Gigs: search, get, posted, proposals, bids, match and thread. They need `gigs:read`, which `dexto login` now asks for.

### Patch Changes

- d48451a: Bound direct-message list, read and send requests. A timed-out send reports its request key and may have completed, so check the conversation before retrying with that key.
- 8a0eaf7: `dexto chat history` works on cloud chats, takes `--json`, and no longer starts a local agent or syncs Skills for one. `chat history <id>` reads every message of a cloud chat, oldest first. Add `--local` for a chat on this machine, as with `chat list --local`. A chat id the chosen side doesn't have fails with `not_found` (exit 5) and the command for the other side. `chat history` now needs a chat id.
- 9400b4e: `dexto login` now asks for every read permission the CLI's own commands need, including ones Dexto Cloud does not advertise, such as `artifacts:read`. After a fresh sign-in, `dexto artifacts list` and the other read-only commands work without `--scope`.
- 5d20e88: Resolve Agent bundle deployments by Cloud project and manifest slug. Local development and CI use the same deployed Agent without sharing a receipt. Older deployments can be adopted from their original checkout or with `--agent-id`.
- d131e64: `--project` and `DEXTO_CLOUD_PROJECT` are checked against your Cloud projects before a command reaches Dexto. A value that names none of them, such as a Dexto Project id, fails with exit 5, lists your Cloud projects and points Dexto Projects at `--in-project`, instead of being ignored. `whoami` checks it too. A developer key acts in its own project and ignores a named one, as before.
- 36efe37: A cloud command's help now lists the commands under it. `dexto import --help` names `dexto import list`, and `dexto credits topup --help` names `dexto credits topup status <id>`; the JSON help gains a `commands` list of their `usage` and `summary`.
- Updated dependencies [272efb7]
- Updated dependencies [9400b4e]
- Updated dependencies [ab44add]
    - @dexto/agent-management@1.24.0
    - @dexto/cloud-client@1.24.0
    - @dexto/analytics@1.24.0
    - @dexto/image-local@1.24.0
    - @dexto/image-logger-agent@1.24.0
    - @dexto/tui@1.24.0
    - @dexto/client-sdk@1.24.0
    - @dexto/core@1.24.0
    - @dexto/storage@1.24.0
    - @dexto/llm@1.24.0
    - @dexto/agent-config@1.24.0
    - @dexto/registry@1.24.0

## 2.17.0

### Minor Changes

- f9ceadd: Add `dexto apps services [--service <id>]` to list the agent services your installed Apps offer, and `dexto projects tasks request-service` / `dexto projects tasks service-result` to request one on a Project's open task and read its result. `request-service` takes the service input with `--data` or `--file`, makes and prints a request id when `--request-id` is not given, and supports `--dry-run`. They call `dexto_agent_services_list`, `dexto_project_service_request` and `dexto_project_service_review` and need `apps:read`; `projects:write` and `sessions:write` to request; `projects:read` to read a result.
- 430950c: Add `dexto applications source <deployment-id> [--out <file>]` to download a release's exact retained source as a ZIP, checked against its archive digest before it is saved.
- bb2723c: Add `dexto apps records update <ref>` to replace one shared App record you can edit, checked against `--expected-version` (a newer record fails as a conflict). It asks first (`--yes` when nobody can be asked) and picks and prints a `requestId` when `--request-id` isn't given, so a retry never edits twice.
- 38097bc: Add `dexto chat queue list|edit|cancel` to see a cloud chat's queued follow-ups, change one's words, or cancel one before it runs. A follow-up a turn already took is refused, pointing at `dexto chat cancel`.
- faff83d: Deploy an Agent bundle, Site, or Function with `dexto cloud deploy ./folder`. A bundle can publish private Function tools and an optional Site bound to the Agent version. Inspect the deploy with `--dry-run` and use `--json` in CI.
- 4facd0d: Add `dexto issues projects`, `list`, `read`, `create` and `comment` to file bugs and requests to the Projects in your organization that take issues, and follow them.
- f7eb1e0: Add `dexto messages list` and `read` to list your Dexto direct conversations and read their messages and reply threads. Reading marks nothing read.
- ce33993: Add `dexto messages send` to send exact text to one of your Dexto direct conversations. It asks first (`--yes` once you agree), keeps Dexto's block and membership checks, and retries reuse the same `--request-key`. If an older server handled the original send, check the conversation before retrying after a new sign-in: it may not deduplicate.
- 0854e81: Add `dexto resolve` to find what a Dexto link, readable path or short reference names, as you may reach it, or browse your organization's directory.
- cf21e1a: Add `dexto feedback submit` to send Dexto a structured bug report as you, from a JSON file, stdin or `--data`, and print its receipt with `--json`. The CLI now names the `feedback:write` sign-in scope.

### Patch Changes

- 8b2fa0a: `dexto chat queue edit` refuses a blank message before it calls Dexto or shows a `--dry-run` call, and a follow-up a turn already took now points at `dexto chat queue list` instead of `dexto chat cancel`, which could stop a newer turn.
- 6b3b012: Preserve HTTP error classifications and API details in `dexto messages send --json` while returning the retry key.
- 85808af: `dexto gpus profiles|list|get|process|logs` inspect your Dexto-managed GPU profiles, sandboxes, processes and one bounded page of a process's stdout or stderr, with `--json`. They need the `gpu:read` permission, which the CLI can now ask for at sign-in.
- dcb4db1: Add `dexto loops slack-destinations <channel>` to find a Slack channel's `installationId` and `channelId` for a Loop's Slack reporting, over `dexto_automation_slack_destinations`, with `--json` (DEXTO-5433). It needs `automations:read` and `connections:read`, and prints the tool's own guidance when the Dexto bot and you share no public channel of that name. `dexto loops create --help` points to it.
- 7a1339c: `dexto projects tasks file` files a task on a Project by where your own tools track it (`--ref`, such as a Linear issue key) with `--title` and optional `--description`; filing the same ref again updates its open task instead of adding one. `dexto projects tasks close` cancels an open task with a `--reason` posted on it; a shipped task is refused. Both need the `projects:write` permission, and `--dry-run` shows the call without making it.
- Updated dependencies [faff83d]
- Updated dependencies [cf21e1a]
- Updated dependencies [85808af]
    - @dexto/agent-management@1.23.0
    - @dexto/analytics@1.23.0
    - @dexto/image-local@1.23.0
    - @dexto/image-logger-agent@1.23.0
    - @dexto/tui@1.23.0
    - @dexto/client-sdk@1.23.0
    - @dexto/core@1.23.0
    - @dexto/storage@1.23.0
    - @dexto/llm@1.23.0
    - @dexto/agent-config@1.23.0
    - @dexto/cloud-client@1.23.0
    - @dexto/registry@1.23.0

## 2.16.2

### Patch Changes

- 46883c5: Publish every @dexto/\* package and dexto through npm trusted publishing only, with provenance and no npm token (DEXTO-5355).
- Updated dependencies [46883c5]
    - @dexto/core@1.22.8
    - @dexto/agent-config@1.22.8
    - @dexto/agent-management@1.22.8
    - @dexto/analytics@1.22.8
    - @dexto/client-sdk@1.22.8
    - @dexto/image-local@1.22.8
    - @dexto/image-logger-agent@1.22.8
    - @dexto/storage@1.22.8
    - @dexto/tui@1.22.8
    - @dexto/llm@1.22.8
    - @dexto/cloud-client@1.22.8
    - @dexto/registry@1.22.8

## 2.16.1

### Patch Changes

- dd1c029: Note in the @dexto/core README that releases carry npm provenance. This is the first release published through npm trusted publishing (DEXTO-4672).
- Updated dependencies [dd1c029]
    - @dexto/core@1.22.7
    - @dexto/agent-config@1.22.7
    - @dexto/agent-management@1.22.7
    - @dexto/analytics@1.22.7
    - @dexto/client-sdk@1.22.7
    - @dexto/image-local@1.22.7
    - @dexto/image-logger-agent@1.22.7
    - @dexto/storage@1.22.7
    - @dexto/tui@1.22.7
    - @dexto/llm@1.22.7
    - @dexto/cloud-client@1.22.7
    - @dexto/registry@1.22.7

## 2.16.0

### Minor Changes

- 3ec1103: Enable catalog connector sign-in, including GitHub, and report unknown connector names clearly.

### Patch Changes

- 5177ec1: Refresh the CLI capability catalog to include exact identifiers when describing a capability.
- 290510e: Refresh the CLI's MCP catalog with the existing operations for filing and closing Project tasks.
- 6616078: Refresh the CLI capability catalog for discovering app services, delegating Project tasks, reviewing results, and editing shared records by reference.
- Updated dependencies [b2423a4]
- Updated dependencies [2f79955]
    - @dexto/core@1.22.6
    - @dexto/agent-config@1.22.6
    - @dexto/agent-management@1.22.6
    - @dexto/analytics@1.22.6
    - @dexto/client-sdk@1.22.6
    - @dexto/image-local@1.22.6
    - @dexto/image-logger-agent@1.22.6
    - @dexto/storage@1.22.6
    - @dexto/tui@1.22.6
    - @dexto/llm@1.22.6
    - @dexto/cloud-client@1.22.6
    - @dexto/registry@1.22.6

## 2.15.3

### Patch Changes

- Updated dependencies [63bb38a]
- Updated dependencies [402e883]
    - @dexto/core@1.22.5
    - @dexto/agent-config@1.22.5
    - @dexto/agent-management@1.22.5
    - @dexto/analytics@1.22.5
    - @dexto/client-sdk@1.22.5
    - @dexto/image-local@1.22.5
    - @dexto/image-logger-agent@1.22.5
    - @dexto/storage@1.22.5
    - @dexto/tui@1.22.5
    - @dexto/llm@1.22.5
    - @dexto/cloud-client@1.22.5
    - @dexto/registry@1.22.5

## 2.15.2

### Patch Changes

- Updated dependencies [6a32494]
    - @dexto/core@1.22.4
    - @dexto/agent-config@1.22.4
    - @dexto/agent-management@1.22.4
    - @dexto/analytics@1.22.4
    - @dexto/client-sdk@1.22.4
    - @dexto/image-local@1.22.4
    - @dexto/image-logger-agent@1.22.4
    - @dexto/storage@1.22.4
    - @dexto/tui@1.22.4
    - @dexto/llm@1.22.4
    - @dexto/cloud-client@1.22.4
    - @dexto/registry@1.22.4

## 2.15.1

### Patch Changes

- 0bb051d: Add `dexto connections github-settings get` and `set` to show and change a GitHub connection's settings (push and open pull requests as Dexto, merged-PR reviews, dispatchable workflows) over `dexto_connection_get` and `dexto_github_settings_set`, with `--json` and `--dry-run` (DEXTO-4514). The CLI can now ask for the `connections:write` sign-in permission these changes need.
- 0d51214: `dexto projects tasks list`, `get` and `ask` read a Project's task board and ask you a question on one of its open tasks, over your own sign-in (`dexto login --device` for scripts). `ask` takes `--question`, 2 to 6 `--option`, and optional `--recommended`, `--context`, `--group`, `--section` and `--request-id`; the same request id returns the same ask, and `--dry-run` shows the call. Read the answer with `projects tasks get`.
- Updated dependencies [0bb051d]
    - @dexto/agent-management@1.22.3
    - @dexto/analytics@1.22.3
    - @dexto/image-local@1.22.3
    - @dexto/image-logger-agent@1.22.3
    - @dexto/tui@1.22.3
    - @dexto/client-sdk@1.22.3
    - @dexto/core@1.22.3
    - @dexto/storage@1.22.3
    - @dexto/llm@1.22.3
    - @dexto/agent-config@1.22.3
    - @dexto/cloud-client@1.22.3
    - @dexto/registry@1.22.3

## 2.15.0

### Minor Changes

- 58728a1: Add `dexto workspace share public <file_id>` to turn on a public link for a Drive file you own, returning its link and a ready download command (asks first; `--yes` when nobody can be asked), and `dexto workspace share unshare-public <file_id>` to turn it off.

## 2.14.1

### Patch Changes

- bc4bf99: Add a CLI command to import a selected remote MCP server using OAuth or a saved Vault reference, and allow sign-in to request the import scope.
- Updated dependencies [bc4bf99]
    - @dexto/agent-management@1.22.2
    - @dexto/analytics@1.22.2
    - @dexto/image-local@1.22.2
    - @dexto/image-logger-agent@1.22.2
    - @dexto/tui@1.22.2
    - @dexto/client-sdk@1.22.2
    - @dexto/core@1.22.2
    - @dexto/storage@1.22.2
    - @dexto/llm@1.22.2
    - @dexto/agent-config@1.22.2
    - @dexto/cloud-client@1.22.2
    - @dexto/registry@1.22.2

## 2.14.0

### Minor Changes

- d12c5fd: Add `dexto workspace functions list`, `get` and `invoke` to list the managed Functions you can reach, read one you own, and invoke one through Dexto's proxy (DEXTO-3487). `functions:invoke` joins `CLI_LOGIN_SCOPES`.

### Patch Changes

- Updated dependencies [e7383ce]
- Updated dependencies [d12c5fd]
    - @dexto/core@1.22.1
    - @dexto/tui@1.22.1
    - @dexto/agent-management@1.22.1
    - @dexto/agent-config@1.22.1
    - @dexto/analytics@1.22.1
    - @dexto/client-sdk@1.22.1
    - @dexto/image-local@1.22.1
    - @dexto/image-logger-agent@1.22.1
    - @dexto/storage@1.22.1
    - @dexto/llm@1.22.1
    - @dexto/cloud-client@1.22.1
    - @dexto/registry@1.22.1

## 2.13.0

### Minor Changes

- dfeb7d4: Operators sign in once to the admin MCP with `dexto admin login` (`--credits` adds credit grants) and manage per-person early access with `dexto admin access list|get|grant|revoke` and find people with `dexto admin users find`, each calling one admin MCP tool.
- dfeb7d4: Add a separately authorized operator CLI for bounded credit grants and grant history.

### Patch Changes

- Updated dependencies [dfeb7d4]
- Updated dependencies [dfeb7d4]
    - @dexto/agent-management@1.22.0
    - @dexto/cloud-client@1.22.0
    - @dexto/analytics@1.22.0
    - @dexto/image-local@1.22.0
    - @dexto/image-logger-agent@1.22.0
    - @dexto/tui@1.22.0
    - @dexto/client-sdk@1.22.0
    - @dexto/core@1.22.0
    - @dexto/storage@1.22.0
    - @dexto/llm@1.22.0
    - @dexto/agent-config@1.22.0
    - @dexto/registry@1.22.0

## 2.12.2

### Patch Changes

- 550ae43: Add `dexto cloud environments` (`list`, `get`, `create`, `update`, `rebuild`, `builds list`, `builds get`) to manage Environments and their builds from the CLI, ported from the cli-2.0 line (DEXTO-3200). The `/v1` client types now include the Environment routes.
- 550ae43: Set up a Project without hand-built calls (DEXTO-4503). `dexto cloud environments update "$ENVIRONMENT_ID" --setup-script setup.sh` replaces only an Environment's setup script and keeps the rest of its spec, sending nothing when the script is already saved. `dexto projects instructions set "$PROJECT" --file AGENTS.md` saves a Project's instructions as a new version of the `AGENTS.md` in its Project folder. Environment writes now ask for `cloud:write` before they send anything, and the `/v1` client types are synced with the served OpenAPI document.
- Updated dependencies [550ae43]
- Updated dependencies [550ae43]
    - @dexto/cloud-client@1.21.6
    - @dexto/core@1.21.6
    - @dexto/storage@1.21.6
    - @dexto/llm@1.21.6
    - @dexto/agent-config@1.21.6
    - @dexto/client-sdk@1.21.6
    - @dexto/agent-management@1.21.6
    - @dexto/analytics@1.21.6
    - @dexto/registry@1.21.6
    - @dexto/image-local@1.21.6
    - @dexto/image-logger-agent@1.21.6
    - @dexto/tui@1.21.6

## 2.12.1

### Patch Changes

- 0e73787: `dexto subscriptions add` ends a finished sign-in with the account it added (`{ "account": ... }` under `--json`, its id and name in plain output), or says the login was already one of your accounts and nothing was added. Only Cloud's refusal to name a Claude account points at `dexto connect claude`; other Claude failures keep their own wording.
- e3bb41c: `dexto subscriptions add claude` and `sign-in` of a Claude account point a refusal at `dexto connect claude`; only a refused account id or name points at `dexto subscriptions list`, and a declined `remove` suggests nothing. `remove` checks the account exists before asking and names it in the question. A device sign-in code with under a minute left says "less than a minute".
- Updated dependencies [d086378]
- Updated dependencies [e3bb41c]
    - @dexto/core@1.21.5
    - @dexto/agent-management@1.21.5
    - @dexto/agent-config@1.21.5
    - @dexto/analytics@1.21.5
    - @dexto/client-sdk@1.21.5
    - @dexto/image-local@1.21.5
    - @dexto/image-logger-agent@1.21.5
    - @dexto/storage@1.21.5
    - @dexto/tui@1.21.5
    - @dexto/llm@1.21.5
    - @dexto/cloud-client@1.21.5
    - @dexto/registry@1.21.5

## 2.12.0

### Minor Changes

- dc545c0: `dexto autobots` follows Dexto's AutoBots app: `list` and `get` show the AutoBots you hired, `hire` hires one from a template (`publisher/slug`), and `chat` messages one at its address. `status`, `save`, `publish` and `input` are removed with the tools they called; every command has help examples.
- 9c46e0f: `dexto projects update` takes `--repository` (start the Project's new chats from that GitHub repository's Environment) and `--handle`; `dexto projects create` takes `--repository` and says the handle the Project got. A repository is a billed call: it needs `computers:write` and `--yes`. `dexto login --device` now says when its code expires, and an expired code fails with `dexto login --device` as its fix in plain and JSON output too.
- 466f383: `dexto subscriptions` manages your Claude and ChatGPT subscription accounts, several of each: `list` shows each account's id, name, badge, on or off, status, plan and the share of its Session and Weekly limits left; `rename`, `on` and `off` change one (`--dry-run` shows the call); `remove` signs one out and removes it (`--yes`); `add chatgpt|claude --name` adds a named account through the product's own sign-in, and `sign-in` signs an existing account in again. Every command takes `--json` and never prompts without a terminal.

### Patch Changes

- Updated dependencies [9c46e0f]
    - @dexto/agent-management@1.21.4
    - @dexto/analytics@1.21.4
    - @dexto/image-local@1.21.4
    - @dexto/image-logger-agent@1.21.4
    - @dexto/tui@1.21.4
    - @dexto/client-sdk@1.21.4
    - @dexto/core@1.21.4
    - @dexto/storage@1.21.4
    - @dexto/llm@1.21.4
    - @dexto/agent-config@1.21.4
    - @dexto/cloud-client@1.21.4
    - @dexto/registry@1.21.4

## 2.11.0

### Minor Changes

- 758fc8d: Add workspace sharing commands to grant and revoke organization and person access.

## 2.10.0

### Minor Changes

- 30dcdf5: Add `dexto workspace gigs publish` to publish a Dexto Gig as yourself, with its title, description, timeline, tags, optional budget and optional contract; it asks first, takes `--yes`, `--dry-run` and `--json`, and needs `gigs:write`.

### Patch Changes

- Updated dependencies [30dcdf5]
    - @dexto/agent-management@1.21.3
    - @dexto/analytics@1.21.3
    - @dexto/image-local@1.21.3
    - @dexto/image-logger-agent@1.21.3
    - @dexto/tui@1.21.3
    - @dexto/client-sdk@1.21.3
    - @dexto/core@1.21.3
    - @dexto/storage@1.21.3
    - @dexto/llm@1.21.3
    - @dexto/agent-config@1.21.3
    - @dexto/cloud-client@1.21.3
    - @dexto/registry@1.21.3

## 2.9.1

### Patch Changes

- Updated dependencies [3b32b70]
    - @dexto/core@1.21.2
    - @dexto/agent-config@1.21.2
    - @dexto/agent-management@1.21.2
    - @dexto/analytics@1.21.2
    - @dexto/client-sdk@1.21.2
    - @dexto/image-local@1.21.2
    - @dexto/image-logger-agent@1.21.2
    - @dexto/storage@1.21.2
    - @dexto/tui@1.21.2
    - @dexto/llm@1.21.2
    - @dexto/cloud-client@1.21.2
    - @dexto/registry@1.21.2

## 2.9.0

### Minor Changes

- 2fc2cbe: Add Project archive and restore commands and an archived Project list filter.

## 2.8.1

### Patch Changes

- cd803bd: Accept Dexto catalog model IDs and use Dexto credentials for a fresh default `dexto run`.

## 2.8.0

### Minor Changes

- fa0ab39: Add workspace Function commands to deploy a package, plan placement, promote a deployment, configure credentials and delete secrets.

## 2.7.3

### Patch Changes

- 5ef34d6: Add `dexto chat continue`: continue an inactive cloud chat with its context and artifacts, optionally on another model, with an idempotency key that makes a retry safe.

## 2.7.2

### Patch Changes

- Updated dependencies [9c42c9c]
    - @dexto/core@1.21.1
    - @dexto/agent-config@1.21.1
    - @dexto/agent-management@1.21.1
    - @dexto/analytics@1.21.1
    - @dexto/client-sdk@1.21.1
    - @dexto/image-local@1.21.1
    - @dexto/image-logger-agent@1.21.1
    - @dexto/storage@1.21.1
    - @dexto/tui@1.21.1
    - @dexto/llm@1.21.1
    - @dexto/cloud-client@1.21.1
    - @dexto/registry@1.21.1

## 2.7.1

### Patch Changes

- 4f3db24: `dexto applications`: a refusal because the organization doesn't have Applications yet (they are in early access) now fails as `not_available` instead of `needs_permission`, still exit 3, since no sign-in or permission lifts it. Any 403 `feature_flag_denied` from Dexto's API is reported the same way. Ids are checked before anything is sent: a malformed `<application_id>`, `<deployment_id>`, `<release_id>`, `--*-id`, `--project` or `--confirm-application-id` fails with `invalid_input` naming the UUID it expects, and deploy's `<connection_id>` says it is `app-<application id>` (and, for a bare id, which value to pass) instead of printing the server's schema. Like the server, it takes the `app-` prefix in any case. `applications create --project` now sends the project: the global option used to swallow it before the command read it. `--dry-run` now says that Dexto checked nothing and adds `checkedByDexto: false` to its JSON. A write prints `To retry: --<kind>-id <id>` only after a failure a retry can get past, such as a lost response, not after a refusal; the new id itself is still printed before the call.

## 2.7.0

### Minor Changes

- e729ddd: Add `dexto applications create`, `deploy`, `rollback`, `release delete`, `suspend`, `resume`, `retire`, `purge` and `install` to manage a Dockerfile Application from the CLI. Each one asks first (or takes `--yes`), offers `--dry-run`, and needs the new `applications:write` sign-in scope; `purge` also takes `--confirm-application-id`.

### Patch Changes

- c6d90c3: `dexto login --scope deploy` asks for every permission deploying Sites, Functions and Applications takes, and a sign-in now prints the permissions it was granted. A plain `dexto login` still asks for no deploy permission.
- 7735cb3: `dexto login` now says `Permissions granted: none` when the server grants no permission, instead of printing the label with nothing after it.
- 5f773dc: Record a reason for every passthrough-only MCP tool in the CLI-to-MCP parity file, move tools that should get a CLI command to the pending list with their issue, and fail the parity test when an entry has no reason or issue.
- Updated dependencies [e729ddd]
- Updated dependencies [92d3f66]
- Updated dependencies [e9283f4]
    - @dexto/agent-management@1.21.0
    - @dexto/core@1.21.0
    - @dexto/analytics@1.21.0
    - @dexto/image-local@1.21.0
    - @dexto/image-logger-agent@1.21.0
    - @dexto/tui@1.21.0
    - @dexto/agent-config@1.21.0
    - @dexto/client-sdk@1.21.0
    - @dexto/storage@1.21.0
    - @dexto/llm@1.21.0
    - @dexto/cloud-client@1.21.0
    - @dexto/registry@1.21.0

## 2.6.0

### Minor Changes

- aa393f4: Add `dexto applications variables` to list an Application's runtime variable names (never values) and `dexto applications export-plugin` to print its credential-free portable plugin files.
- b27db15: Add `dexto applications operations`, `history`, `insights` and `usage` to read a managed Application's lifecycle operations, safe history, measurements, and cost estimates apart from settled charges.
- c34d726: A saved `dexto login` sign-in now comes before `DEXTO_API_KEY`. Every command, Dexto models and the Dexto MCP pick a credential in one order: `--api-key`, then the profile's sign-in, then `DEXTO_API_KEY`, then a saved API key. A key left in the environment (for example in dexto 1.x's `~/.dexto/.env`) no longer overrides the sign-in.
    - A sign-in that can no longer refresh (revoked or expired) now fails the command instead of falling back to `DEXTO_API_KEY`, and the error names the profile: "Your Dexto sign-in (profile <name>) has expired. Run dexto login, or pass --api-key." Dexto models and the Dexto MCP take no `--api-key`, so there it says only "Run dexto login." To go back to the key for good, run `dexto logout`.
    - With only `DEXTO_API_KEY` set, Dexto models go through the same gateway path as a sign-in, to `DEXTO_PUBLIC_API_URL` (default `https://api.dexto.ai/v1`). `DEXTO_API_URL` and the agent config's `llm.baseURL` and `llm.apiKey` are ignored for `dexto-nova`.
    - `dexto whoami` names the source. In `--json`, `source` is `flag`, `sign_in`, `environment` or `saved_key`; a saved API key was `login` before, and the signed-in result now has `source` too. In text, a saved key reads `(saved key, profile <name>)`, and a sign-in starts with a `source  sign-in` row.
    - `CredentialSource` in `@dexto/agent-management` drops `login` for `sign_in` and `saved_key`; `chooseCredential` is new.

### Patch Changes

- d988aee: Add `dexto apps deploy` and `dexto apps verify`: upload a packaged Dexto App and deploy it into your Apps, or check the installed App against the package without deploying it.
- 3ff866a: Sign-in requests the Project and chat permissions agent tasks need, keeps computer and Loop access as explicit step-ups, and lists a sign-in request's permissions on the approval page.
- b826d10: `dexto loops create` creates a Loop and `dexto loops update <loop_id>` changes one, each from the tool's own input as JSON (`--data`, or `--file` with `-` for stdin): schedule or event trigger, scope, execution and reporting pass on as given. Both need `automations:write`, return `{automation}`, and report the server's refusals as their error.
- 72627a4: `dexto loops run <loop_id>` runs one of your Loops now and prints the run it started; `dexto loops delete <loop_id>` deletes one and asks first (`--yes` agrees). Both need `automations:write` and act only on a Loop you may change.
- Updated dependencies [c34d726]
    - @dexto/agent-management@1.20.0
    - @dexto/analytics@1.20.0
    - @dexto/image-local@1.20.0
    - @dexto/image-logger-agent@1.20.0
    - @dexto/tui@1.20.0
    - @dexto/client-sdk@1.20.0
    - @dexto/core@1.20.0
    - @dexto/storage@1.20.0
    - @dexto/llm@1.20.0
    - @dexto/agent-config@1.20.0
    - @dexto/cloud-client@1.20.0
    - @dexto/registry@1.20.0

## 2.5.3

### Patch Changes

- 97ca497: Show the server-provided Site address and create or update action before publishing, and support a dry run.
- 8792614: Cloud commands now refuse an argument past their last one instead of dropping it. `dexto workspace call <tool> '<json>'` used to call the tool with `{}`; it now exits 2 and says to pass the body with `--data '<json>'`.
- Updated dependencies [db49ce8]
- Updated dependencies [97ca497]
    - @dexto/core@1.19.10
    - @dexto/cloud-client@1.19.10
    - @dexto/agent-config@1.19.10
    - @dexto/agent-management@1.19.10
    - @dexto/analytics@1.19.10
    - @dexto/client-sdk@1.19.10
    - @dexto/image-local@1.19.10
    - @dexto/image-logger-agent@1.19.10
    - @dexto/storage@1.19.10
    - @dexto/tui@1.19.10
    - @dexto/llm@1.19.10
    - @dexto/registry@1.19.10

## 2.5.2

### Patch Changes

- Updated dependencies [d688240]
    - @dexto/core@1.19.9
    - @dexto/agent-config@1.19.9
    - @dexto/agent-management@1.19.9
    - @dexto/analytics@1.19.9
    - @dexto/client-sdk@1.19.9
    - @dexto/image-local@1.19.9
    - @dexto/image-logger-agent@1.19.9
    - @dexto/storage@1.19.9
    - @dexto/tui@1.19.9
    - @dexto/llm@1.19.9
    - @dexto/cloud-client@1.19.9
    - @dexto/registry@1.19.9

## 2.5.1

### Patch Changes

- Updated dependencies [98eb8fb]
    - @dexto/core@1.19.8
    - @dexto/agent-config@1.19.8
    - @dexto/agent-management@1.19.8
    - @dexto/analytics@1.19.8
    - @dexto/client-sdk@1.19.8
    - @dexto/image-local@1.19.8
    - @dexto/image-logger-agent@1.19.8
    - @dexto/storage@1.19.8
    - @dexto/tui@1.19.8
    - @dexto/llm@1.19.8
    - @dexto/cloud-client@1.19.8
    - @dexto/registry@1.19.8

## 2.5.0

### Minor Changes

- d568625: Add `dexto apps list`, `get` and `uninstalled` to see the Dexto Apps available to you, one App's actions and launch URL, and the data kept for Apps you uninstalled.

### Patch Changes

- 1f9b644: `dexto publish --visibility restricted` publishes a Site that only you, Owners, Admins and people you share it with can open. The help and error text list the four visibilities, and the result says who can open the Site. The client's Site types include the `restricted` visibility.
- Updated dependencies [1f9b644]
- Updated dependencies [ee6dfd5]
    - @dexto/cloud-client@1.19.7
    - @dexto/core@1.19.7
    - @dexto/agent-config@1.19.7
    - @dexto/agent-management@1.19.7
    - @dexto/analytics@1.19.7
    - @dexto/client-sdk@1.19.7
    - @dexto/image-local@1.19.7
    - @dexto/image-logger-agent@1.19.7
    - @dexto/storage@1.19.7
    - @dexto/tui@1.19.7
    - @dexto/llm@1.19.7
    - @dexto/registry@1.19.7

## 2.4.0

### Minor Changes

- 234787b: `dexto acp` offers the Dexto account's models and reasoning effort, explains a model that needs a key or sign-in, and starts on the saved model even with `--agent`. A saved model on another provider no longer keeps the agent's endpoint or key. Installed agents that still enable `invoke_skill` load with `skill_load`. A model switch to another provider no longer keeps the previous provider's `baseURL`.
- 1b3fe94: `dexto acp` sessions offer the TUI's four modes (Asks you, Plan, Accept edits, Full access), list and run the agent's slash commands, and report context usage after each turn. `@dexto/tui` exports the shared rules as `@dexto/tui/host-rules`.
- e5b010d: `dexto acp` offers **Sign in to Dexto** to ACP apps that can open a terminal, which runs `dexto login --scope cloud:write`. New `dexto acp login` is the same as `dexto login`.

### Patch Changes

- aa8605d: `dexto acp` withdraws a tool permission request left unanswered past `permissions.timeout`, or when its turn is cancelled.
- 4d958f5: `dexto cloud import` redacts a quoted password or secret whole, spaces included, before it uploads a chat (DEXTO-3596).
- Updated dependencies [234787b]
- Updated dependencies [1b3fe94]
- Updated dependencies [197b5f5]
    - @dexto/agent-management@1.19.6
    - @dexto/core@1.19.6
    - @dexto/tui@1.19.6
    - @dexto/analytics@1.19.6
    - @dexto/image-local@1.19.6
    - @dexto/image-logger-agent@1.19.6
    - @dexto/agent-config@1.19.6
    - @dexto/client-sdk@1.19.6
    - @dexto/storage@1.19.6
    - @dexto/llm@1.19.6
    - @dexto/cloud-client@1.19.6
    - @dexto/registry@1.19.6

## 2.3.0

### Minor Changes

- ed1c456: Add `dexto applications list`, `get`, `release` and `logs` to inspect your managed Applications, one release, and its bounded, redacted logs.
- 0689ed2: Add `dexto autobots` commands to list your AutoBots, read their configuration and status, and save, publish, answer and message them.
- af8f5d5: `dexto acp` asks `ask_user` questions and MCP elicitations as ACP forms when the client supports them. When it cannot show the form, `ask_user` tells the model to ask in chat, and an MCP elicitation is declined.
- 304d911: Add `dexto acp`, which serves the Dexto agent over the Agent Client Protocol on stdio so ACP clients such as T3 Code and Zed can drive it: sessions, streamed replies and tool calls, permission requests, cancel and model selection.
- bf5ec0e: `dexto acp` lists, resumes and closes sessions, and titles a session after its first prompt.
- d0f3d0f: `dexto acp` shows file edits as ACP diffs (also in permission requests), shell results as the command with its output, and tool kinds from Dexto's activity categories.
- 606fcc5: Add `dexto docs search` and `dexto docs read` to search Dexto's public documentation and read a page as Markdown.
- 2792485: Add `dexto loops list` and `dexto loops get` to inspect your account's, an agent's or a Project's Loops and their runs over the Dexto MCP (DEXTO-3482).
- 9c1b4ce: Add `dexto workspace share access <kind> <id>` to see who can open something you own (its organization, people, public link and access level), and `dexto workspace share received [--kind]` to list what others shared with you, newest first, with invitations you have not answered.
- 754aca2: Fork a cloud chat from the terminal with `dexto chat fork`, optionally choosing the message to fork through.
- 368e293: Read your cloud chats from the terminal: `dexto chat list` lists and searches them, `dexto chat get` reads one's messages, and `dexto chat models` lists the models a chat can use. `dexto chat list --local` lists this machine's chats, which `dexto chat list` showed before. `dexto chat follow` and `dexto chat outputs` now run from `dexto` itself.
- e7b851c: Continue and stop a cloud chat from the terminal: `dexto chat send` messages a chat (steering its current turn, or after it with `--follow-up`; `--wait` follows the answer), and `dexto chat cancel` stops its current run.
- 95e5daa: Add `dexto chat share <chat-id> private|view|prompt` to set who in your organization can open one of your cloud chats. It always asks first, and for `prompt` it says that members' turns use your organization's credits.
- 1c0e47d: Add `dexto channels list`, `read` and `send` to list your Dexto channels, read their messages and reply threads, and send a message to one.
- 6565c8e: Add `dexto skills` commands to read a Skill and its files, check a Skill folder, create, update and delete your Skills, install and uninstall them, list and restore their versions, and publish one to the Store.
- 7cc877f: Add `dexto marketplace search`, `get`, `install`, `uninstall`, `preview`, `publish` and `unpublish` to find and install Marketplace listings and publish your own Dexto Apps and Skills from the terminal.
- 476529c: Add `dexto notifications list`, `get` and `mark-read` to list your Dexto notifications, read one without marking it read, and mark the ones you name read.
- c33a527: Add `dexto workspace sites records` commands to list, read, create, update and delete the records in a Site's data collections.

### Patch Changes

- 9a3ee21: Say in `dexto acp --help` that the command is in preview.
- c9943e3: `dexto chat agents` lists the agent profiles you can chat with, for `dexto chat start --agent`, from the Dexto MCP's `dexto_agents_list`. `--limit` takes 1 to 50 (default 20) and `--json` prints the tool's result; a sign-in without `agents:read` is asked to sign in again with it (DEXTO-3481).
- 80e53da: `dexto connections list` and `dexto connections status` now ask a sign-in without `connections:read` to sign in again, instead of listing only the model sign-ins and hiding the person's connectors (DEXTO-2923). `connections:read` joins `CLI_LOGIN_SCOPES`.
- f4475d7: Add `dexto workspace contacts` to list, search, connect with, answer, remove, block and unblock your Dexto Contacts, and show your invite link.
- 7299d0c: A command's whole output now reaches a pipe before the CLI exits, so a large `--json` result such as `dexto workspace tools --json | jq` is no longer cut off (DEXTO-3501). The CLI waits for stdout and stderr to flush before it exits.
- 0572e3d: Add `dexto workspace network list`, `read`, `mark-read` and `send` to read and answer Network conversations from the terminal.
- fb815eb: `dexto projects recipes` lists the Loop recipes a Project can install, and `dexto projects install-recipe <project> <recipe>` installs one, or resumes it when paused, after asking (or with `--yes`). It schedules future runs only; `--timezone` defaults to this computer's (DEXTO-3483). `automations:read` and `automations:write` join `CLI_LOGIN_SCOPES`.
- c4faec8: A command run with `--yes` no longer asks to sign in again when the sign-in lacks a permission. It fails with exit 3 (`needs_permission`) and the sign-in that grants the permission as its fix, in `{"error":{"code","message","fix"}}` under `--json` (DEXTO-3589).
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
    - @dexto/analytics@1.19.5
    - @dexto/image-local@1.19.5
    - @dexto/image-logger-agent@1.19.5
    - @dexto/tui@1.19.5
    - @dexto/agent-config@1.19.5
    - @dexto/client-sdk@1.19.5
    - @dexto/storage@1.19.5
    - @dexto/llm@1.19.5
    - @dexto/cloud-client@1.19.5
    - @dexto/registry@1.19.5

## 2.2.3

### Patch Changes

- Updated dependencies [ccca53c]
    - @dexto/core@1.19.4
    - @dexto/agent-config@1.19.4
    - @dexto/agent-management@1.19.4
    - @dexto/analytics@1.19.4
    - @dexto/client-sdk@1.19.4
    - @dexto/image-local@1.19.4
    - @dexto/image-logger-agent@1.19.4
    - @dexto/storage@1.19.4
    - @dexto/tui@1.19.4
    - @dexto/llm@1.19.4
    - @dexto/cloud-client@1.19.4
    - @dexto/registry@1.19.4

## 2.2.2

### Patch Changes

- 0cd288b: Export `dextoSignIn.CLI_LOGIN_SCOPES`, every scope the CLI asks a sign-in for by name, so Dexto Cloud can test that its sign-in accepts each one. The CLI's own scope checks now only accept scopes from that list.
- Updated dependencies [023c262]
- Updated dependencies [0cd288b]
    - @dexto/core@1.19.3
    - @dexto/agent-management@1.19.3
    - @dexto/agent-config@1.19.3
    - @dexto/analytics@1.19.3
    - @dexto/client-sdk@1.19.3
    - @dexto/image-local@1.19.3
    - @dexto/image-logger-agent@1.19.3
    - @dexto/storage@1.19.3
    - @dexto/tui@1.19.3
    - @dexto/llm@1.19.3
    - @dexto/cloud-client@1.19.3
    - @dexto/registry@1.19.3

## 2.2.1

### Patch Changes

- 5293e60: Refresh a saved Dexto sign-in one at a time: concurrent requests in a process share one refresh, and other processes wait on a lock file beside the login and use the tokens it saved, so two refreshes of one rotating token no longer race (DEXTO-3437). Each refresh is bounded at 10 s whatever its caller, the lock names its holder and only the holder releases it, and a crashed process's lock is taken over atomically.
- Updated dependencies [5293e60]
    - @dexto/agent-management@1.19.2
    - @dexto/analytics@1.19.2
    - @dexto/image-local@1.19.2
    - @dexto/image-logger-agent@1.19.2
    - @dexto/tui@1.19.2
    - @dexto/client-sdk@1.19.2
    - @dexto/core@1.19.2
    - @dexto/storage@1.19.2
    - @dexto/llm@1.19.2
    - @dexto/agent-config@1.19.2
    - @dexto/cloud-client@1.19.2
    - @dexto/registry@1.19.2

## 2.2.0

### Minor Changes

- 8c1bcfd: Add commands to publish HTML Artifacts to your organization, list them, and print their links.

### Patch Changes

- 4e2ecf7: Add `dexto credits balance`, `dexto credits topup`, and `dexto credits topup status`, and report resumable credit errors with the next command to run.
- e7198e9: Explain whether logging out ended the sign-in on the server or only forgot an API key locally.
- Updated dependencies [5d74a71]
- Updated dependencies [6042c83]
- Updated dependencies [e0db54d]
    - @dexto/core@1.19.1
    - @dexto/agent-config@1.19.1
    - @dexto/agent-management@1.19.1
    - @dexto/analytics@1.19.1
    - @dexto/client-sdk@1.19.1
    - @dexto/image-local@1.19.1
    - @dexto/image-logger-agent@1.19.1
    - @dexto/storage@1.19.1
    - @dexto/tui@1.19.1
    - @dexto/llm@1.19.1
    - @dexto/cloud-client@1.19.1
    - @dexto/registry@1.19.1

## 2.1.0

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

- 1ac079d: Tell people when the CLI is out of date

    The update check read GitHub's latest release, which in this monorepo is whichever package released last (such as `@dexto/image-logger-agent@1.18.1`), so it compared the CLI against another package's version and almost never said a newer CLI was out. It now reads the `dexto` package's own latest version from npm. Every command except the interactive CLI (which shows its own notice) and `dexto upgrade` now shows the notice to a person at a terminal, on stderr. It never appears in `--json` or `--stream-json` output, or when stdout is piped. A fresh cached result answers at once; a day-old cache is refreshed first, waiting at most 1.5 s. A failed lookup is cached too (keeping any newer version it already knew of), so an offline machine waits at most once a day. `DEXTO_NO_UPDATE_CHECK=true` still turns the check off.

- 6d1d17c: `dexto import` and `dexto chat import` now send the model that answered each imported turn (and Codex's reasoning effort), read from Codex `turn_context` lines and Claude Code's `message.model`. When the server says which Dexto model an imported chat continues on, `dexto import` shows it per session, and prints a hint to run `dexto connect codex` when a Codex chat can't continue on its own model (in `--json`, as `hints`). Re-running an import on a session imported before fills in its models. Needs a Dexto Cloud server that accepts the per-message `model` and `reasoningEffort` fields.
- 5f2c71c: `dexto cloud sites deploy` packs a plain static folder itself: a project with no `.dexto/pack.mjs` and no `pack` script deploys the pages its `dexto.json` names, instead of failing in `pnpm run pack`.
- Updated dependencies [46915b1]
- Updated dependencies [d57b42d]
- Updated dependencies [e229d40]
- Updated dependencies [110d8e5]
    - @dexto/core@1.19.0
    - @dexto/agent-management@1.19.0
    - @dexto/tui@1.19.0
    - @dexto/agent-config@1.19.0
    - @dexto/analytics@1.19.0
    - @dexto/client-sdk@1.19.0
    - @dexto/image-local@1.19.0
    - @dexto/image-logger-agent@1.19.0
    - @dexto/storage@1.19.0
    - @dexto/llm@1.19.0
    - @dexto/cloud-client@1.19.0
    - @dexto/registry@1.19.0

## 2.0.1

### Patch Changes

- 5f5de06: `dexto chat move` carries Git LFS objects with the hand-off and names any missing or oversized LFS file.
- 4387e50: Improve CLI discovery: workspace tool and app help, model availability, where saved media files go, and pointers from mistyped site and local chat commands.
- f51944b: The README and CLI guide install Dexto 2.0 from npm `latest`.
- Updated dependencies [c366586]
    - @dexto/core@1.18.1
    - @dexto/agent-config@1.18.1
    - @dexto/agent-management@1.18.1
    - @dexto/analytics@1.18.1
    - @dexto/client-sdk@1.18.1
    - @dexto/image-local@1.18.1
    - @dexto/image-logger-agent@1.18.1
    - @dexto/storage@1.18.1
    - @dexto/tui@1.18.1
    - @dexto/llm@1.18.1
    - @dexto/cloud-client@1.18.1
    - @dexto/registry@1.18.1

## 2.0.0

### Major Changes

- 9a75f3a: dexto 2.0: one CLI for local agents and Dexto Cloud.
    - `dexto login` signs you in with your browser or a device code, with profiles (`--org`, `--profile`, `dexto accounts`), `dexto whoami` and `dexto logout`. 1.x's saved API key and `dexto-cloud` sign-ins carry over once; `DEXTO_API_KEY` and `--api-key` still work. `dexto auth …` is gone.
    - Dexto models run on your sign-in and bill your organization's credits in a Cloud project; `dexto models list` and `dexto billing` read it, and the status line shows your credits. Signed in, every local session gets the Dexto MCP.
    - `dexto cloud …` builds in Dexto Cloud (projects, agents, automations, files, sandboxes, secrets, sites, functions, models, search, fetch, data deletions, api); `dexto workspace`, `dexto find`, `dexto publish`, `dexto profile` and `dexto skills push` use your workspace.
    - One output contract: JSON when stdout isn't a terminal, failures as `{"error":{"code","message","fix"}}` on stderr, exit codes 0–6, and `dexto --help --json`. `dexto run` takes `--json` and `--stream-json` instead of `--format`.
    - `dexto session …` is `dexto chat …`; `dexto chat local|import` bring Claude Code and Codex chats into Dexto.
    - Removed: `dexto deploy` and `--cloud-agent` (use `dexto cloud sites|functions deploy`). `dexto trace` and `dexto span` now read `/v1/traces`.

    See packages/cli/RELEASE-NOTES-2.0.md.

### Minor Changes

- 9a75f3a: Chats in the interactive CLI can sync to the signed-in person's Dexto Cloud account, redacted. Sync is off until you turn it on with `/sync on`, which says what syncs before anything does. `/sync` shows or changes sync (`/sync off`, `/sync on project`, `/sync off project`), `/private` keeps a chat on this machine and deletes its cloud copy, and `dexto chat delete` deletes the cloud copy too. Signing in asks for the `chats:sync` scope only while sync is on. A 2.0 beta's saved default of sync on now reads as off; run `/sync on` to keep syncing.
- 9a75f3a: Add `dexto workspace computers keys list|create|revoke` to manage computer enrollment keys from the terminal, so a script or agent can enroll machines it provisions (cloud VMs, CI runners) as connected computers without a browser. `create` prints the key once, with the `dexto-daemon connect` command to run on the machine.
- 9a75f3a: `dexto` 2.0 drops the 1.x local-agent commands: `setup`, `connect`, `agents`, `which`, `init`, `create-app`, `init-app`, `image`, `create-image`, `plugin`, `mcp`, `search`, `--mode web|server|mcp` (with the embedded Web UI and the Docker server image), `--skip-setup`, `--no-auto-install`, `--image`, `--dev` and `--port`. The interactive chat, `dexto run`, `chat`, `upgrade`, `uninstall` and the cloud commands stay. The first start needs a provider key in the environment or `dexto login` (signed in, it starts on Dexto models) instead of opening setup. Hints in other packages no longer name the removed commands. packages/cli/CLI.md maps each removed command to its replacement.
- 9a75f3a: Add `dexto projects` to manage Dexto Projects from the terminal: `list`, `get`, `create`, `update`, `delete`, `move` (a chat into or out of a Project), `start` (a Project chat from a brief) and `run` (message the Project's coordinator). Every command takes `--json`; commands that change something ask first, or take `--yes`.
- 9a75f3a: Add `dexto review`, which reviews the current branch's changes (committed since it left its base, uncommitted and untracked) with the bundled code-review skill and prints the review. It follows `dexto run`'s output and exit codes: `--json`, `--stream-json` or `--text`, and with no changes it prints "Nothing to review." and exits 0 without starting an agent. `--base` picks the branch to compare against (default: the upstream, else main) and `--focus` names an area to look at hardest.
- 9a75f3a: `dexto trace list`, `dexto trace view <run_id>` and `dexto span list <run_id>` are back, on Dexto's public `/v1/traces` API: 1.x's filters (`--period`, `--status`, `--session`, `--name`, `--sort`, `--limit`) under the 2.0 output contract (tables at a terminal, JSON with `--json` or when piped). `dexto trace <run_id>` is now `dexto trace view <run_id>`, and the JSON is the `/v1/traces` objects rather than 1.x's `{ traces }`, `{ trace }` and `{ spans }`. The client covers the run trace operations.
- 9a75f3a: A signed-in person's Dexto Skills library joins local skill discovery:
    - `dexto`: each session syncs the library into `~/.dexto/cloud-skills` (only Skills whose files changed download; Skills that left the library are removed; offline keeps the last copy with one warning; with no person signed in the copy is removed). `dexto skills sync` syncs on demand. `--api-key -` reads the key from stdin, and `--api-key` with no value asks for it. The coding agent ships an `import-chats` skill for `dexto chat local` and `dexto chat import`.
    - `@dexto/agent-management`: `~/.dexto/cloud-skills` is the last standalone skill root, with source `cloud`, so a local Skill of the same name wins. `getStandaloneSkillPaths` is exported.
    - `@dexto/cloud-client`: `GET /v1/skills` and `GET /v1/skills/{skill_id}/bundle`.

### Patch Changes

- 9a75f3a: `npm install dexto` and the dexto.ai installer work without a compiler or Python on Node.js 20, 22, 24 and 26. better-sqlite3 12.9 ships prebuilt binaries for Node.js 20, 22 and 24, and is now optional for the CLI: where it cannot install, as on Node.js 26, `@dexto/storage` opens SQLite with the `node:sqlite` built into Node.js instead. `openSqlite` is exported for other SQLite readers.
- 9a75f3a: Preserve workspace tool errors and make chat-follow retry deadlines and network error handling more precise.
- 9a75f3a: `dexto run` reports a failure once: in `--json` and `--stream-json`, stdout carries only JSON and stderr only the JSON error, and in text mode the error prints once with the command that fixes it. A run with no provider key and no Dexto sign-in exits 3 (needs sign-in) and points to `dexto login`; `--model` without that provider's key also exits 3. Logs go to stderr, so the first use of a bundled agent no longer prints install lines before the JSON. An unknown command exits 2 and points to `dexto --help` instead of trying to start the chat. Text mode no longer echoes the reply on stderr.
- 9a75f3a: `dexto login` ends on the Dexto app's sign-in page, in light or dark, instead of a bare localhost page. When you deny access or the authorization server returns an error, the page now says so; the old page said "Signed in" even then. A failure after the redirect, such as the token exchange, still shows only in the terminal.
- 9a75f3a: A mistyped subcommand or option, such as `dexto chat bogus` or an unknown flag, exits 2 (usage) like a mistyped command, instead of 1.
- 9a75f3a: `dexto uninstall` also removes `~/.dexto/cli`, where the dexto.ai/install scripts put the CLI package.
- 9a75f3a: Move `glob` from 12 to 14, `minimatch` from 10 to 11 and `@hono/node-server` from 1.19.17 to 2.1.5, so Dexto's own dependencies no longer carry their published advisories. The APIs Dexto calls are unchanged, and all three support the Node 20 floor Dexto already requires. The lockfile also moves the MCP SDK's `@hono/node-server` to 2.1.5, which its range already allows, so the Docker image and standalone binaries carry one patched copy. The WebUI is still served the same way.
- 9a75f3a: `dexto publish` shows its progress on stderr, a line per step: packing the files, uploading and publishing. Before, it printed nothing until the link.
- 9a75f3a: With `DEXTO_PALETTE=signal`, the first run, `dexto login` (browser and `--device`), `whoami`, errors, `--help` and the update notice use the Signal look. Without it, output is unchanged. `@dexto/agent-management` sign-in now hands the CLI a prompt to show (`SignInPrompt`) and says why a sign-in ended (`SignInEnded`).
- 9a75f3a: Build, test and ship the Docker image and standalone binaries with `zod` 4.6.7 and `follow-redirects` 1.16.2 instead of `zod` 4.3.6 and `follow-redirects` 1.16.1, which have published advisories. The declared `zod` range is unchanged, so installs from npm already resolved a patched `zod`; this makes the repository's tests and bundled artifacts match what users get. The cancel-task route now declares its path parameter with `unknown().transform().pipe()` because `z.preprocess` no longer type-checks there.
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
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
- Updated dependencies [9a75f3a]
    - @dexto/core@1.18.0
    - @dexto/storage@1.18.0
    - @dexto/tui@1.18.0
    - @dexto/agent-management@1.18.0
    - @dexto/cloud-client@1.18.0
    - @dexto/image-local@1.18.0
    - @dexto/agent-config@1.18.0
    - @dexto/analytics@1.18.0
    - @dexto/client-sdk@1.18.0
    - @dexto/image-logger-agent@1.18.0
    - @dexto/llm@1.18.0
    - @dexto/registry@1.18.0

## 1.17.0

### Minor Changes

- 1f174f7: **Upgrade note: local MCP stdio servers and shell commands no longer inherit your whole environment.** If an MCP server or a command the agent runs read an API key (or any other variable) from the environment, you must now give it that variable. Without it the server or command starts without the key and fails, or does less than before.

    Both now receive only a small allowlist of host variables (`PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LANGUAGE`, `LC_*`, `TERM`, `COLORTERM`, `TMPDIR`, `TZ`, `XDG_*`, CA bundle and proxy variables, and the Windows system variables), plus whatever your config names. Model provider keys and every other host variable are no longer visible to them. `PATH` is still passed, so `npx` and `node` servers start as before.

    **MCP stdio servers.** Forward a host variable with `passEnvironment`, or set it under `env` (a `$VAR` reference is expanded from the host when the config loads):

    ```yaml
    mcpServers:
        github:
            type: stdio
            command: npx
            args: ['-y', '@modelcontextprotocol/server-github']
            passEnvironment: [MY_API_KEY]
            # or: env: { MY_API_KEY: $MY_API_KEY }
    ```

    Remote `http` and `sse` servers are not affected: they run elsewhere and never saw your environment.

    **Shell commands** (`bash_exec` and the other process tools, including commands run through a workspace, which is the CLI default). Forward a host variable with `passEnvironment`, or set a literal value with `environment`, on the `process-tools` entry:

    ```yaml
    tools:
        - type: process-tools
          passEnvironment: [GH_TOKEN]
          environment:
              MY_FLAG: '1'
    ```

    `environment` values are literal strings and are not expanded from the host. `passEnvironment` hands the variable to every command the agent runs, so list only what the agent should be able to use.

    See [MCP configuration](https://cli.dexto.ai/docs/guides/configuring-dexto/mcpConfiguration#what-a-stdio-server-can-see) and [Tools: command environment](https://cli.dexto.ai/docs/guides/configuring-dexto/tools#command-environment).

- 4bbddb0: **Upgrade note: `dexto --mode server` and `--mode web` now listen on 127.0.0.1 only.** If other hosts or containers reach your server, bind it to a network host with a key after upgrading. Replace `<key>` with a strong secret in these examples.

    ```bash
    DEXTO_SERVER_API_KEY='<key>' dexto --mode server --host 0.0.0.0

    # Or configure the bind address through the environment:
    DEXTO_SERVER_HOST=0.0.0.0 DEXTO_SERVER_API_KEY='<key>' dexto --mode server

    # The image binds to 0.0.0.0 and needs a key to start:
    docker run -e DEXTO_SERVER_API_KEY='<key>' -p 3001:3001 dexto
    ```

    For an embedded server, set `DEXTO_SERVER_API_KEY` in its environment and pass a hostname:

    ```ts
    await startDextoServer(agent, { hostname: '0.0.0.0' });
    ```

    Clients must send `Authorization: Bearer <key>`. The bundled Web UI does not send a key, so leave `DEXTO_SERVER_API_KEY` unset when using it locally. See the [deployment guide](https://cli.dexto.ai/docs/guides/deployment).

    The web/server API now binds to `127.0.0.1` by default and enforces bearer auth whenever `DEXTO_SERVER_API_KEY` is set.

    Behavior changes:
    - `dexto --mode web` / `--mode server`, `startDextoServer`, and `createNodeServer` listen on `127.0.0.1` unless a host is given (`--host`, `DEXTO_SERVER_HOST`, or the `hostname` option). Previously they listened on `0.0.0.0`.
    - Listening on any non-loopback host (including `0.0.0.0` and `localhost`) requires `DEXTO_SERVER_API_KEY`; startup fails without it. Apps created with `disableAuth: true` are exempt.
    - When `DEXTO_SERVER_API_KEY` is set, every protected request needs `Authorization: Bearer <key>`, also outside production. The bundled Web UI does not send a key, so leave it unset to use the Web UI locally.
    - Code that embeds the server with `startDextoServer` or `createNodeServer` and expects other hosts (containers, PaaS) to reach it must now pass `hostname: '0.0.0.0'` (or set `DEXTO_SERVER_HOST`) and set `DEXTO_SERVER_API_KEY`; without a hostname it listens on loopback only.
    - The Docker image sets `DEXTO_SERVER_HOST=0.0.0.0`, so it now requires `DEXTO_SERVER_API_KEY` to start.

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

### Patch Changes

- 1a007d3: Keep saved MCP OAuth credentials tied to the server URL they were issued for, so a config that reuses a server name for a different URL no longer receives them. Credentials saved by an earlier version under the server name are deleted on upgrade, because nothing records which URL they belong to; sign in to those MCP servers again. The browser is opened only for http(s) authorization URLs, the sign-in callback listens on 127.0.0.1 only, and the credential file and folder are readable only by their owner.
- 687c197: Keep MCP OAuth sign-in working when an old name-keyed credential file cannot be deleted (for example a root-owned file left by an earlier `sudo` run). The CLI now logs a warning naming the file and carries on instead of failing every sign-in.
- Updated dependencies [da25d8c]
- Updated dependencies [2827371]
- Updated dependencies [960e656]
- Updated dependencies [503c31d]
- Updated dependencies [cd30ac1]
- Updated dependencies [cc28d92]
- Updated dependencies [2e206af]
- Updated dependencies [8719e1e]
- Updated dependencies [c0848d6]
- Updated dependencies [4619707]
- Updated dependencies [395eed2]
- Updated dependencies [09be87c]
- Updated dependencies [3034ae7]
- Updated dependencies [e361868]
- Updated dependencies [4df6177]
- Updated dependencies [f38dc1f]
- Updated dependencies [f4bc7b7]
- Updated dependencies [1acdc07]
- Updated dependencies [fcb27f2]
- Updated dependencies [15a8e9f]
- Updated dependencies [4b9dbc3]
- Updated dependencies [65d848a]
- Updated dependencies [6cbdd47]
- Updated dependencies [4bbddb0]
- Updated dependencies [27c0032]
- Updated dependencies [2132ed2]
- Updated dependencies [005da68]
- Updated dependencies [c50b947]
- Updated dependencies [5699c16]
    - @dexto/agent-management@1.17.0
    - @dexto/core@1.17.0
    - @dexto/image-local@1.17.0
    - @dexto/storage@1.17.0
    - @dexto/server@1.17.0
    - @dexto/client-sdk@1.17.0
    - @dexto/analytics@1.17.0
    - @dexto/image-logger-agent@1.17.0
    - @dexto/tui@1.17.0
    - @dexto/agent-config@1.17.0
    - @dexto/llm@1.17.0
    - @dexto/registry@1.17.0

## 1.16.6

### Patch Changes

- Updated dependencies [489e1a7]
- Updated dependencies [70960ab]
- Updated dependencies [c0a33d0]
    - @dexto/core@1.16.6
    - @dexto/agent-config@1.16.6
    - @dexto/agent-management@1.16.6
    - @dexto/analytics@1.16.6
    - @dexto/client-sdk@1.16.6
    - @dexto/image-local@1.16.6
    - @dexto/image-logger-agent@1.16.6
    - @dexto/server@1.16.6
    - @dexto/storage@1.16.6
    - @dexto/tui@1.16.6
    - @dexto/llm@1.16.6
    - @dexto/registry@1.16.6

## 1.16.5

### Patch Changes

- Updated dependencies [3058397]
    - @dexto/core@1.16.5
    - @dexto/agent-config@1.16.5
    - @dexto/agent-management@1.16.5
    - @dexto/analytics@1.16.5
    - @dexto/client-sdk@1.16.5
    - @dexto/image-local@1.16.5
    - @dexto/image-logger-agent@1.16.5
    - @dexto/server@1.16.5
    - @dexto/storage@1.16.5
    - @dexto/tui@1.16.5
    - @dexto/llm@1.16.5
    - @dexto/registry@1.16.5

## 1.16.4

### Patch Changes

- Updated dependencies [e18778a]
    - @dexto/core@1.16.4
    - @dexto/agent-config@1.16.4
    - @dexto/agent-management@1.16.4
    - @dexto/analytics@1.16.4
    - @dexto/client-sdk@1.16.4
    - @dexto/image-local@1.16.4
    - @dexto/image-logger-agent@1.16.4
    - @dexto/server@1.16.4
    - @dexto/storage@1.16.4
    - @dexto/tui@1.16.4
    - @dexto/llm@1.16.4
    - @dexto/registry@1.16.4

## 1.16.3

### Patch Changes

- Updated dependencies [bfe6300]
    - @dexto/core@1.16.3
    - @dexto/agent-config@1.16.3
    - @dexto/agent-management@1.16.3
    - @dexto/analytics@1.16.3
    - @dexto/client-sdk@1.16.3
    - @dexto/image-local@1.16.3
    - @dexto/image-logger-agent@1.16.3
    - @dexto/server@1.16.3
    - @dexto/storage@1.16.3
    - @dexto/tui@1.16.3
    - @dexto/llm@1.16.3
    - @dexto/registry@1.16.3

## 1.16.2

### Patch Changes

- Updated dependencies [f80f6e7]
    - @dexto/core@1.16.2
    - @dexto/agent-config@1.16.2
    - @dexto/agent-management@1.16.2
    - @dexto/analytics@1.16.2
    - @dexto/client-sdk@1.16.2
    - @dexto/image-local@1.16.2
    - @dexto/image-logger-agent@1.16.2
    - @dexto/server@1.16.2
    - @dexto/storage@1.16.2
    - @dexto/tui@1.16.2
    - @dexto/llm@1.16.2
    - @dexto/registry@1.16.2

## 1.16.1

### Patch Changes

- f624099: Tighten the CLI command-end event contract and verify failure reporting.
- aa5c24a: Limit CLI analytics arguments to non-content metadata.
- 5471dd3: Avoid sending agent names and error messages in CLI analytics. Show the path of a forbidden configuration key when loading an agent config; keys named `constructor` or `prototype` are rejected even in custom config maps.
- Updated dependencies [1064696]
- Updated dependencies [77dc15c]
- Updated dependencies [749f275]
- Updated dependencies [360a05f]
- Updated dependencies [5471dd3]
- Updated dependencies [ff72927]
    - @dexto/agent-management@1.16.1
    - @dexto/core@1.16.1
    - @dexto/agent-config@1.16.1
    - @dexto/server@1.16.1
    - @dexto/analytics@1.16.1
    - @dexto/image-local@1.16.1
    - @dexto/image-logger-agent@1.16.1
    - @dexto/tui@1.16.1
    - @dexto/client-sdk@1.16.1
    - @dexto/storage@1.16.1
    - @dexto/llm@1.16.1
    - @dexto/registry@1.16.1

## 1.16.0

### Patch Changes

- Updated dependencies [4c3b408]
- Updated dependencies [5f6c02f]
    - @dexto/core@1.16.0
    - @dexto/agent-config@1.16.0
    - @dexto/agent-management@1.16.0
    - @dexto/analytics@1.16.0
    - @dexto/client-sdk@1.16.0
    - @dexto/image-local@1.16.0
    - @dexto/image-logger-agent@1.16.0
    - @dexto/server@1.16.0
    - @dexto/storage@1.16.0
    - @dexto/tui@1.16.0
    - @dexto/llm@1.16.0
    - @dexto/registry@1.16.0

## 1.15.0

### Patch Changes

- Updated dependencies [e44ecb3]
    - @dexto/core@1.15.0
    - @dexto/agent-config@1.15.0
    - @dexto/agent-management@1.15.0
    - @dexto/analytics@1.15.0
    - @dexto/client-sdk@1.15.0
    - @dexto/image-local@1.15.0
    - @dexto/image-logger-agent@1.15.0
    - @dexto/server@1.15.0
    - @dexto/storage@1.15.0
    - @dexto/tui@1.15.0
    - @dexto/llm@1.15.0
    - @dexto/registry@1.15.0

## 1.14.6

### Patch Changes

- Updated dependencies [2e03ad2]
    - @dexto/core@1.14.6
    - @dexto/agent-config@1.14.6
    - @dexto/agent-management@1.14.6
    - @dexto/analytics@1.14.6
    - @dexto/client-sdk@1.14.6
    - @dexto/image-local@1.14.6
    - @dexto/image-logger-agent@1.14.6
    - @dexto/server@1.14.6
    - @dexto/storage@1.14.6
    - @dexto/tui@1.14.6
    - @dexto/llm@1.14.6
    - @dexto/registry@1.14.6

## 1.14.5

### Patch Changes

- e17975f: Move `glob` from 12 to 14, `minimatch` from 10 to 11 and `@hono/node-server` from 1.19.17 to 2.1.5, so Dexto's own dependencies no longer carry their published advisories. The APIs Dexto calls are unchanged, and all three support the Node 20 floor Dexto already requires. The lockfile also moves the MCP SDK's `@hono/node-server` to 2.1.5, which its range already allows, so the Docker image and standalone binaries carry one patched copy. The WebUI is still served the same way.
- ce63e57: Build, test and ship the Docker image and standalone binaries with `zod` 4.6.7 and `follow-redirects` 1.16.2 instead of `zod` 4.3.6 and `follow-redirects` 1.16.1, which have published advisories. The declared `zod` range is unchanged, so installs from npm already resolved a patched `zod`; this makes the repository's tests and bundled artifacts match what users get. The cancel-task route now declares its path parameter with `unknown().transform().pipe()` because `z.preprocess` no longer type-checks there.
- Updated dependencies [77101ce]
- Updated dependencies [e17975f]
- Updated dependencies [3f3c456]
- Updated dependencies [7cdf653]
- Updated dependencies [ce63e57]
    - @dexto/core@1.14.5
    - @dexto/server@1.14.5
    - @dexto/image-local@1.14.5
    - @dexto/agent-config@1.14.5
    - @dexto/agent-management@1.14.5
    - @dexto/analytics@1.14.5
    - @dexto/client-sdk@1.14.5
    - @dexto/image-logger-agent@1.14.5
    - @dexto/storage@1.14.5
    - @dexto/tui@1.14.5
    - @dexto/llm@1.14.5
    - @dexto/registry@1.14.5

## 1.14.4

### Patch Changes

- Updated dependencies [3667848]
    - @dexto/core@1.14.4
    - @dexto/agent-config@1.14.4
    - @dexto/agent-management@1.14.4
    - @dexto/analytics@1.14.4
    - @dexto/client-sdk@1.14.4
    - @dexto/image-local@1.14.4
    - @dexto/image-logger-agent@1.14.4
    - @dexto/server@1.14.4
    - @dexto/storage@1.14.4
    - @dexto/tui@1.14.4
    - @dexto/llm@1.14.4
    - @dexto/registry@1.14.4

## 1.14.3

### Patch Changes

- dbb401d: Update dependencies with published security advisories: `hono` 4.13.13, `@hono/node-server` 1.19.17, `tar` 7.5.22, `undici` 7.30.1, `ws` 8.22.0, `nanoid` 5.1.16 and `esbuild` 0.28. The AI SDK packages in `@dexto/core` are pinned to releases that use `@ai-sdk/provider-utils` 3.0.30, because 3.0.31 and later depend on `undici` 5, which has unpatched advisories.

    Telemetry now requires the OpenTelemetry 2.x SDK (`@opentelemetry/core`, `resources` and `sdk-trace-base` 2.12; `sdk-node`, `instrumentation-http` and the trace exporters 0.223; `instrumentation-undici` 0.33). The OpenTelemetry 1.x packages carry the advisories this release fixes, so they are no longer supported. The `dexto` CLI ships these packages itself and needs no action. Hosts that install the optional OpenTelemetry peer dependencies of `@dexto/core` themselves must upgrade them to these versions before enabling telemetry.

- Updated dependencies [f9cea71]
- Updated dependencies [dbb401d]
    - @dexto/core@1.14.3
    - @dexto/server@1.14.3
    - @dexto/client-sdk@1.14.3
    - @dexto/agent-config@1.14.3
    - @dexto/agent-management@1.14.3
    - @dexto/analytics@1.14.3
    - @dexto/image-local@1.14.3
    - @dexto/image-logger-agent@1.14.3
    - @dexto/storage@1.14.3
    - @dexto/tui@1.14.3
    - @dexto/llm@1.14.3
    - @dexto/registry@1.14.3

## 1.14.2

### Patch Changes

- 2424298: Retry a model step once when the reply ends with finish reason "other" and no text, tool calls or usage. If the retry is also empty, fail with "The model ended its reply without answering. Try again." `llm:retrying` now has a `reason` (`transient_error` or `empty_response`) and is sent on session event streams too. The Web UI and TUI drop the reasoning an empty reply streamed so it is not shown twice.
- Updated dependencies [2424298]
    - @dexto/core@1.14.2
    - @dexto/server@1.14.2
    - @dexto/tui@1.14.2
    - @dexto/agent-config@1.14.2
    - @dexto/agent-management@1.14.2
    - @dexto/analytics@1.14.2
    - @dexto/client-sdk@1.14.2
    - @dexto/image-local@1.14.2
    - @dexto/image-logger-agent@1.14.2
    - @dexto/storage@1.14.2
    - @dexto/llm@1.14.2
    - @dexto/registry@1.14.2

## 1.14.1

### Patch Changes

- b60cc45: Restore loading of configured bundled local-agent instruction files through skill_load. Preserve standalone skill precedence and private file metadata while keeping configured files instruction-only.
- Updated dependencies [b60cc45]
- Updated dependencies [de81ae5]
    - @dexto/agent-management@1.14.1
    - @dexto/core@1.14.1
    - @dexto/analytics@1.14.1
    - @dexto/image-local@1.14.1
    - @dexto/image-logger-agent@1.14.1
    - @dexto/server@1.14.1
    - @dexto/tui@1.14.1
    - @dexto/agent-config@1.14.1
    - @dexto/client-sdk@1.14.1
    - @dexto/storage@1.14.1
    - @dexto/llm@1.14.1
    - @dexto/registry@1.14.1

## 1.14.0

### Minor Changes

- d5ebf16: Honor configured permissions across TUI and headless runs, add a shared permissions-mode option and consistent auto-approval aliases, expose correlated approval-required output without interrupting model recovery, and display configured approvals in the TUI.
- 18beacd: Add authenticated Cloud capability sources, search, and describe commands with JSON output and an isolated discovery SDK export. Preserve the platform origin of saved credentials.
- d944eff: Add optional HTTP hosting for standalone MCP aggregation with shared upstream ownership, independent requests and shutdown cleanup. Loopback is open by default; supplied bearer keys enable authentication and other bind addresses require a key or an explicit authentication opt-out.
- a41a258: Add opt-in JSON and JSONL output to `dexto run`, with versioned terminal results and incremental events. Keep text output as the default.

### Patch Changes

- 8a6b0da: Keep the previous agent usable when a replacement fails to start or configure its workspace. Restore its event and approval wiring, retain its active identity and configuration, and preserve the original switch error.
- 4a2bd5e: Return a clear immediate denial when a headless task requests mandatory interactive approval, instead of reporting a missing approval handler. Preserve automatic execution for ordinary tools and allow task recovery after a denied operation.
- e5a2d84: Wait for the local CLI HTTP server to bind before announcing readiness, report port conflicts through normal startup errors, and clean up initialized resources after failures. Add idempotent shutdown that closes HTTP/MCP resources, stops the current agent, and removes owned process listeners.
- a02936b: Repair Docker's production dependency packaging, writable workspace and persisted data location. Forward CLI arguments and termination signals to the agent server, and use the configured PORT for container health checks.
- e1fd31b: Honor strict grouped MCP startup, clean up owned connections on failure and shutdown, and preserve upstream schemas, metadata, prompt arguments and tool results through stable startup bindings.
- c11953a: Prevent competing MCP configuration edits from silently overwriting each other; report a safe busy outcome and retain explicit edit ownership through cleanup.
- 1c6b669: Use private atomic writes for standalone MCP add/remove configuration on POSIX. Successful POSIX edits use mode `0600`, including existing files, and observed leaf symlinks are rejected. Select the actual configuration file when editing; POSIX replacement changes its inode. Windows edits retain existing in-place writes and file ACLs, including their existing partial-write failure limitation. YAML comments and literal credential templates remain preserved.
- cfe5676: Keep MCP chat requests and agent-card discovery aligned with the CLI host's current agent after switches while preserving static server integrations.
- 0a219d4: Clean up owned one-shot MCP connections on SIGINT and SIGTERM and return clear interrupted outcomes while preserving the first signal.
- aed4dd5: Add standalone MCP resource reads and prompt rendering with typed arguments and owned connection cleanup.
- a7c393b: Update the MCP SDK v1 dependency to 1.32.1. HTTP/SSE connections now use upstream origin-restricted redirects: configure the final endpoint URL when a service redirects across origins. Preserve direct SDK tool/resource composition and document stdio buffering and OAuth issuer persistence compatibility.
- 4355688: Fix agent installation failing on an obsolete preference-injection option and allow standalone builds from read-only Node installations. Verify standalone agents in a fresh home with real local filesystem, process and SQLite tools.
- fa07860: Add standalone MCP setup, discovery and explicit tool calls without agent/model setup, with literal configuration templates, JSON outcomes and owned connection cleanup. Allow the existing aggregation gateway to consume an MCP-only configuration file.
- Updated dependencies [d5ebf16]
- Updated dependencies [18beacd]
- Updated dependencies [03a5e93]
- Updated dependencies [eec55be]
- Updated dependencies [cfe5676]
- Updated dependencies [f23f4ee]
- Updated dependencies [4cb931b]
- Updated dependencies [331e59d]
- Updated dependencies [5fd0113]
- Updated dependencies [a7c393b]
- Updated dependencies [45271e7]
- Updated dependencies [f5ee16a]
- Updated dependencies [feaa7aa]
- Updated dependencies [69bfcc3]
- Updated dependencies [cf92822]
    - @dexto/tui@1.14.0
    - @dexto/client-sdk@1.14.0
    - @dexto/server@1.14.0
    - @dexto/core@1.14.0
    - @dexto/agent-config@1.14.0
    - @dexto/agent-management@1.14.0
    - @dexto/analytics@1.14.0
    - @dexto/image-local@1.14.0
    - @dexto/image-logger-agent@1.14.0
    - @dexto/storage@1.14.0
    - @dexto/llm@1.14.0
    - @dexto/registry@1.14.0

## 1.13.5

### Patch Changes

- Updated dependencies [d956e72]
- Updated dependencies [6c70654]
    - @dexto/core@1.13.5
    - @dexto/agent-config@1.13.5
    - @dexto/agent-management@1.13.5
    - @dexto/analytics@1.13.5
    - @dexto/client-sdk@1.13.5
    - @dexto/image-local@1.13.5
    - @dexto/image-logger-agent@1.13.5
    - @dexto/server@1.13.5
    - @dexto/storage@1.13.5
    - @dexto/tui@1.13.5
    - @dexto/llm@1.13.5
    - @dexto/registry@1.13.5

## 1.13.4

### Patch Changes

- Updated dependencies [d7277f2]
    - @dexto/core@1.13.4
    - @dexto/agent-config@1.13.4
    - @dexto/agent-management@1.13.4
    - @dexto/analytics@1.13.4
    - @dexto/client-sdk@1.13.4
    - @dexto/image-local@1.13.4
    - @dexto/image-logger-agent@1.13.4
    - @dexto/server@1.13.4
    - @dexto/storage@1.13.4
    - @dexto/tui@1.13.4
    - @dexto/llm@1.13.4
    - @dexto/registry@1.13.4

## 1.13.3

### Patch Changes

- Updated dependencies [f1086b2]
    - @dexto/core@1.13.3
    - @dexto/agent-config@1.13.3
    - @dexto/agent-management@1.13.3
    - @dexto/analytics@1.13.3
    - @dexto/client-sdk@1.13.3
    - @dexto/image-local@1.13.3
    - @dexto/image-logger-agent@1.13.3
    - @dexto/server@1.13.3
    - @dexto/storage@1.13.3
    - @dexto/tui@1.13.3
    - @dexto/llm@1.13.3
    - @dexto/registry@1.13.3

## 1.13.2

### Patch Changes

- Updated dependencies [8018f83]
    - @dexto/core@1.13.2
    - @dexto/agent-config@1.13.2
    - @dexto/agent-management@1.13.2
    - @dexto/analytics@1.13.2
    - @dexto/client-sdk@1.13.2
    - @dexto/image-local@1.13.2
    - @dexto/image-logger-agent@1.13.2
    - @dexto/server@1.13.2
    - @dexto/storage@1.13.2
    - @dexto/tui@1.13.2
    - @dexto/llm@1.13.2
    - @dexto/registry@1.13.2

## 1.13.1

### Patch Changes

- Updated dependencies [7027137]
- Updated dependencies [10b2d79]
- Updated dependencies [51d1104]
    - @dexto/core@1.13.1
    - @dexto/image-local@1.13.1
    - @dexto/agent-config@1.13.1
    - @dexto/agent-management@1.13.1
    - @dexto/analytics@1.13.1
    - @dexto/client-sdk@1.13.1
    - @dexto/image-logger-agent@1.13.1
    - @dexto/server@1.13.1
    - @dexto/storage@1.13.1
    - @dexto/tui@1.13.1
    - @dexto/llm@1.13.1
    - @dexto/registry@1.13.1

## 1.13.0

### Patch Changes

- Updated dependencies [0ce074d]
    - @dexto/core@1.13.0
    - @dexto/agent-config@1.13.0
    - @dexto/agent-management@1.13.0
    - @dexto/analytics@1.13.0
    - @dexto/client-sdk@1.13.0
    - @dexto/image-local@1.13.0
    - @dexto/image-logger-agent@1.13.0
    - @dexto/server@1.13.0
    - @dexto/storage@1.13.0
    - @dexto/tui@1.13.0
    - @dexto/llm@1.13.0
    - @dexto/registry@1.13.0

## 1.12.1

### Patch Changes

- Updated dependencies [3226ccd]
    - @dexto/llm@1.12.1
    - @dexto/core@1.12.1
    - @dexto/agent-management@1.12.1
    - @dexto/server@1.12.1
    - @dexto/tui@1.12.1
    - @dexto/agent-config@1.12.1
    - @dexto/analytics@1.12.1
    - @dexto/client-sdk@1.12.1
    - @dexto/image-local@1.12.1
    - @dexto/image-logger-agent@1.12.1
    - @dexto/storage@1.12.1
    - @dexto/registry@1.12.1

## 1.12.0

### Patch Changes

- 7cd10b7: Move CLI key management and billing to the canonical Dexto API routes.
- Updated dependencies [ac56fbf]
    - @dexto/registry@1.12.0
    - @dexto/tui@1.12.0
    - @dexto/core@1.12.0
    - @dexto/storage@1.12.0
    - @dexto/llm@1.12.0
    - @dexto/agent-config@1.12.0
    - @dexto/client-sdk@1.12.0
    - @dexto/agent-management@1.12.0
    - @dexto/analytics@1.12.0
    - @dexto/server@1.12.0
    - @dexto/image-local@1.12.0
    - @dexto/image-logger-agent@1.12.0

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
    - @dexto/agent-management@1.11.0
    - @dexto/image-local@1.11.0
    - @dexto/server@1.11.0
    - @dexto/tui@1.11.0
    - @dexto/analytics@1.11.0
    - @dexto/client-sdk@1.11.0
    - @dexto/image-logger-agent@1.11.0
    - @dexto/storage@1.11.0
    - @dexto/llm@1.11.0
    - @dexto/registry@1.11.0

## 1.10.4

### Patch Changes

- Updated dependencies [8d0d2d9]
    - @dexto/core@1.10.4
    - @dexto/agent-config@1.10.4
    - @dexto/agent-management@1.10.4
    - @dexto/analytics@1.10.4
    - @dexto/client-sdk@1.10.4
    - @dexto/image-local@1.10.4
    - @dexto/image-logger-agent@1.10.4
    - @dexto/server@1.10.4
    - @dexto/storage@1.10.4
    - @dexto/tui@1.10.4
    - @dexto/llm@1.10.4
    - @dexto/registry@1.10.4

## 1.10.3

### Patch Changes

- cd4e593: Route user-facing CLI and package documentation links through `cli.dexto.ai`.
- Updated dependencies [cd4e593]
- Updated dependencies [dd77b34]
    - @dexto/agent-management@1.10.3
    - @dexto/core@1.10.3
    - @dexto/tui@1.10.3
    - @dexto/llm@1.10.3
    - @dexto/agent-config@1.10.3
    - @dexto/analytics@1.10.3
    - @dexto/image-local@1.10.3
    - @dexto/image-logger-agent@1.10.3
    - @dexto/server@1.10.3
    - @dexto/client-sdk@1.10.3
    - @dexto/storage@1.10.3
    - @dexto/registry@1.10.3

## 1.10.2

### Patch Changes

- Updated dependencies [69da86f]
    - @dexto/llm@1.10.2
    - @dexto/agent-management@1.10.2
    - @dexto/core@1.10.2
    - @dexto/server@1.10.2
    - @dexto/tui@1.10.2
    - @dexto/analytics@1.10.2
    - @dexto/image-local@1.10.2
    - @dexto/image-logger-agent@1.10.2
    - @dexto/agent-config@1.10.2
    - @dexto/client-sdk@1.10.2
    - @dexto/storage@1.10.2
    - @dexto/registry@1.10.2

## 1.10.1

### Patch Changes

- Updated dependencies [91dd3f1]
- Updated dependencies [e8fa852]
    - @dexto/core@1.10.1
    - @dexto/agent-management@1.10.1
    - @dexto/tui@1.10.1
    - @dexto/agent-config@1.10.1
    - @dexto/analytics@1.10.1
    - @dexto/client-sdk@1.10.1
    - @dexto/image-local@1.10.1
    - @dexto/image-logger-agent@1.10.1
    - @dexto/server@1.10.1
    - @dexto/storage@1.10.1
    - @dexto/llm@1.10.1
    - @dexto/registry@1.10.1

## 1.10.0

### Patch Changes

- Updated dependencies [f700ba1]
    - @dexto/agent-management@1.10.0
    - @dexto/core@1.10.0
    - @dexto/analytics@1.10.0
    - @dexto/image-local@1.10.0
    - @dexto/image-logger-agent@1.10.0
    - @dexto/server@1.10.0
    - @dexto/tui@1.10.0
    - @dexto/agent-config@1.10.0
    - @dexto/client-sdk@1.10.0
    - @dexto/storage@1.10.0
    - @dexto/llm@1.10.0
    - @dexto/registry@1.10.0

## 1.9.8

### Patch Changes

- Updated dependencies [bceff08]
    - @dexto/core@1.9.8
    - @dexto/agent-config@1.9.8
    - @dexto/agent-management@1.9.8
    - @dexto/analytics@1.9.8
    - @dexto/client-sdk@1.9.8
    - @dexto/image-local@1.9.8
    - @dexto/image-logger-agent@1.9.8
    - @dexto/server@1.9.8
    - @dexto/storage@1.9.8
    - @dexto/tui@1.9.8
    - @dexto/llm@1.9.8
    - @dexto/registry@1.9.8

## 1.9.7

### Patch Changes

- Updated dependencies [378fd48]
    - @dexto/core@1.9.7
    - @dexto/agent-config@1.9.7
    - @dexto/agent-management@1.9.7
    - @dexto/analytics@1.9.7
    - @dexto/client-sdk@1.9.7
    - @dexto/image-local@1.9.7
    - @dexto/image-logger-agent@1.9.7
    - @dexto/server@1.9.7
    - @dexto/storage@1.9.7
    - @dexto/tui@1.9.7
    - @dexto/llm@1.9.7
    - @dexto/registry@1.9.7

## 1.9.6

### Patch Changes

- Updated dependencies [c21d575]
    - @dexto/llm@1.9.6
    - @dexto/agent-management@1.9.6
    - @dexto/core@1.9.6
    - @dexto/server@1.9.6
    - @dexto/tui@1.9.6
    - @dexto/analytics@1.9.6
    - @dexto/image-local@1.9.6
    - @dexto/image-logger-agent@1.9.6
    - @dexto/agent-config@1.9.6
    - @dexto/client-sdk@1.9.6
    - @dexto/storage@1.9.6
    - @dexto/registry@1.9.6

## 1.9.5

### Patch Changes

- Updated dependencies [c65884d]
- Updated dependencies [cc1ef74]
    - @dexto/llm@1.9.5
    - @dexto/core@1.9.5
    - @dexto/agent-management@1.9.5
    - @dexto/server@1.9.5
    - @dexto/tui@1.9.5
    - @dexto/agent-config@1.9.5
    - @dexto/analytics@1.9.5
    - @dexto/client-sdk@1.9.5
    - @dexto/image-local@1.9.5
    - @dexto/image-logger-agent@1.9.5
    - @dexto/storage@1.9.5
    - @dexto/registry@1.9.5

## 1.9.4

### Patch Changes

- Updated dependencies [4c76e49]
    - @dexto/core@1.9.4
    - @dexto/agent-config@1.9.4
    - @dexto/agent-management@1.9.4
    - @dexto/analytics@1.9.4
    - @dexto/client-sdk@1.9.4
    - @dexto/image-local@1.9.4
    - @dexto/image-logger-agent@1.9.4
    - @dexto/server@1.9.4
    - @dexto/storage@1.9.4
    - @dexto/tui@1.9.4
    - @dexto/llm@1.9.4
    - @dexto/registry@1.9.4

## 1.9.3

### Patch Changes

- Updated dependencies [469c76f]
    - @dexto/core@1.9.3
    - @dexto/agent-config@1.9.3
    - @dexto/agent-management@1.9.3
    - @dexto/analytics@1.9.3
    - @dexto/client-sdk@1.9.3
    - @dexto/image-local@1.9.3
    - @dexto/image-logger-agent@1.9.3
    - @dexto/server@1.9.3
    - @dexto/storage@1.9.3
    - @dexto/tui@1.9.3
    - @dexto/llm@1.9.3
    - @dexto/registry@1.9.3

## 1.9.2

### Patch Changes

- Updated dependencies [12e9d09]
    - @dexto/core@1.9.2
    - @dexto/agent-config@1.9.2
    - @dexto/agent-management@1.9.2
    - @dexto/analytics@1.9.2
    - @dexto/client-sdk@1.9.2
    - @dexto/image-local@1.9.2
    - @dexto/image-logger-agent@1.9.2
    - @dexto/server@1.9.2
    - @dexto/storage@1.9.2
    - @dexto/tui@1.9.2
    - @dexto/llm@1.9.2
    - @dexto/registry@1.9.2

## 1.9.1

### Patch Changes

- Updated dependencies [95cac59]
- Updated dependencies [023f297]
    - @dexto/core@1.9.1
    - @dexto/llm@1.9.1
    - @dexto/agent-config@1.9.1
    - @dexto/agent-management@1.9.1
    - @dexto/analytics@1.9.1
    - @dexto/client-sdk@1.9.1
    - @dexto/image-local@1.9.1
    - @dexto/image-logger-agent@1.9.1
    - @dexto/server@1.9.1
    - @dexto/storage@1.9.1
    - @dexto/tui@1.9.1
    - @dexto/registry@1.9.1

## 1.9.0

### Minor Changes

- 5500bad: Update hosted Dexto defaults to use the app.dexto.ai domain for login, control-plane requests, and the Nova gateway.

### Patch Changes

- d0a8aa5: Refine agent loop approval, queue, and session persistence behavior.
- Updated dependencies [5500bad]
- Updated dependencies [d0a8aa5]
    - @dexto/core@1.9.0
    - @dexto/llm@1.9.0
    - @dexto/storage@1.9.0
    - @dexto/agent-config@1.9.0
    - @dexto/server@1.9.0
    - @dexto/image-local@1.9.0
    - @dexto/tui@1.9.0
    - @dexto/agent-management@1.9.0
    - @dexto/analytics@1.9.0
    - @dexto/client-sdk@1.9.0
    - @dexto/image-logger-agent@1.9.0
    - @dexto/registry@1.9.0

## 1.8.12

### Patch Changes

- Updated dependencies [da13bd1]
    - @dexto/core@1.8.12
    - @dexto/agent-config@1.8.12
    - @dexto/agent-management@1.8.12
    - @dexto/analytics@1.8.12
    - @dexto/client-sdk@1.8.12
    - @dexto/image-local@1.8.12
    - @dexto/image-logger-agent@1.8.12
    - @dexto/server@1.8.12
    - @dexto/storage@1.8.12
    - @dexto/tui@1.8.12
    - @dexto/llm@1.8.12
    - @dexto/registry@1.8.12

## 1.8.11

### Patch Changes

- Updated dependencies [1704a08]
    - @dexto/core@1.8.11
    - @dexto/agent-config@1.8.11
    - @dexto/agent-management@1.8.11
    - @dexto/analytics@1.8.11
    - @dexto/client-sdk@1.8.11
    - @dexto/image-local@1.8.11
    - @dexto/image-logger-agent@1.8.11
    - @dexto/server@1.8.11
    - @dexto/storage@1.8.11
    - @dexto/tui@1.8.11
    - @dexto/llm@1.8.11
    - @dexto/registry@1.8.11

## 1.8.10

### Patch Changes

- Updated dependencies [e316b08]
    - @dexto/core@1.8.10
    - @dexto/agent-config@1.8.10
    - @dexto/agent-management@1.8.10
    - @dexto/analytics@1.8.10
    - @dexto/client-sdk@1.8.10
    - @dexto/image-local@1.8.10
    - @dexto/image-logger-agent@1.8.10
    - @dexto/server@1.8.10
    - @dexto/storage@1.8.10
    - @dexto/tui@1.8.10
    - @dexto/llm@1.8.10
    - @dexto/registry@1.8.10

## 1.8.9

### Patch Changes

- Updated dependencies [c3bd5fd]
    - @dexto/llm@1.8.9
    - @dexto/agent-management@1.8.9
    - @dexto/core@1.8.9
    - @dexto/server@1.8.9
    - @dexto/tui@1.8.9
    - @dexto/analytics@1.8.9
    - @dexto/image-local@1.8.9
    - @dexto/image-logger-agent@1.8.9
    - @dexto/agent-config@1.8.9
    - @dexto/client-sdk@1.8.9
    - @dexto/storage@1.8.9
    - @dexto/registry@1.8.9

## 1.8.8

### Patch Changes

- Updated dependencies [649b0a2]
    - @dexto/core@1.8.8
    - @dexto/llm@1.8.8
    - @dexto/agent-config@1.8.8
    - @dexto/agent-management@1.8.8
    - @dexto/analytics@1.8.8
    - @dexto/client-sdk@1.8.8
    - @dexto/image-local@1.8.8
    - @dexto/image-logger-agent@1.8.8
    - @dexto/server@1.8.8
    - @dexto/storage@1.8.8
    - @dexto/tui@1.8.8
    - @dexto/registry@1.8.8

## 1.8.7

### Patch Changes

- Updated dependencies [5e2aaea]
    - @dexto/llm@1.8.7
    - @dexto/agent-management@1.8.7
    - @dexto/core@1.8.7
    - @dexto/server@1.8.7
    - @dexto/tui@1.8.7
    - @dexto/analytics@1.8.7
    - @dexto/image-local@1.8.7
    - @dexto/image-logger-agent@1.8.7
    - @dexto/agent-config@1.8.7
    - @dexto/client-sdk@1.8.7
    - @dexto/storage@1.8.7
    - @dexto/registry@1.8.7

## 1.8.6

### Patch Changes

- e55c586: Add hosted trace and span inspection commands for debugging cloud agent runs.
    - @dexto/core@1.8.6
    - @dexto/storage@1.8.6
    - @dexto/llm@1.8.6
    - @dexto/agent-config@1.8.6
    - @dexto/client-sdk@1.8.6
    - @dexto/agent-management@1.8.6
    - @dexto/analytics@1.8.6
    - @dexto/registry@1.8.6
    - @dexto/server@1.8.6
    - @dexto/image-local@1.8.6
    - @dexto/image-logger-agent@1.8.6
    - @dexto/tui@1.8.6

## 1.8.5

### Patch Changes

- Updated dependencies [a4a9d36]
- Updated dependencies [ee05731]
    - @dexto/llm@1.8.5
    - @dexto/core@1.8.5
    - @dexto/agent-management@1.8.5
    - @dexto/server@1.8.5
    - @dexto/tui@1.8.5
    - @dexto/agent-config@1.8.5
    - @dexto/analytics@1.8.5
    - @dexto/client-sdk@1.8.5
    - @dexto/image-local@1.8.5
    - @dexto/image-logger-agent@1.8.5
    - @dexto/storage@1.8.5
    - @dexto/registry@1.8.5

## 1.8.4

### Patch Changes

- Updated dependencies [d29369b]
    - @dexto/core@1.8.4
    - @dexto/agent-config@1.8.4
    - @dexto/agent-management@1.8.4
    - @dexto/analytics@1.8.4
    - @dexto/client-sdk@1.8.4
    - @dexto/image-local@1.8.4
    - @dexto/image-logger-agent@1.8.4
    - @dexto/server@1.8.4
    - @dexto/storage@1.8.4
    - @dexto/tui@1.8.4
    - @dexto/llm@1.8.4
    - @dexto/registry@1.8.4

## 1.8.3

### Patch Changes

- 03e8fa9: Split blocked interactions from LLM response events and update event consumers.
- Updated dependencies [03e8fa9]
    - @dexto/server@1.8.3
    - @dexto/core@1.8.3
    - @dexto/tui@1.8.3
    - @dexto/client-sdk@1.8.3
    - @dexto/agent-config@1.8.3
    - @dexto/agent-management@1.8.3
    - @dexto/analytics@1.8.3
    - @dexto/image-local@1.8.3
    - @dexto/image-logger-agent@1.8.3
    - @dexto/storage@1.8.3
    - @dexto/llm@1.8.3
    - @dexto/registry@1.8.3

## 1.8.2

### Patch Changes

- a93c02b: Add provider auth profiles and ChatGPT Login connect support
- Updated dependencies [a93c02b]
    - @dexto/agent-management@1.8.2
    - @dexto/core@1.8.2
    - @dexto/tui@1.8.2
    - @dexto/analytics@1.8.2
    - @dexto/image-local@1.8.2
    - @dexto/image-logger-agent@1.8.2
    - @dexto/server@1.8.2
    - @dexto/agent-config@1.8.2
    - @dexto/client-sdk@1.8.2
    - @dexto/storage@1.8.2
    - @dexto/llm@1.8.2
    - @dexto/registry@1.8.2

## 1.8.1

### Patch Changes

- a50dd28: Extract shared LLM catalog and reasoning metadata into @dexto/llm, wire core, CLI, TUI, server, and agent-management to consume it, and use OpenAI-compatible Dexto Nova transport semantics.
- Updated dependencies [a50dd28]
    - @dexto/llm@1.8.1
    - @dexto/core@1.8.1
    - @dexto/agent-management@1.8.1
    - @dexto/server@1.8.1
    - @dexto/tui@1.8.1
    - @dexto/agent-config@1.8.1
    - @dexto/analytics@1.8.1
    - @dexto/client-sdk@1.8.1
    - @dexto/image-local@1.8.1
    - @dexto/image-logger-agent@1.8.1
    - @dexto/storage@1.8.1
    - @dexto/registry@1.8.1

## 1.8.0

### Minor Changes

- 241875a: Rebuild runtime storage, skills, workspace-backed tools, and turn execution architecture.

### Patch Changes

- Updated dependencies [241875a]
    - @dexto/agent-config@1.8.0
    - @dexto/agent-management@1.8.0
    - @dexto/analytics@1.8.0
    - @dexto/client-sdk@1.8.0
    - @dexto/core@1.8.0
    - @dexto/image-local@1.8.0
    - @dexto/image-logger-agent@1.8.0
    - @dexto/registry@1.8.0
    - @dexto/server@1.8.0
    - @dexto/storage@1.8.0
    - @dexto/tui@1.8.0

## 1.7.2

### Patch Changes

- 867b718: Keep session history blob references compact for API consumers and avoid rehydrating tool media into later model prompts.
- Updated dependencies [867b718]
    - @dexto/core@1.7.2
    - @dexto/server@1.7.2
    - @dexto/agent-config@1.7.2
    - @dexto/agent-management@1.7.2
    - @dexto/analytics@1.7.2
    - @dexto/client-sdk@1.7.2
    - @dexto/image-local@1.7.2
    - @dexto/image-logger-agent@1.7.2
    - @dexto/storage@1.7.2
    - @dexto/tui@1.7.2
    - @dexto/registry@1.7.2

## 1.7.1

### Patch Changes

- Updated dependencies [d1da676]
- Updated dependencies [3083fc9]
- Updated dependencies [9ad8077]
    - @dexto/core@1.7.1
    - @dexto/agent-config@1.7.1
    - @dexto/agent-management@1.7.1
    - @dexto/analytics@1.7.1
    - @dexto/client-sdk@1.7.1
    - @dexto/image-local@1.7.1
    - @dexto/image-logger-agent@1.7.1
    - @dexto/server@1.7.1
    - @dexto/storage@1.7.1
    - @dexto/tui@1.7.1
    - @dexto/registry@1.7.1

## 1.7.0

### Patch Changes

- Updated dependencies [e447084]
    - @dexto/core@1.7.0
    - @dexto/agent-config@1.7.0
    - @dexto/agent-management@1.7.0
    - @dexto/analytics@1.7.0
    - @dexto/client-sdk@1.7.0
    - @dexto/image-local@1.7.0
    - @dexto/image-logger-agent@1.7.0
    - @dexto/server@1.7.0
    - @dexto/storage@1.7.0
    - @dexto/tui@1.7.0
    - @dexto/registry@1.7.0

## 1.6.27

### Patch Changes

- Updated dependencies [6124420]
- Updated dependencies [b2fa84d]
    - @dexto/core@1.6.27
    - @dexto/agent-config@1.6.27
    - @dexto/agent-management@1.6.27
    - @dexto/analytics@1.6.27
    - @dexto/client-sdk@1.6.27
    - @dexto/image-local@1.6.27
    - @dexto/image-logger-agent@1.6.27
    - @dexto/server@1.6.27
    - @dexto/storage@1.6.27
    - @dexto/tui@1.6.27
    - @dexto/registry@1.6.27

## 1.6.26

### Patch Changes

- f996287: Persist core-owned interaction state with the existing storage layers and update the TUI/CLI call sites for the new async session tool preference APIs.
- ef83053: Add optional host-context plumbing to image and service resolution so hosted runtimes can
  adapt resolved services and runtime config without changing the local agent YAML shape.
- e5b1437: Allow hosts to override telemetry bootstrap during agent startup while preserving the default Node bootstrap path, and add the supporting hosted-telemetry registration seam in core.
- Updated dependencies [f996287]
- Updated dependencies [ef83053]
- Updated dependencies [e5b1437]
- Updated dependencies [0682d85]
- Updated dependencies [b5f04bc]
    - @dexto/core@1.6.26
    - @dexto/tui@1.6.26
    - @dexto/agent-config@1.6.26
    - @dexto/agent-management@1.6.26
    - @dexto/server@1.6.26
    - @dexto/analytics@1.6.26
    - @dexto/client-sdk@1.6.26
    - @dexto/image-local@1.6.26
    - @dexto/image-logger-agent@1.6.26
    - @dexto/storage@1.6.26
    - @dexto/registry@1.6.26

## 1.6.25

### Patch Changes

- 0e00c51: Improve the Ink CLI insufficient-credits experience with an interactive billing recovery flow.

    Users can now open billing directly from the TUI, choose a top-up amount, launch a hosted checkout session, and refresh their balance after payment instead of seeing a raw insufficient-balance exception.

- Updated dependencies [0e00c51]
    - @dexto/tui@1.6.25
    - @dexto/core@1.6.25
    - @dexto/storage@1.6.25
    - @dexto/agent-config@1.6.25
    - @dexto/client-sdk@1.6.25
    - @dexto/agent-management@1.6.25
    - @dexto/analytics@1.6.25
    - @dexto/registry@1.6.25
    - @dexto/server@1.6.25
    - @dexto/image-local@1.6.25
    - @dexto/image-logger-agent@1.6.25

## 1.6.24

### Patch Changes

- Updated dependencies [f2358d9]
    - @dexto/core@1.6.24
    - @dexto/agent-config@1.6.24
    - @dexto/agent-management@1.6.24
    - @dexto/analytics@1.6.24
    - @dexto/client-sdk@1.6.24
    - @dexto/image-local@1.6.24
    - @dexto/image-logger-agent@1.6.24
    - @dexto/server@1.6.24
    - @dexto/storage@1.6.24
    - @dexto/tui@1.6.24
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
    - @dexto/analytics@1.6.23
    - @dexto/core@1.6.23
    - @dexto/server@1.6.23
    - @dexto/tui@1.6.23
    - @dexto/agent-config@1.6.23
    - @dexto/agent-management@1.6.23
    - @dexto/client-sdk@1.6.23
    - @dexto/image-local@1.6.23
    - @dexto/image-logger-agent@1.6.23
    - @dexto/storage@1.6.23
    - @dexto/registry@1.6.23

## 1.6.22

### Patch Changes

- a87712a: Fix session streaming, cancellation, and Dexto auth fallback handling.
- 3bf5549: Add media-aware filesystem reads and resource-backed multimodal handling.

    This expands supported file type capabilities for audio, video, and document inputs, preserves resource references for history and UI rehydration, and updates prompt/session handling to project multimodal content more reliably across core, server, and WebUI flows.

- Updated dependencies [a87712a]
- Updated dependencies [3bf5549]
    - @dexto/agent-management@1.6.22
    - @dexto/server@1.6.22
    - @dexto/core@1.6.22
    - @dexto/image-logger-agent@1.6.22
    - @dexto/agent-config@1.6.22
    - @dexto/image-local@1.6.22
    - @dexto/client-sdk@1.6.22
    - @dexto/analytics@1.6.22
    - @dexto/registry@1.6.22
    - @dexto/storage@1.6.22
    - @dexto/tui@1.6.22

## 1.6.21

### Patch Changes

- 80608eb: Simplify first-run setup and default Dexto to CLI.
- Updated dependencies [f70d03c]
- Updated dependencies [5123a32]
- Updated dependencies [c51501e]
- Updated dependencies [80608eb]
    - @dexto/server@1.6.21
    - @dexto/client-sdk@1.6.21
    - @dexto/agent-management@1.6.21
    - @dexto/analytics@1.6.21
    - @dexto/image-local@1.6.21
    - @dexto/image-logger-agent@1.6.21
    - @dexto/tui@1.6.21
    - @dexto/core@1.6.21
    - @dexto/storage@1.6.21
    - @dexto/agent-config@1.6.21
    - @dexto/registry@1.6.21

## 1.6.20

### Patch Changes

- Updated dependencies [059b3d1]
    - @dexto/server@1.6.20
    - @dexto/agent-management@1.6.20
    - @dexto/client-sdk@1.6.20
    - @dexto/analytics@1.6.20
    - @dexto/image-local@1.6.20
    - @dexto/image-logger-agent@1.6.20
    - @dexto/tui@1.6.20
    - @dexto/core@1.6.20
    - @dexto/storage@1.6.20
    - @dexto/agent-config@1.6.20
    - @dexto/registry@1.6.20

## 1.6.19

### Patch Changes

- aa54df6: Replace browser-facing approval enums with const-list exports and string-union types.
- 015dd4f: Align workspace root resolution across Dexto and Codex, and ensure the CLI always stops the agent if workspace setup fails during startup.
- Updated dependencies [aa54df6]
- Updated dependencies [015dd4f]
    - @dexto/core@1.6.19
    - @dexto/agent-config@1.6.19
    - @dexto/agent-management@1.6.19
    - @dexto/analytics@1.6.19
    - @dexto/client-sdk@1.6.19
    - @dexto/image-local@1.6.19
    - @dexto/image-logger-agent@1.6.19
    - @dexto/server@1.6.19
    - @dexto/storage@1.6.19
    - @dexto/tui@1.6.19
    - @dexto/registry@1.6.19

## 1.6.18

### Patch Changes

- 29bd887: Update create-skill and formalized convention for new skill bundles in workspaces. Updated `dexto init` to initialize with create-skill default.
- 3d4fb3d: Pass explicit usage scope IDs through agent creation, LLM execution, and session load responses.
- Updated dependencies [29bd887]
- Updated dependencies [3d4fb3d]
- Updated dependencies [beb8efa]
    - @dexto/agent-management@1.6.18
    - @dexto/core@1.6.18
    - @dexto/agent-config@1.6.18
    - @dexto/server@1.6.18
    - @dexto/analytics@1.6.18
    - @dexto/image-local@1.6.18
    - @dexto/image-logger-agent@1.6.18
    - @dexto/tui@1.6.18
    - @dexto/client-sdk@1.6.18
    - @dexto/storage@1.6.18
    - @dexto/registry@1.6.18

## 1.6.17

### Patch Changes

- 2b4603a: Add direct cloud-agent chat support to the CLI, including agent selection, shared Ink UI support through a backend adapter layer, and cloud session,
  streaming, approval, and cancel flows. Also align cloud behavior with the local CLI for command availability, approval handling, and context clearing.
- Updated dependencies [2b4603a]
- Updated dependencies [302d1c3]
    - @dexto/server@1.6.17
    - @dexto/tui@1.6.17
    - @dexto/core@1.6.17
    - @dexto/client-sdk@1.6.17
    - @dexto/agent-config@1.6.17
    - @dexto/agent-management@1.6.17
    - @dexto/analytics@1.6.17
    - @dexto/image-local@1.6.17
    - @dexto/image-logger-agent@1.6.17
    - @dexto/storage@1.6.17
    - @dexto/registry@1.6.17

## 1.6.16

### Patch Changes

- 11acdc1: Add codex dependency resolution for ChatGPT login.
- 70c42a6: Add interactive agent creation wizard with multi-step prompts for agent name, system prompt (generated or custom), tool-bundle selection, and editor integration.
- Updated dependencies [11acdc1]
    - @dexto/core@1.6.16
    - @dexto/agent-config@1.6.16
    - @dexto/agent-management@1.6.16
    - @dexto/analytics@1.6.16
    - @dexto/image-local@1.6.16
    - @dexto/image-logger-agent@1.6.16
    - @dexto/server@1.6.16
    - @dexto/storage@1.6.16
    - @dexto/tui@1.6.16
    - @dexto/registry@1.6.16

## 1.6.15

### Patch Changes

- 6a490b0: Added `dexto init` commands for scaffolding AGENTS.md, agents/ and skills/.
- Updated dependencies [6a490b0]
    - @dexto/agent-management@1.6.15
    - @dexto/core@1.6.15
    - @dexto/analytics@1.6.15
    - @dexto/image-local@1.6.15
    - @dexto/image-logger-agent@1.6.15
    - @dexto/server@1.6.15
    - @dexto/tui@1.6.15
    - @dexto/agent-config@1.6.15
    - @dexto/storage@1.6.15
    - @dexto/registry@1.6.15

## 1.6.14

### Patch Changes

- 2095786: Add `list` and `open` subcommands to `dexto deploy`. Update the login default host url.
    - @dexto/core@1.6.14
    - @dexto/storage@1.6.14
    - @dexto/agent-config@1.6.14
    - @dexto/agent-management@1.6.14
    - @dexto/analytics@1.6.14
    - @dexto/registry@1.6.14
    - @dexto/server@1.6.14
    - @dexto/image-local@1.6.14
    - @dexto/image-logger-agent@1.6.14
    - @dexto/tui@1.6.14

## 1.6.13

### Patch Changes

- 663ac8e: Added `dexto deploy` for creating cloud workspaces from any local folder.
- 8ae630a: Adds ChatGPT login via codex so users can reuse their subscriptions.
- 158f718: Add first-class CLI lifecycle commands and finalize uninstall naming.
    - Add `dexto upgrade [version]` for self-upgrade with install-method detection and npm/pnpm/bun -> native migration.
    - Make `dexto uninstall` the CLI self-uninstall command (remove `uninstall-cli` command exposure).
    - Keep agent lifecycle under `dexto agents ...` and add `dexto agent ...` alias for singular usage.
    - Improve update notifications to point to `dexto upgrade` and source latest version from GitHub Releases.

- Updated dependencies [663ac8e]
- Updated dependencies [8ae630a]
    - @dexto/agent-management@1.6.13
    - @dexto/server@1.6.13
    - @dexto/core@1.6.13
    - @dexto/tui@1.6.13
    - @dexto/analytics@1.6.13
    - @dexto/image-local@1.6.13
    - @dexto/image-logger-agent@1.6.13
    - @dexto/agent-config@1.6.13
    - @dexto/storage@1.6.13
    - @dexto/registry@1.6.13

## 1.6.12

### Patch Changes

- 3cc360f: Route CLI usage summary (`dexto billing status` and setup usage checks) to platform account API endpoints under `/api/account/*` instead of gateway-owned usage routes.
    - @dexto/core@1.6.12
    - @dexto/storage@1.6.12
    - @dexto/agent-config@1.6.12
    - @dexto/agent-management@1.6.12
    - @dexto/analytics@1.6.12
    - @dexto/registry@1.6.12
    - @dexto/server@1.6.12
    - @dexto/image-local@1.6.12
    - @dexto/image-logger-agent@1.6.12
    - @dexto/tui@1.6.12

## 1.6.11

### Patch Changes

- a48010a: Move CLI device-auth and API-key control-plane calls from gateway-owned routes to the platform `/api` routes.
    - @dexto/core@1.6.11
    - @dexto/storage@1.6.11
    - @dexto/agent-config@1.6.11
    - @dexto/agent-management@1.6.11
    - @dexto/analytics@1.6.11
    - @dexto/registry@1.6.11
    - @dexto/server@1.6.11
    - @dexto/image-local@1.6.11
    - @dexto/image-logger-agent@1.6.11
    - @dexto/tui@1.6.11

## 1.6.10

### Patch Changes

- b4ef63f: Fix repeated "agent config updates available" prompts for single-file agents
    - @dexto/core@1.6.10
    - @dexto/storage@1.6.10
    - @dexto/agent-config@1.6.10
    - @dexto/agent-management@1.6.10
    - @dexto/analytics@1.6.10
    - @dexto/registry@1.6.10
    - @dexto/server@1.6.10
    - @dexto/image-local@1.6.10
    - @dexto/image-logger-agent@1.6.10
    - @dexto/tui@1.6.10

## 1.6.9

### Patch Changes

- 23b7775: Refactor the CLI entrypoint into smaller command/mode modules while preserving lazy loading for startup paths.
    - Split runtime command registration into per-command modules (`run`, `session`, `search`, `auth`, `billing`) with shared registration context.
    - Extract main mode execution into `cli/modes/*` and dynamically import mode dispatch from `index-main.ts`.
    - Keep `index-main.ts` focused on orchestration, reducing merge-conflict surface and improving maintainability.

    Local benchmark medians (`/usr/bin/time -l`, with `DEXTO_DISABLE_ANALYTICS=1` and `DEXTO_DISABLE_VERSION_CHECK=1`) versus the pre-refactor baseline:
    - `dexto --help`: ~3.3% faster, ~1.5% lower RSS
    - `dexto --version`: comparable speed, ~3.6% lower RSS
    - `dexto auth status`: comparable speed, ~2.4% lower RSS

- b4e31be: Reduce CLI startup overhead by lazily loading command/runtime modules and deferring analytics/version-check setup until commands execute.

    In local measurements (`/usr/bin/time -l`, with analytics/version checks disabled), this improved startup/resource usage versus the original baseline by approximately:
    - `dexto --help`: 27.5% faster, 21.8% lower RSS
    - `dexto --version`: 36.9% faster, 22.8% lower RSS
    - `dexto session list` (minimal no-MCP agent): 16.2% faster, 17.4% lower RSS

- 6604f90: Improve CLI auth in headless and remote environments by adding device code login, automatic browser-to-device fallback, and interactive `/login` + `/logout` parity updates.
- cc5e440: Add a new headless `dexto run <prompt>` command for one-off, non-interactive tasks.

    `dexto run` defaults to non-interactive execution (auto-approve + no elicitation), prints a compact run transcript to `stderr` (including tool/MCP lifecycle updates), and writes only the final assistant response to `stdout` for piping and automation.

- 1025ea7: Add session forking with visible lineage across core, API, and CLI UX:
    - Add `forkSession(parentSessionId)` in core and expose `POST /api/sessions/:sessionId/fork`.
    - Persist child lineage via `parentSessionId` and clone persisted message history.
    - Generate forked session titles as `Fork: ...` (from parent title or parent ID fallback).
    - Surface fork lineage in `/resume` and `dexto session list`, and add a new interactive `/fork` command.

- Updated dependencies [dfbabfc]
- Updated dependencies [1025ea7]
    - @dexto/image-logger-agent@1.6.9
    - @dexto/agent-management@1.6.9
    - @dexto/server@1.6.9
    - @dexto/core@1.6.9
    - @dexto/tui@1.6.9
    - @dexto/analytics@1.6.9
    - @dexto/image-local@1.6.9
    - @dexto/agent-config@1.6.9
    - @dexto/storage@1.6.9
    - @dexto/registry@1.6.9

## 1.6.8

### Patch Changes

- 35051d2: Improve standalone binary release reliability across platforms by hardening SEA runtime packaging and extraction in the build/release workflows.
    - @dexto/core@1.6.8
    - @dexto/storage@1.6.8
    - @dexto/agent-config@1.6.8
    - @dexto/agent-management@1.6.8
    - @dexto/analytics@1.6.8
    - @dexto/registry@1.6.8
    - @dexto/server@1.6.8
    - @dexto/image-local@1.6.8
    - @dexto/image-logger-agent@1.6.8
    - @dexto/tui@1.6.8

## 1.6.7

### Patch Changes

- 785978b: Fix upload standalone bianries release tag finding logic
- Updated dependencies [785978b]
    - @dexto/agent-config@1.6.7
    - @dexto/agent-management@1.6.7
    - @dexto/analytics@1.6.7
    - @dexto/core@1.6.7
    - @dexto/image-local@1.6.7
    - @dexto/image-logger-agent@1.6.7
    - @dexto/registry@1.6.7
    - @dexto/server@1.6.7
    - @dexto/storage@1.6.7
    - @dexto/tui@1.6.7

## 1.6.6

### Patch Changes

- 7e2bcd2: fix windows escape sequence
- Updated dependencies [7e2bcd2]
    - @dexto/agent-config@1.6.6
    - @dexto/agent-management@1.6.6
    - @dexto/analytics@1.6.6
    - @dexto/core@1.6.6
    - @dexto/image-local@1.6.6
    - @dexto/image-logger-agent@1.6.6
    - @dexto/registry@1.6.6
    - @dexto/server@1.6.6
    - @dexto/storage@1.6.6
    - @dexto/tui@1.6.6

## 1.6.5

### Patch Changes

- 60aab0e: Fix windows build for binary distribution
- 19a4983: Update scripts to remove single quotes for windows compat
- Updated dependencies [60aab0e]
- Updated dependencies [19a4983]
    - @dexto/agent-config@1.6.5
    - @dexto/agent-management@1.6.5
    - @dexto/analytics@1.6.5
    - @dexto/core@1.6.5
    - @dexto/image-local@1.6.5
    - @dexto/image-logger-agent@1.6.5
    - @dexto/registry@1.6.5
    - @dexto/server@1.6.5
    - @dexto/storage@1.6.5
    - @dexto/tui@1.6.5

## 1.6.4

### Patch Changes

- 7cb9082: Bump to test binary distribution
- Updated dependencies [7cb9082]
    - @dexto/agent-config@1.6.4
    - @dexto/agent-management@1.6.4
    - @dexto/analytics@1.6.4
    - @dexto/core@1.6.4
    - @dexto/image-local@1.6.4
    - @dexto/image-logger-agent@1.6.4
    - @dexto/registry@1.6.4
    - @dexto/server@1.6.4
    - @dexto/storage@1.6.4
    - @dexto/tui@1.6.4

## 1.6.3

### Patch Changes

- 991739a: - Add a GitHub Actions workflow to build and upload standalone CLI binaries to existing `dexto@*` releases.
    - Add `scripts/build-standalone-binaries.sh` to compile multi-platform Bun executables, package runtime `dist/` assets, and generate SHA-256 checksums.
    - Improve standalone binary runtime bootstrapping by auto-setting `DEXTO_PACKAGE_ROOT` from the executable directory and extending WebUI asset resolution fallback paths.
- Updated dependencies [991739a]
    - @dexto/image-local@1.6.3
    - @dexto/image-logger-agent@1.6.3
    - @dexto/server@1.6.3
    - @dexto/core@1.6.3
    - @dexto/storage@1.6.3
    - @dexto/agent-config@1.6.3
    - @dexto/agent-management@1.6.3
    - @dexto/analytics@1.6.3
    - @dexto/registry@1.6.3
    - @dexto/tui@1.6.3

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

- feef3b3: Fix Ink CLI `/login` flow and add interactive `/logout`.
- 1b3a411: Migrate ink-cli stuff to separate TUI package
- 7b2c395: Added skill creation and management tools.
- 30f2840: Add bypass permissions feature
- Updated dependencies [669f16e]
- Updated dependencies [5e6383d]
- Updated dependencies [1b3a411]
- Updated dependencies [7b2c395]
    - @dexto/analytics@1.6.2
    - @dexto/agent-management@1.6.2
    - @dexto/server@1.6.2
    - @dexto/core@1.6.2
    - @dexto/tui@1.6.2
    - @dexto/agent-config@1.6.2
    - @dexto/image-local@1.6.2
    - @dexto/image-logger-agent@1.6.2
    - @dexto/storage@1.6.2
    - @dexto/registry@1.6.2

## 1.6.1

### Patch Changes

- f039e9f: Enhanced session exit statistics and token usage reporting:
    - Updated exit message to "Exiting Dexto CLI. Goodbye!" (was "Exiting AI CLI. Goodbye!")
    - Enhanced token usage display with explicit labels ("Input tokens", "Output tokens", "Total tokens" instead of just "Input", "Output", "Total")
    - Show all token types even when 0 (reasoning tokens, cache read tokens, cache write tokens)
    - Simplified color scheme for consistency (all token types in gray)
    - Display cache savings percentage when prompt caching is used

- 526d906: - Add a `/sounds` overlay to preview and select notification sounds (startup/approval/completion), including custom files from `~/.dexto/sounds/`.
    - Play an optional startup sound when the interactive CLI launches.
    - Add preferences to select per-event sound files via paths relative to `~/.dexto/sounds` (`sounds.*SoundFile`).
- 112dadf: - CLI/TUI: cleaner overlays (selectors, approvals, elicitation) with consistent sizing to reduce flicker on small terminals.
    - Tools: richer pre-approval previews (files/diffs, bash commands, plans) and clearer tool output formatting in message history.
    - Filesystem approvals: directory access checks now handle symlinks/realpaths consistently so approved directories actually work (e.g. `/tmp` on macOS).
    - ask_user: wizard-style elicitation flow with a deterministic schema contract (field `title`/`description` + `x-dexto.stepLabel`).
    - Reliability & build: deterministic `http_request` tests (no network) and faster builds by separating JS bundling from DTS generation.
- Updated dependencies [03d4564]
- Updated dependencies [526d906]
- Updated dependencies [112dadf]
    - @dexto/agent-management@1.6.1
    - @dexto/server@1.6.1
    - @dexto/core@1.6.1
    - @dexto/image-logger-agent@1.6.1
    - @dexto/agent-config@1.6.1
    - @dexto/image-local@1.6.1
    - @dexto/analytics@1.6.1
    - @dexto/registry@1.6.1
    - @dexto/storage@1.6.1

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
    - @dexto/agent-management@1.6.0
    - @dexto/agent-config@1.6.0
    - @dexto/core@1.6.0
    - @dexto/image-logger-agent@1.6.0
    - @dexto/image-local@1.6.0
    - @dexto/analytics@1.6.0
    - @dexto/registry@1.6.0
    - @dexto/storage@1.6.0
    - @dexto/server@1.6.0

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
- ef90f6f: - Fix resource path display and suggestion logic in CLI to correctly handle filesystem URIs.
    - Refine resource references to prioritize project-relative paths (e.g., `@src/main.ts`) over filenames to avoid ambiguity.
    - Improve resource discoverability by implementing directory exclusions (`node_modules`, `.git`, `.turbo`, etc.) in `FileSystemResourceHandler`.
    - Refine exclusion logic to ensure project files with names similar to ignored directories are not incorrectly skipped.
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
    - @dexto/agent-management@1.5.8
    - @dexto/core@1.5.8
    - @dexto/server@1.5.8
    - @dexto/analytics@1.5.8
    - @dexto/image-local@1.5.8
    - @dexto/registry@1.5.8

## 1.5.7

### Patch Changes

- 43aaa9b: Implement useGitBranch hook to retrieve current git branch name and integrate it into AlternateBufferCLI and StaticCLI components.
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
- 2e27f98: Align readme languages options
- eb71ec9: Updated LLM fallback handling in subagent spawn tool. Spawn tool now checks for any LLM-errors and falls back to parent's active runtime config - accounts for model switching during session runtime.
- 1960235: Add GLM and Minimax to Dexto gateway and onboarding. Split agent logging per session. Persist /model overrides per session. Other bug fixes for message filtering.
- 3fa6851: Update README for all languages
- 9bb41b4: Fix Escape key getting stuck during tool approval prompts. Previously, pressing Escape while a tool approval was showing would trigger the global "Interrupted" message but leave the approval UI visible and the tool stuck in "Waiting..." state. Now Escape properly cancels the approval and finalizes the tool with a "Cancelled" status.
- 1357b2c: Harden dexto auth enabled checks.
- Updated dependencies [7de0cbe]
- Updated dependencies [c4ae9e7]
- Updated dependencies [a2c7092]
- Updated dependencies [1e0ac05]
- Updated dependencies [ee3f1f8]
- Updated dependencies [eb71ec9]
- Updated dependencies [1960235]
    - @dexto/agent-management@1.5.7
    - @dexto/server@1.5.7
    - @dexto/core@1.5.7
    - @dexto/image-local@1.5.7
    - @dexto/analytics@1.5.7
    - @dexto/registry@1.5.7

## 1.5.6

### Patch Changes

- b805d2a: Add support for package version check and prompt user to update. Added `sync-agents` command and auto-prompt on startup for user to update agent configs. Updated docs for installation and ink-cli slash commands.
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
    - @dexto/agent-management@1.5.6
    - @dexto/image-local@1.5.6
    - @dexto/analytics@1.5.6
    - @dexto/registry@1.5.6
    - @dexto/server@1.5.6
    - @dexto/core@1.5.6

## 1.5.5

### Patch Changes

- 9ab3eac: Added todo tools.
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
- Updated dependencies [9ab3eac]
- Updated dependencies [63fa083]
- Updated dependencies [6df3ca9]
    - @dexto/image-local@1.5.5
    - @dexto/core@1.5.5
    - @dexto/registry@1.5.5
    - @dexto/server@1.5.5
    - @dexto/agent-management@1.5.5
    - @dexto/analytics@1.5.5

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
- Updated dependencies [0016cd3]
- Updated dependencies [499b890]
- Updated dependencies [aa2c9a0]
    - @dexto/core@1.5.4
    - @dexto/analytics@1.5.4
    - @dexto/agent-management@1.5.4
    - @dexto/image-local@1.5.4
    - @dexto/server@1.5.4
    - @dexto/registry@1.5.4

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

- Updated dependencies [4f00295]
- Updated dependencies [69c944c]
    - @dexto/agent-management@1.5.3
    - @dexto/image-local@1.5.3
    - @dexto/core@1.5.3
    - @dexto/server@1.5.3
    - @dexto/analytics@1.5.3
    - @dexto/registry@1.5.3

## 1.5.2

### Patch Changes

- 8a85ea4: Fix maxsteps in agent loop causing early termination
- 527f3f9: Fixes for interactive CLI
- Updated dependencies [91acb03]
- Updated dependencies [8a85ea4]
- Updated dependencies [527f3f9]
    - @dexto/agent-management@1.5.2
    - @dexto/core@1.5.2
    - @dexto/analytics@1.5.2
    - @dexto/server@1.5.2
    - @dexto/image-local@1.5.2
    - @dexto/registry@1.5.2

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
- Updated dependencies [a25d3ee]
- Updated dependencies [bfcc7b1]
- Updated dependencies [4aabdb7]
    - @dexto/agent-management@1.5.1
    - @dexto/core@1.5.1
    - @dexto/server@1.5.1
    - @dexto/analytics@1.5.1
    - @dexto/image-local@1.5.1
    - @dexto/registry@1.5.1

## 1.5.0

### Minor Changes

- e7722e5: Minor version bump for new release with bundler, custom tool pkgs, etc.

### Patch Changes

- abfe5ce: Update and standardize analytics for CLI and web UI
- ee12727: Added support for node-llama (llama.cpp) for local GGUF models. Added Ollama as first-class provider. Updated onboarding/setup flow.
- 1e7e974: Added image bundler, @dexto/image-local and moved tool services outside core. Added registry providers to select core services.
- 4c05310: Improve local model/GGUF model support, bash permission fixes in TUI, and add local/ollama switching/deleting support in web UI
- 5fa79fa: Renamed compression to compaction, added context-awareness to hono, updated cli tool display formatting and added integration test for image-local.
- ef40e60: Upgrades package versions and related changes to MCP SDK. CLI colors improved and token streaming added to status bar.

    Security: Resolve all Dependabot security vulnerabilities. Updated @modelcontextprotocol/sdk to 1.25.2, esbuild to 0.25.0, langchain to 0.3.37, and @langchain/core to 0.3.80. Added pnpm overrides for indirect vulnerabilities (preact@10.27.3, qs@6.14.1, jws@3.2.3, mdast-util-to-hast@13.2.1). Fixed type errors from MCP SDK breaking changes.

- 436a900: Add support for openrouter, bedrock, glama, vertex ai, fix model switching issues and new model experience for each
- Updated dependencies [abfe5ce]
- Updated dependencies [ee12727]
- Updated dependencies [1e7e974]
- Updated dependencies [4c05310]
- Updated dependencies [5fa79fa]
- Updated dependencies [263fcc6]
- Updated dependencies [ef40e60]
- Updated dependencies [e714418]
- Updated dependencies [e7722e5]
- Updated dependencies [7d5ab19]
- Updated dependencies [436a900]
    - @dexto/analytics@1.5.0
    - @dexto/agent-management@1.5.0
    - @dexto/server@1.5.0
    - @dexto/core@1.5.0
    - @dexto/image-local@1.5.0
    - @dexto/registry@1.5.0

## 1.4.0

### Minor Changes

- f73a519: Revamp CLI. Breaking change to DextoAgent.generate() and stream() apis and hono message APIs, so new minor version. Other fixes for logs, web UI related to message streaming/generating

### Patch Changes

- a293c1a: Moved discord and telegram from CLI to examples.
- 7a64414: Updated agent-management to use AgentManager instead of AgentOrchestrator.
- 3cdce89: Revamp CLI for coding agent, add new events, improve mcp management, custom models, minor UI changes, prompt management
- d640e40: Remove LLM services, tokenizers, just stick with vercel, remove 'router' from schema and all types and docs
- 6f5627d: - Approval timeouts are now optional, defaulting to no timeout (infinite wait)
    - Tool call history now includes success/failure status tracking
- 6e6a3e7: Fix message typings to use proper discriminated unions in core and webui
- c54760f: Revamp context management layer - add partial stream cancellation, message queueing, context compression with LLM, MCP UI support and gaming agent. New APIs and UI changes for these things
- 3b4b919: Fixed Ink CLI bugs and updated state management system.
- Updated dependencies [bd5c097]
- Updated dependencies [7a64414]
- Updated dependencies [3cdce89]
- Updated dependencies [d640e40]
- Updated dependencies [6f5627d]
- Updated dependencies [6e6a3e7]
- Updated dependencies [f73a519]
- Updated dependencies [c54760f]
- Updated dependencies [ab47df8]
- Updated dependencies [3b4b919]
    - @dexto/core@1.4.0
    - @dexto/agent-management@1.4.0
    - @dexto/server@1.4.0
    - @dexto/registry@1.4.0
    - @dexto/analytics@1.4.0

## 1.3.0

### Minor Changes

- eb266af: Migrate WebUI from next-js to vite. Fix any typing in web UI. Improve types in core. minor renames in event schemas

### Patch Changes

- e2f770b: Add changeset for updated schema defaults and updated docs.
- 306f5de: Fix cursor navigation in CLI input. Users can now use left/right arrow keys, Home/End keys to navigate within the input text. Fixed by replacing CustomInput with CustomTextInput which uses ink-text-input with built-in cursor support.
- 6886db4: Add workflow builder/n8n agent and product analysis/posthog agent
- 66ce8c2: Added changeset for ink-cli upgrades and metadata patch in webui
- f843b62: Change otel and storage deps to peer dependencies with dynamic imports to reduce bloat
- Updated dependencies [e2f770b]
- Updated dependencies [f843b62]
- Updated dependencies [eb266af]
    - @dexto/core@1.3.0
    - @dexto/server@1.3.0
    - @dexto/agent-management@1.3.0
    - @dexto/analytics@1.3.0

## 1.2.6

### Patch Changes

- 7feb030: Update memory and prompt configs, fix agent install bug
- Updated dependencies [7feb030]
    - @dexto/server@1.2.6
    - @dexto/core@1.2.6
    - @dexto/agent-management@1.2.6
    - @dexto/analytics@1.2.6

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

- 1a20506: update source context usage to also go through preferences + registry flow. added dexto_dev_mode flag for maintainers
- 7bca27d: Added changeset for new react ink based CLI.
- 8f373cc: Migrate server API to Hono framework with feature flag
    - Migrated Express server to Hono with OpenAPI schema generation
    - Added DEXTO_USE_HONO environment variable flag (default: false for backward compatibility)
    - Fixed WebSocket test isolation by adding sessionId filtering
    - Fixed logger context to pass structured objects instead of stringified JSON
    - Fixed CI workflow for OpenAPI docs synchronization
    - Updated documentation links and fixed broken API references

- a35a256: Migrate from WebSocket to Server-Sent Events (SSE) for real-time streaming
    - Replace WebSocket with SSE for message streaming via new `/api/message-stream` endpoint
    - Refactor approval system from event-based providers to simpler handler pattern
    - Add new APIs for session approval
    - Move session title generation to a separate API
    - Add `ApprovalCoordinator` for multi-client SSE routing with sessionId mapping
    - Add stream and generate methods to DextoAgent and integ tests for itq=

- cc49f06: Added comprehensive support for A2A protocol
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

- 5a26bdf: Update hono server to chain apis to keep type info, update client sdk to be fully typed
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
- Updated dependencies [cc49f06]
- Updated dependencies [a154ae0]
- Updated dependencies [5a26bdf]
- Updated dependencies [ac649fd]
    - @dexto/agent-management@1.2.5
    - @dexto/server@1.2.5
    - @dexto/core@1.2.5
    - @dexto/analytics@1.2.5

## 1.2.4

### Patch Changes

- cd706e7: bump up version after fixing node-machine-id
- Updated dependencies [cd706e7]
    - @dexto/analytics@1.2.4
    - @dexto/core@1.2.4

## 1.2.3

### Patch Changes

- 5d6ae73: Bump up version to fix bugs
- Updated dependencies [5d6ae73]
    - @dexto/analytics@1.2.3
    - @dexto/core@1.2.3

## 1.2.2

### Patch Changes

- 8b96b63: Add posthog analytics package and add to web ui
- Updated dependencies [8b96b63]
    - @dexto/analytics@1.2.2
    - @dexto/core@1.2.2

## 1.2.1

### Patch Changes

- 9a26447: Fix starter prompts
    - @dexto/core@1.2.1

## 1.2.0

### Minor Changes

- 1e25f91: Update web UI to be default, fix port bugs, update docs

### Patch Changes

- 4a191d2: Update agents
- a27ddf0: Add OTEL telemetry to trace agent execution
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

- c6594d9: Add changeset for updated readme and docs.
- 3f99854: Update docs, update agents to use newer LLMs, update readmes
- 930a4ca: Fixes in UI, docs and agents
- 2940fbf: Add changeset for playground ui updates
- 930d75a: Add mcp server restart feature and button in webUI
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

- c40b675: - Updated toolResult sanitization flow
    - Added support for video rendering to WebUI
- 015100c: Added new memory manager for creating, storing and managing memories.
    - FileContributor has a new memories contributor for loading memories into SystemPrompt.
- 2b81734: Updated WebUI for MCP connection flow and other minor updates
- 5cc6933: Fixes for prompts/resource management, UI improvements, custom slash command support, add support for embedded/linked resources, proper argument handling for prompts
- 40f89f5: Add New Agent buttons, form editor, new APIs, Dexto class
- 3a24d08: Add claude haiku 4.5 support
- 0558564: Several enhancement have been made to the WebUI to improve UI/UX
    - Minor fixes to styling for AgentSelector and MCP Registry
    - Sessions Panel updated UI & list ordering
    - Sessions Panel updated page routing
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
- 0a5636c: Added a new Approval System and support MCP Elicitations
- 35d48c5: Add chat summary generation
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

- 0f4d181: Add skip setup flag
    - @dexto/core@1.1.10

## 1.1.9

### Patch Changes

- 27778ba: Add claude 4.5 sonnet and make it default
- Updated dependencies [27778ba]
    - @dexto/core@1.1.9

## 1.1.8

### Patch Changes

- 35d82cc: Add github agent and update registry
- d79d358: Add agent toggle functionality to webui
- d79d358: Add new functions for agent management to DextoAgent()
- Updated dependencies [d79d358]
    - @dexto/core@1.1.8

## 1.1.7

### Patch Changes

- 4216e79: Add auto approve flag
    - @dexto/core@1.1.7

## 1.1.6

### Patch Changes

- e6d029c: Update logos and fix build
    - @dexto/core@1.1.6

## 1.1.5

### Patch Changes

- 11cbec0: Update READMEs and docs
- dca7985: Simplify CLI session management with -c/-r flags and streamlined session commands
    - Add -c/--continue flag to resume most recent session
    - Add -r/--resume <sessionId> flag to resume specific session
    - Remove redundant session commands (new, switch, current)
    - Update default behavior to create new sessions
    - Simplify help text and command descriptions

- 9d7541c: Add posthog telemetry
- Updated dependencies [e2bd0ce]
- Updated dependencies [11cbec0]
- Updated dependencies [795c7f1]
- Updated dependencies [9d7541c]
    - @dexto/core@1.1.5

## 1.1.4

### Patch Changes

- de49328: Update dependencies
- 2fccffd: Migrating to monorepo
- Updated dependencies [2fccffd]
    - @dexto/core@1.1.4

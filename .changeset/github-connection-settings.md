---
'dexto': patch
'@dexto/agent-management': patch
---

Add `dexto connections github-settings get` and `set` to show and change a GitHub connection's settings (push and open pull requests as Dexto, merged-PR reviews, dispatchable workflows) over `dexto_connection_get` and `dexto_github_settings_set`, with `--json` and `--dry-run` (DEXTO-4514). The CLI can now ask for the `connections:write` sign-in permission these changes need.

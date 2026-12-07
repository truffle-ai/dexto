---
'@dexto/agent-management': patch
'dexto': patch
---

Add `dexto chat approvals`, `dexto chat approve` and `dexto chat deny`: list the approvals one of your own cloud chats is waiting on and answer an answerable one, with `--yes` once your person agrees. The CLI sign-in now asks for `approvals:read` and `approvals:write` (DEXTO-5432).

---
'dexto': patch
---

`dexto chat history` works on cloud chats, takes `--json`, and no longer starts a local agent or syncs Skills for one. `chat history <id>` reads every message of a cloud chat, oldest first. Add `--local` for a chat on this machine, as with `chat list --local`. A chat id the chosen side doesn't have fails with `not_found` (exit 5) and the command for the other side. `chat history` now needs a chat id.

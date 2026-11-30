---
'dexto': minor
'@dexto/agent-management': patch
---

`dexto projects update` takes `--repository` (start the Project's new chats from that GitHub repository's Environment), `--slot-cap` (how many of its chats work at once, 1-12) and `--handle`; `dexto projects create` takes `--repository` and says the handle the Project got. A repository is a billed call: it needs `computers:write` and `--yes`. `dexto login --device` now says when its code expires, and an expired code fails with `dexto login --device` as its fix in plain and JSON output too.

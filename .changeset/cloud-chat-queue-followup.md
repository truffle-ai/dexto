---
'dexto': patch
---

`dexto chat queue edit` refuses a blank message before it calls Dexto or shows a `--dry-run` call, and a follow-up a turn already took now points at `dexto chat queue list` instead of `dexto chat cancel`, which could stop a newer turn.

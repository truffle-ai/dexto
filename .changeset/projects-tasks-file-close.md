---
'dexto': patch
---

`dexto projects tasks file` files a task on a Project by where your own tools track it (`--ref`, such as a Linear issue key) with `--title` and optional `--description`; filing the same ref again updates its open task instead of adding one. `dexto projects tasks close` cancels an open task with a `--reason` posted on it; a shipped task is refused. Both need the `projects:write` permission, and `--dry-run` shows the call without making it.

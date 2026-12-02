---
'dexto': patch
---

`dexto projects tasks list`, `get` and `ask` read a Project's task board and ask you a question on one of its open tasks, over your own sign-in (`dexto login --device` for scripts). `ask` takes `--question`, 2 to 6 `--option`, and optional `--recommended`, `--context`, `--group`, `--section` and `--request-id`; the same request id returns the same ask, and `--dry-run` shows the call. Read the answer with `projects tasks get`.

---
'@dexto/core': patch
---

`@blob:` references in text expand only for a whole id. Text such as `@blob:artifact` no longer matches its leading hex letters (`blob:a`), so it stays plain text instead of causing a failed resource read and an ERROR log on every LLM step.

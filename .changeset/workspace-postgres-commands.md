---
'dexto': minor
'@dexto/agent-management': patch
---

Add `dexto workspace postgres create <name>`, `migrate <resource_id> <migration_id> <file|->` and `grant <resource_id> <function_id> --access read|write`. They call `dexto_postgres_create`, `dexto_postgres_migrate` and `dexto_postgres_grant`, need `data_resources:write` (now a scope the CLI can ask for), ask first and take `--yes`, `--dry-run` and `--json`.

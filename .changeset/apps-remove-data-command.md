---
'dexto': minor
---

Add `dexto apps remove-data <app_id> --confirm-app-id <app_id>` to permanently remove an uninstalled App's retained data. It removes only the install and authority revision from `dexto apps uninstalled` that the person reviewed (`--install-id` and `--authority-revision`, required with `--yes`), asks first (or takes `--yes`), offers `--dry-run`, and needs `apps:read` and `apps:write`.

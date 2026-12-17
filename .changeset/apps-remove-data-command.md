---
'dexto': minor
---

Add `dexto apps remove-data <app_id> --confirm-app-id <app_id>` to permanently remove an uninstalled App's retained data. It looks up the install and authority revision from `dexto apps uninstalled` (pin them with `--install-id` and `--authority-revision`), asks first (or takes `--yes`), offers `--dry-run`, and needs `apps:read` and `apps:write`.

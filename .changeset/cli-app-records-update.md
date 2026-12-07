---
'dexto': minor
---

Add `dexto apps records update <ref>` to replace one shared App record you can edit, checked against `--expected-version` (a newer record fails as a conflict). It asks first (`--yes` when nobody can be asked) and picks and prints a `requestId` when `--request-id` isn't given, so a retry never edits twice.

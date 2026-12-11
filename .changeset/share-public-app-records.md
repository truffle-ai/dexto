---
'dexto': major
---

**Breaking: `dexto workspace share public` and `unshare-public` name the kind first** (DEXTO-6058), like the other `workspace share` commands, and now also turn an App record's public link on and off.

- A Drive file: `dexto workspace share public drive FILE_ID` (was `public FILE_ID`); `unshare-public drive FILE_ID` likewise. A command with only the file id now exits 2 with the usage.
- An App record in a public collection: `dexto workspace share public app ARTIFACT_ID --app artifacts --collection artifacts --yes --json`. It asks first as for a file, takes `--yes`, `--dry-run` and `--json`, and needs a sign-in with `apps:execute` (a Drive file still needs `drive:write`).
- Other kinds are refused before any call: they don't take public links (Sites and Skills go public by publishing).

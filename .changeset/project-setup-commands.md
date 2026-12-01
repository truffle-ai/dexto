---
'dexto': patch
'@dexto/cloud-client': patch
---

Set up a Project without hand-built calls (DEXTO-4503). `dexto cloud environments update "$ENVIRONMENT_ID" --setup-script setup.sh` replaces only an Environment's setup script and keeps the rest of its spec, sending nothing when the script is already saved. `dexto projects instructions set "$PROJECT" --file AGENTS.md` saves a Project's instructions as a new version of the `AGENTS.md` in its Project folder. Environment writes now ask for `cloud:write` before they send anything, and the `/v1` client types are synced with the served OpenAPI document.

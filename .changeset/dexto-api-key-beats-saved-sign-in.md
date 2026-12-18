---
'@dexto/core': patch
'@dexto/agent-management': patch
'dexto': patch
---

Use `DEXTO_API_KEY` before a saved sign-in, as the CLI docs say, so a key set for a run acts and bills as its own account and organization instead of whatever sign-in is saved on the machine. `dexto whoami` notes a saved sign-in that the key overrides.

A `DEXTO_API_KEY` in a project `.env` now beats the user's sign-in, which changes which organization gets billed.

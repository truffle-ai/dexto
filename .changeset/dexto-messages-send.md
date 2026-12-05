---
'dexto': minor
---

Add `dexto messages send` to send exact text to one of your Dexto direct conversations. It asks first (`--yes` once you agree), keeps Dexto's block and membership checks, and retries reuse the same `--request-key`. If an older server handled the original send, check the conversation before retrying after a new sign-in: it may not deduplicate.

---
'@dexto/core': patch
'@dexto/llm': patch
---

Keep a step's reasoning details through a tool loop on `openrouter` too, not only on `dexto-nova`, and keep Claude's adjacent signed thinking blocks apart on both, so each goes back to Anthropic unchanged instead of merged into one block with one signature

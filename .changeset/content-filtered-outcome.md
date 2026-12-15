---
'@dexto/core': patch
---

A reply that the provider's content filter ends before any text or tool call (reasoning alone counts as no output) now fails the turn with its own error, `llm_content_filtered`, instead of completing as an answerless turn. It is not retried, and no empty assistant message is left in history, so the next turn works with providers that reject one. The step's `llm:response`, with its billed usage, is still emitted once. A reply filtered after visible text, and an aborted step, behave as before.

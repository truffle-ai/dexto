---
'@dexto/core': patch
---

A reply that the provider's content filter ends before any text or tool call (reasoning alone counts as no output) now fails the turn with its own error, `llm_content_filtered`, instead of completing as an answerless turn. It is not retried. The step's response, with its billed usage, is still emitted and recorded once. A reply filtered after visible text, and an aborted step, behave as before.

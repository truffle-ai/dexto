---
'@dexto/core': patch
---

A failed compaction summary no longer compacts. The chat keeps its full history instead of a lossy fallback that kept only the last three user messages. A failed summary is retried once in two halves. If the history is over the model's context window and compaction still fails (for example, after switching to a smaller model), the turn stops with a clear, retryable `context_compaction_failed` error and leaves the history untouched, instead of sending a request that fails with the provider's raw overflow error.

---
'@dexto/core': patch
'@dexto/tui': patch
---

A failed compaction summary no longer compacts. The chat keeps its full history instead of a lossy fallback that kept only the last three user messages. A failed summary is retried once in two halves. If the history is over the model's context window and compaction still fails (for example, after switching to a smaller model), the turn stops before the model call with a clear `context_compaction_failed` error and leaves the history untouched. Before, that request was sent and failed with the provider's raw overflow error. The error is not retried automatically and emits no `context:compacted` event; its hints tell the person to send again or switch to a model with a larger window. The TUI clears its compacting indicator when a fatal error ends the turn.

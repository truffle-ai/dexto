---
'@dexto/core': patch
---

A compaction summary that is too big for the model is now split in halves again and again until each part fits, instead of being retried in halves only once. A chat switched from a model with a large context window to a much smaller one (for example 1M to 200k tokens) now compacts before its first reply on the smaller model instead of stopping with `context_compaction_failed`. If a single message still does not fit, nothing is compacted and the full history is kept, as before.

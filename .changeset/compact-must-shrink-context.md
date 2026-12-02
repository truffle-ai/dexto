---
'@dexto/core': patch
---

Manual compaction keeps the history when its summary would not shrink the context, so `/compact` on a short chat no longer grows it.

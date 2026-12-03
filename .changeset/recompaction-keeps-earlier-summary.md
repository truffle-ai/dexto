---
'@dexto/core': patch
---

A second compaction no longer forgets what the first one summarized. Re-compaction now writes the new summary from the existing summary, the messages that summary kept and the turns since, so facts from before the first compaction, and the turns it kept, still reach the model after the chat compacts again. Before, the new summary was written only from the messages after the existing one and then replaced it, so anything only the first summary held was lost.

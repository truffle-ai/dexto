---
'@dexto/core': patch
---

After a reply is stopped, the next request carries the text that was already written, with a note that it was stopped. Before, the model didn't know it. Replies cut off by an error are still left out.

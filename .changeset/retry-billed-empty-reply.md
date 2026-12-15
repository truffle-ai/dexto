---
'@dexto/core': patch
---

Retry once when the model ends its reply with no text and no tool calls and finish reason "other" or none ("unknown"), even when the provider reported usage. Gateways such as OpenRouter bill the prompt of an empty reply, so these slipped past the empty-reply retry and the turn ended without an answer. A "stop" without text is still a deliberate end and is not retried.

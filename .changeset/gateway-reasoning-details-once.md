---
'@dexto/core': patch
---

On the Dexto gateway (`dexto-nova`), a step's `reasoning_details` (OpenAI's encrypted reasoning, Claude's signed thinking) are stored and sent once per assistant message, not once per tool call. OpenRouter's client gives each parallel tool call the step's whole `reasoning_details` and joins the parts' copies into the next request, so a step with N tool calls stored and resent its reasoning N times. History already stored that way is sent with each item once.

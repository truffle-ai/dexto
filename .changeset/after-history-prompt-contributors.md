---
'@dexto/core': minor
---

System prompt contributors take `placement: 'after-history'` to send their content in a message after the conversation history, built for each call and never stored. Content that changes on every call, such as the current time, no longer changes the system prompt, so the provider's prompt cache keeps the system prompt and history from one call to the next.

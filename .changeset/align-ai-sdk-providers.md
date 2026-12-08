---
'@dexto/core': patch
---

Raise `@ai-sdk/anthropic` to 2.0.104 and `@ai-sdk/openai` to 2.0.128 (on `@ai-sdk/provider` 2.0.5 and `@ai-sdk/provider-utils` 3.0.38), the versions Dexto Cloud pins. A host on these providers no longer resolves a second copy of `@ai-sdk/openai` or of core's direct `@ai-sdk/anthropic`. `@ai-sdk/amazon-bedrock` and `@ai-sdk/google-vertex` still depend on `@ai-sdk/anthropic` 2.0.91, and `ai` and the other providers still use `@ai-sdk/provider` 2.0.3 and `@ai-sdk/provider-utils` 3.0.30.

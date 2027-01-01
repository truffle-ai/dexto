# @dexto/llm

## 1.25.5

## 1.25.4

## 1.25.3

## 1.25.2

## 1.25.1

## 1.25.0

## 1.24.0

## 1.23.0

## 1.22.8

## 1.22.7

## 1.22.6

## 1.22.5

## 1.22.4

## 1.22.3

## 1.22.2

## 1.22.1

## 1.22.0

## 1.21.6

## 1.21.5

## 1.21.4

## 1.21.3

## 1.21.2

## 1.21.1

## 1.21.0

## 1.20.0

## 1.19.10

## 1.19.9

## 1.19.8

## 1.19.7

## 1.19.6

## 1.19.5

## 1.19.4

## 1.19.3

## 1.19.2

## 1.19.1

## 1.19.0

## 1.18.1

## 1.18.0

## 1.17.0

## 1.16.6

## 1.16.5

## 1.16.4

## 1.16.3

## 1.16.2

## 1.16.1

## 1.16.0

## 1.15.0

## 1.14.6

## 1.14.5

## 1.14.4

## 1.14.3

## 1.14.2

## 1.14.1

## 1.14.0

## 1.13.5

## 1.13.4

## 1.13.3

## 1.13.2

## 1.13.1

## 1.13.0

## 1.12.1

### Patch Changes

- 3226ccd: Let hosts supply an authoritative reasoning profile through `createModelRegistry(providers, { getReasoningProfile })`, so core accepts and sends reasoning variants the host allows (including on OpenRouter/Dexto Nova). Turning reasoning off on OpenRouter/Dexto Nova (`disabled` or `none`) now sends `reasoning: { enabled: false }` instead of only hiding reasoning output.

## 1.12.0

## 1.11.0

## 1.10.4

## 1.10.3

### Patch Changes

- dd77b34: Add injectable model-registry support so hosts can validate and execute against an actively managed registry while preserving the bundled registry as the default.

## 1.10.2

### Patch Changes

- 69da86f: Refresh the model registry with the latest models, including Kimi K3.

## 1.10.1

## 1.10.0

## 1.9.8

## 1.9.7

## 1.9.6

### Patch Changes

- c21d575: Correct GPT-5.6 registry limits, long-context pricing, and model-specific reasoning effort levels,
  including `ultra` support for Sol and Terra.

## 1.9.5

### Patch Changes

- c65884d: Refresh the model registry with the latest OpenAI models, including GPT-5.6.

## 1.9.4

## 1.9.3

## 1.9.2

## 1.9.1

### Patch Changes

- 023f297: Regenerate the LLM model registry and preserve URL payloads while cloning structured messages.

## 1.9.0

### Minor Changes

- 5500bad: Update hosted Dexto defaults to use the app.dexto.ai domain for login, control-plane requests, and the Nova gateway.

## 1.8.12

## 1.8.11

## 1.8.10

## 1.8.9

### Patch Changes

- c3bd5fd: Remove unsupported max reasoning from OpenRouter and Dexto Nova adaptive profiles

## 1.8.8

### Patch Changes

- 649b0a2: Fix Claude Fable 5 registry and adaptive reasoning handling

## 1.8.7

### Patch Changes

- 5e2aaea: Refresh the generated LLM model registry.

## 1.8.6

## 1.8.5

### Patch Changes

- a4a9d36: Refresh the generated model catalog from models.dev.

## 1.8.4

## 1.8.3

## 1.8.2

## 1.8.1

### Patch Changes

- a50dd28: Extract shared LLM catalog and reasoning metadata into @dexto/llm, wire core, CLI, TUI, server, and agent-management to consume it, and use OpenAI-compatible Dexto Nova transport semantics.

---
'dexto': minor
---

**`dexto chat start --source` replaces `--route`** (DEXTO-5805). Dexto Cloud now picks a chat's model by source, so `--route` is gone and Dexto refuses it.

- `projects start --source <id>` does the same for a Project chat (any source but a provider key).
- `chat start --source <id>` runs the chat on that source: `dexto` (Dexto credits), a provider key, or one of your ChatGPT or Claude accounts. Alone, it starts on the source's own model; with `--model`, that model on it.
- `chat send` and `chat continue` take `--source <id>` together with `--model` to switch the chat's source.
- `chat models` lists one row per source and model (`source`, `label`, `model`, `name`, `current`). With `--json`, each row in `data` carries `source`, `kind`, `label` and `current` beside the model's fields, and `current` (`{source_id, model}` or `null`) sits beside `data`. The old `routes` field is gone.

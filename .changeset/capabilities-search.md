---
'dexto': minor
---

Add `dexto capabilities search <query> [--limit N] [--after N]` to page through the account capability catalog (Dexto platform tools, connected MCP servers and managed connections) over `dexto_capabilities_search`. It needs `capabilities:read` and never calls a capability. JSON prints `{data, has_more, next_after, total}`; `next_after` is the result offset to pass as `--after`.

---
'dexto': minor
---

`dexto subscriptions` manages your Claude and ChatGPT subscription accounts, several of each: `list` shows each account's id, name, badge, on or off, status, plan and the share of its Session and Weekly limits left; `rename`, `on` and `off` change one (`--dry-run` shows the call); `remove` signs one out and removes it (`--yes`); `add chatgpt|claude --name` adds a named account through the product's own sign-in, and `sign-in` signs an existing account in again. Every command takes `--json` and never prompts without a terminal.

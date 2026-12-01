---
'dexto': patch
'@dexto/agent-management': patch
---

`dexto subscriptions add claude` and `sign-in` of a Claude account point a refusal at `dexto connect claude`; only a refused account id or name points at `dexto subscriptions list`, and a declined `remove` suggests nothing. `remove` checks the account exists before asking and names it in the question. A device sign-in code with under a minute left says "less than a minute".

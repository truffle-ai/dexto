---
'dexto': patch
---

`dexto subscriptions add` ends a finished sign-in with the account it added (`{ "account": ... }` under `--json`, its id and name in plain output), or says the login was already one of your accounts and nothing was added. Only Cloud's refusal to name a Claude account points at `dexto connect claude`; other Claude failures keep their own wording.

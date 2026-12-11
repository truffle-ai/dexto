---
'dexto': minor
---

`dexto chat start` and `dexto chat send` take `--attach <path>`, repeatable, to send local files with the message. Each file is uploaded for the chat before the message goes out, so a missing file or a refused upload starts or sends nothing. Output, `--json` included, never shows the signed upload address or its token.

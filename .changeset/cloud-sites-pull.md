---
'dexto': minor
---

Add `dexto cloud sites pull <site> [dir]` to download a Site's live files by id or slug into a folder (default: its slug). Every path is checked before anything is written, and a path outside the folder, through a link or conflicting with another refuses the whole pull. `--dry-run` lists each file and whether it replaces one already there. Needs `sites:read`.

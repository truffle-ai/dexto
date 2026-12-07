---
'dexto': patch
---

Add `dexto loops slack-destinations <channel>` to find a Slack channel's `installationId` and `channelId` for a Loop's Slack reporting, over `dexto_automation_slack_destinations`, with `--json` (DEXTO-5433). It needs `automations:read` and `connections:read`, and prints the tool's own guidance when the Dexto bot and you share no public channel of that name. `dexto loops create --help` points to it.

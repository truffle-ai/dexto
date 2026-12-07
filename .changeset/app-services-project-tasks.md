---
'dexto': minor
---

Add `dexto apps services [--service <id>]` to list the agent services your installed Apps offer, and `dexto projects tasks request-service` / `dexto projects tasks service-result` to request one on a Project's open task and read its result. `request-service` takes the service input with `--data` or `--file`, makes and prints a request id when `--request-id` is not given, and supports `--dry-run`. They call `dexto_agent_services_list`, `dexto_project_service_request` and `dexto_project_service_review` and need `apps:read`; `projects:write` and `sessions:write` to request; `projects:read` to read a result.

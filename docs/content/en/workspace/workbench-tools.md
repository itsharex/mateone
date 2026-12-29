# Integrated Dev Workbench

After reading this page, you can use MateOne's built-in multi-database workbench, API/HAR test runner, SSH/SFTP console, container/log viewer, and `⌘K` offline toolkit without jumping across separate desktop utilities.

## Built-in Modules Overview

| Module | Entry | Replaces | Key Capabilities |
| --- | --- | --- | --- |
| Multi-DB workbench | More → Code & Git → Database (`` `/db` ``) | Desktop DB clients | Auto-discovery, SSH tunnels, AST-guarded SQL, ER diagrams |
| API & QA studio | More → API & Testing | HTTP / regression clients | cURL/OpenAPI 3.x import, `{{var}}` envs, 4 assertions, HAR diff |
| SSH ops workbench | More → Ops Workbench | SSH / SFTP clients | Terminal, SFTP editor, AI command review |
| Containers & logs | Ops Workbench → Containers & K8s / Unified Logs | Container GUIs & log tailers | Read-only overview, TraceID/level filters, AI triage |
| `⌘K` offline toolkit | `⌘K` / `Ctrl+K` (embeddable fullscreen) | Online web encoder tools | 6 offline utilities; zero network egress |

## Multi-DB Workbench & AST Safety Audit

Run `` `/db` `` or open **More → Code & Git → Database**. Connects to PostgreSQL, MySQL, SQLite, Redis, and ClickHouse with auto-detection.

- **Three-layer safety guard**: AST SQL parsing enforces read-only defaults; destructive statements require explicit confirmation and write audit records.
- **Multi-tab SQL editor**: Persists tabs locally, provides schema/column chip insertion, history, and favorites (`⌘Enter` / `Ctrl+Enter` to run).
- **ER diagram & exports**: Reads foreign keys to render PK/FK diagrams; results export as CSV, JSON, or `INSERT SQL`.

[TODO: 截图/GIF - Multi-database workbench toggling between SQL console and ER diagram with AST audit banner and export controls]

## API Testing, HAR Diff & PRD Acceptance

- **HTTP runner**: Supports `{{var}}` variables, multiline cURL / OpenAPI 3.x import, 2 MiB response cap, automatic header redaction in history, and 4 assertions (`status_equals`, `max_latency_ms`, `body_contains`, `json_path_equals`).
- **HAR regression diff**: Compare Baseline vs Candidate captures, filter slow or failed requests, and replay in one click.
- **PRD acceptance criteria**: Track AC status transitions, export Markdown reports, and send gaps straight to chat.

## SSH Ops, Unified Logs & `⌘K` Offline Toolkit

- **Containers & K8s**: Strict validation on IDs, namespaces, and pod names without `sh -c`; degrades cleanly when Docker/kubectl is absent.
- **Unified log search**: Queries `docker`, `k8s`, `db_audit`, and safe local `.log`/`.jsonl` files with JSON parsing and TraceID filtering.
- **6 offline utilities**: Press `⌘K` / `Ctrl+K` for JWT decoder, Cron preview, JSON Diff, Regex tester, Encode/Timestamp converter, and local port scanner (protects PID ≤ 1 and MateOne core ports).

> **Note:** All `⌘K` toolkit operations run locally in memory. JWT payloads, JSON snippets, and regex inputs never leave your machine.

## Next Steps

- Role guides: [Replace 6 Desktop Tools](../scenarios/dev-all-in-one-workspace.md) · [Zero-Client DB SQL](../scenarios/dev-zero-db-client-sql.md)
- QA workflow: [HAR Diff & PRD Acceptance](../scenarios/qa-har-diff-and-prd-acceptance.md)
- Full shortcut list: [Shortcuts & Slash Commands](../support/shortcuts.md)

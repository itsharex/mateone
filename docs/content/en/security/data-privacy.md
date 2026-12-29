# Data Boundaries & Privacy

After reading this page, you can verify exactly which data stays inside `~/.mateone/` on your machine, which snippets leave for an LLM provider, and how to enforce strict local-only routing.

## Local Storage vs Outbound Model Traffic

| Data Category | Solo + Cloud API / CLI | Solo + Local Model (Ollama / LM Studio) | Private Team Mode |
| --- | --- | --- | --- |
| Chat history & checkpoints | Local only | Local only | Local or team Postgres |
| Project memory (`memory.db`) | Local only | Local only | Per team policy |
| Native CLI login tokens | Local only (original path) | Local only (original path) | Employee machine (hybrid) |
| DLP audit ledger | Local only (masked previews) | Local only (exempt by default) | Local + optional team hash chain |
| `⌘K` offline toolkit inputs | Local memory only | Local memory only | Local memory only |
| Prompts & attached code | Redacted via `:8081` DLP, sent to selected vendor | Sent only to `127.0.0.1` runtime | Routed per team policy |
| Telemetry & analytics | **0** (none collected) | **0** (none collected) | Admin-configured aggregate metrics only |

## Local Storage Directory & Files

Local state is written to `~/.mateone/` by default (override with `MATEONE_DATA_DIR`):

| File | Purpose | Notes |
| --- | --- | --- |
| `dlp-policy.json` | DLP policy & latest 50 masked audit events | Atomic write; never stores raw secrets |
| `local-workspace.json` | Solo sessions and workspace metadata | Back up before upgrades or migrations |
| `memory.db` | SQLite project memory and index | Local machine only |
| `schedules.json` | Local Cron schedule definitions | Executed by `:8082` |
| `ssh-secrets.vault.json` | SSH credential vault | Stored locally only |
| `api_studio.json` | API collections, envs & redacted history | Persisted with `0600` permissions |

![Local data storage view showing paths for sessions, memory, and config files](../../../public/screens/en-store.webp)

Back up `~/.mateone/` from any shell before upgrading or moving machines:

```bash
tar -czf "$HOME/mateone-backup-$(date +%Y%m%d).tar.gz" -C "$HOME" .mateone
```

## Strict Local Mode & Zero Telemetry

- **Strict local routing**: Set `"strictLocalOnly": true` and `"action": "route_local"` in `~/.mateone/dlp-policy.json` so sensitive requests stay on local models or are blocked rather than falling back to the cloud.
- **No background repo uploads**: MateOne never scans or uploads Git repos in the background. Only explicitly attached `@file`, `@git-diff`, or CLI-read snippets enter a model prompt.
- **Clean removal**: Stop the desktop app and `:8081–:8084` processes, then remove `~/.mateone/`. Native CLI directories such as `~/.claude` and `~/.codex` remain untouched.

> **Note:** Retention and training policies for cloud requests are governed by the upstream provider you select.

## Next Steps

- Configure redaction rules and dry-run scans: [Local DLP Redaction](dlp.md)
- Compare solo and private team boundaries: [Solo vs Private Team Mode](../engineering/deployment-modes.md)
- Review every config file and env var: [Configuration Schema](../support/config-schema.md)

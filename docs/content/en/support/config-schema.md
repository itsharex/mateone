# Configuration Schema

Use this reference for every file under `~/.mateone/`, the annotated `dlp-policy.json` schema, and all environment variables and default port assignments.

## Core Files Under `~/.mateone/`

Default root is `~/.mateone/` (override via `MATEONE_DATA_DIR`):

| File | Owner Service | Format | Purpose | Back Up? |
| --- | --- | --- | --- | --- |
| `dlp-policy.json` | `llm-bridge` (`:8081`) | JSON | DLP policy & latest 50 masked events | Yes |
| `local-workspace.json` | `agent-runtime` (`:8082`) | JSON | Solo sessions, workspace & preferences | Yes |
| `memory.db` | `agent-runtime` (`:8082`) | SQLite | Project memory & index | Yes |
| `schedules.json` | `agent-runtime` (`:8082`) | JSON | Local Cron schedules | Yes |
| `workflows.json` | `agent-runtime` (`:8082`) | JSON | Workflow registry | Yes |
| `api_studio.json` | `agent-runtime` (`:8082`) | JSON (`0600`) | API collections, envs & redacted history | Optional |
| `ssh-secrets.vault.json` | `agent-runtime` (`:8082`) | JSON | SSH credential vault | Encrypted only |
| `known-hosts.json` | `agent-runtime` (`:8082`) | JSON | SSH host fingerprints | Yes |
| `remote-access.json` | `relay` (`:8083`) | JSON | Remote device settings | Optional |
| `agent-cli-state.json` | `agent-runtime` (`:8082`) | JSON | Local CLI probe cache | No |
| `desktop-daemon.log` | Desktop / Daemon | Log | Daemon runtime log | No (debug) |

## `dlp-policy.json` Complete Example

File: `~/.mateone/dlp-policy.json` (`config` maps to `DlpConfig` in `rust/crates/llm-bridge/src/dlp.rs`):

```json
{
  "config": {
    "enabled": true,
    "action": "redact",
    "reversibleRedaction": true,
    "strictLocalOnly": false,
    "exemptLocalUpstreams": true,
    "detectApiKeys": true,
    "detectPrivateKeys": true,
    "detectCredentialsAndJwts": true,
    "detectPrivateIps": true,
    "detectPii": true,
    "customTerms": ["Project-Apollo", "internal.corp.local"]
  },
  "totalScanned": 0,
  "totalHits": 0,
  "totalRedacted": 0,
  "totalLocalRerouted": 0,
  "totalBlocked": 0,
  "categoryCounts": {},
  "recentEvents": []
}
```

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `action` | string | `"redact"` | One of `off` / `audit_only` / `redact` / `route_local` / `block` |
| `reversibleRedaction` | bool | `true` | `true` emits `<<DLP:CAT:N>>` and restores locally; `false` emits `[REDACTED:CAT]` |
| `strictLocalOnly` | bool | `false` | Forces sensitive requests local or blocks egress |
| `exemptLocalUpstreams` | bool | `true` | Skips scanning for `localhost`, `127.0.0.0/8`, `0.0.0.0`, `::1` |
| `customTerms` | string[] | `[]` | Unicode case-insensitive literal substrings (min 2 chars) |

## Environment Variables & Port Map

| Variable / Port | Default | Scope | Purpose |
| --- | --- | --- | --- |
| `MATEONE_DATA_DIR` | `~/.mateone` | All Rust services | Overrides local data directory |
| `MATEONE_BRIDGE_ADDR` | `127.0.0.1:8081` | `llm-bridge` | Proxy & DLP HTTP bind address |
| `MATEONE_LOCAL_TOKEN` | empty | `mcp-gateway` / `agent-runtime` | Optional Bearer token for loopback `:8084/mcp` |
| `POSTGRES_PASSWORD` | none | Java / Compose | Postgres password (required in prod) |
| `MATEONE_JWT_SECRET` | none | Java / Compose | JWT secret (≥32 bytes) |
| `MATEONE_CRYPTO_KEY` | none | Java / Compose | AES-256 master key (32 bytes) |
| `MATEONE_CORS_ALLOWED_ORIGINS` | none | Java / Compose | Allowed web origins |
| `MATEONE_LOCAL_SKIP_ENABLED` | `true` (dev) | Java / Compose | Must be `false` in production |
| `:8081` / `:8082` / `:8083` / `:8084` | loopback | Rust data plane | `llm-bridge` / `agent-runtime` / `relay` / `mcp-gateway` |
| `:5173` / `:3000` / `:18080` | dev / Compose | Web & Java | Vite Dev / Compose Web / Java control plane |

## Next Steps

- Test DLP config via dry-run API: [Local DLP Redaction](../security/dlp.md)
- Configure team Compose env vars: [Self-Hosting & Audit Guide](../engineering/self-hosting.md)
- Fix port conflicts or errors: [Troubleshooting](troubleshooting.md)

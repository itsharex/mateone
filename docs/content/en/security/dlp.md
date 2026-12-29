# Local DLP Redaction

Before any request leaves your machine for a cloud LLM, MateOne's local Rust DLP engine (`127.0.0.1:8081`) scans outbound JSON payloads, replaces secrets with placeholders, and optionally restores them locally in the response. This page covers the interception flow, built-in rules, `curl` dry-run checks, and custom confidential terms.

## Interception Flow and Data Boundaries

DLP inspection runs inside the local bridge (`:8081`). Policy and audit state live in `~/.mateone/dlp-policy.json` (overridable via `MATEONE_DATA_DIR`), written atomically through a `.json.tmp` rename.

```mermaid
sequenceDiagram
  participant C as MateOne / CLI
  participant B as Local Rust Bridge (:8081)
  participant L as Audit Ledger (dlp-policy.json)
  participant U as Cloud LLM API
  C->>B: Send request with sensitive values
  B->>B: sanitize_json_payload()
  B->>L: Write masked preview and counts only
  B->>U: Forward <<DLP:CATEGORY:N>> placeholders
  U-->>B: Return response with placeholders
  B->>B: restore_json_placeholders()
  B-->>C: Restore original values locally
```

- **Local upstream exemption**: `exemptLocalUpstreams` defaults to `true`, skipping redaction for `localhost`, `127.0.0.0/8`, `0.0.0.0`, and `::1`.
- **Protocol metadata guard**: Keys such as `model`, `role`, `type`, `id`, `name`, `tool_use_id`, `tool_call_id`, `finish_reason`, `stop_reason`, `object`, and `index` are skipped so tool calling remains valid.

## Actions and Built-in Detection Rules

### Actions (`action`)

| Value | Behavior on Match | What Cloud Receives | When to Use |
| --- | --- | --- | --- |
| `redact` (default) | Replaces matches with placeholders; restores locally when `reversibleRedaction` is `true` | `<<DLP:...>>` or `[REDACTED:...]` only | Daily coding without exposing secrets |
| `route_local` | Reroutes the request to a local runtime (Ollama / LM Studio / Magpie) | Nothing | Confidential repos or internal logs |
| `block` | Rejects the outbound request | Nothing | Strict compliance repositories |
| `audit_only` | Allows raw text through and logs a masked audit event | Original text | Dry-run tuning before enforcement |
| `off` | Disables DLP scanning | Original text | Controlled benchmark baselines only |

### Built-in Rules (All Enabled by Default)

| Config Flag | Matched Patterns | Placeholder Category | Masked Preview |
| --- | --- | --- | --- |
| `detectApiKeys` | `sk-ant-`, `sk-proj-`, `sk-`, `github_pat_`, `ghp_`, `gho_`, `glpat-`, `xoxb-`, `xoxp-`, `AIza`, `AKIA` | `API_KEY` | `sk-****cdef` |
| `detectPrivateKeys` | `-----BEGIN ... PRIVATE KEY-----` PEM blocks | `PRIVATE_KEY` | `PEM-KEY****` |
| `detectCredentialsAndJwts` | `scheme://user:pass@host` URL credentials, `Bearer <token>` (≥10 chars), `eyJ...` 3-part JWT (≥24 chars), and key-value assignments matching `api_key`, `access_token`, `refresh_token`, `client_secret`, `private_key`, `token`, `secret`, `password`, `jwt` | `CREDENTIAL` | `adm****Pass` |
| `detectPrivateIps` | RFC 1918 IPv4: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` | `PRIVATE_IP` | `10.20.*.*` |
| `detectPii` | 18-digit CN National ID (GB 11643 checksum), 11-digit CN mobile (`1[3-9]...`), 16–19 digit payment card (Luhn check), US SSN (`ddd-dd-dddd`) | `PII` | `138****5678` |

## Before/After Examples and Dry-Run Verification

| Input Snippet | Reversible (`reversibleRedaction: true`) | Irreversible (`reversibleRedaction: false`) |
| --- | --- | --- |
| `sk-proj-demo1234567890abcdef` | `<<DLP:API_KEY:1>>` | `[REDACTED:API_KEY]` |
| `postgres://admin:S3cr3tPass@10.20.3.4:5432/prod` | `postgres://<<DLP:CREDENTIAL:2>>@<<DLP:PRIVATE_IP:3>>:5432/prod` | `postgres://[REDACTED:CREDENTIAL]@[REDACTED:PRIVATE_IP]:5432/prod` |
| `Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig` | `Authorization: Bearer <<DLP:CREDENTIAL:1>>` | `Authorization: Bearer [REDACTED:CREDENTIAL]` |
| `http://192.168.10.25:8080` | `http://<<DLP:PRIVATE_IP:1>>:8080` | `http://[REDACTED:PRIVATE_IP]:8080` |

Run a dry-run scan from any shell (`record: false` avoids mutating audit counters):

```bash
curl -fsS -X POST http://127.0.0.1:8081/v1/dlp/scan \
  -H 'Content-Type: application/json' \
  -d '{
    "text": "Connect postgres://admin:S3cr3tPass@10.20.3.4:5432/prod using sk-proj-demo1234567890abcdef",
    "targetUpstream": "https://api.openai.com/v1/chat/completions",
    "record": false
  }'
```

Example response:

```json
{
  "hit": true,
  "localExempt": false,
  "wouldAction": "redacted",
  "findings": [
    {
      "category": "api_key",
      "label": "OpenAI Project Key",
      "previewMasked": "sk-****cdef",
      "count": 1
    },
    {
      "category": "credential",
      "label": "URL Credential",
      "previewMasked": "adm****Pass",
      "count": 1
    },
    {
      "category": "private_ip",
      "label": "Private IPv4",
      "previewMasked": "10.20.*.*",
      "count": 1
    }
  ],
  "redactedText": "Connect postgres://<<DLP:CREDENTIAL:2>>@<<DLP:PRIVATE_IP:3>>:5432/prod using <<DLP:API_KEY:1>>",
  "replacementCount": 3
}
```

## Policy Configuration, Custom Terms & Audit Ledger

Update `~/.mateone/dlp-policy.json` via `PUT http://127.0.0.1:8081/v1/dlp/config` (any shell):

```bash
curl -fsS -X PUT http://127.0.0.1:8081/v1/dlp/config \
  -H 'Content-Type: application/json' \
  -d '{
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
  }'
```

Read aggregate counts plus the latest 50 masked events, or reset counters while keeping your policy:

```bash
# Inspect aggregate counters and latest 50 masked audit events
curl -fsS http://127.0.0.1:8081/v1/dlp/summary

# Reset counters and events while keeping your policy config
curl -fsS -X POST http://127.0.0.1:8081/v1/dlp/reset
```

The audit ledger stores only `previewMasked`, category labels, counts, target host, and action taken — never raw secrets.

> **Known boundaries:**
> 1. `customTerms` uses Unicode case-insensitive **literal substring matching** (minimum 2 characters, deduplicated), not arbitrary regular expressions.
> 2. External CLI traffic that bypasses `:8081` directly to a cloud endpoint is not inspected by HTTP DLP. Point CLIs that support custom base URLs to `http://127.0.0.1:8081`, or run them via MateOne's managed bridge mode.

[TODO: 截图/GIF - Settings → Security & DLP panel showing action selector, 5 rule toggles, custom terms field, and latest 50 masked audit events]

## Next Steps

- Complete setup and your first task: [3-Minute Quickstart](../start/quickstart.md)
- Check where sessions and config files are stored locally: [Local Data & Storage](data-privacy.md)
- Fix false positives or bridge connection issues: [Troubleshooting](../support/troubleshooting.md)

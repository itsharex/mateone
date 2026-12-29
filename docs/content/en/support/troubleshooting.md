# Troubleshooting

Indexed by exact error code and symptom to diagnose expired CLI logins, port conflicts (`8081–8084`), proxied `127.0.0.1` traffic, missing CLIs, and DLP false positives quickly.

## Error Code Index

| Code / Symptom | Likely Cause | Fix |
| --- | --- | --- |
| `[CLI_LOGIN_REQUIRED]` | Native CLI auth missing or expired | Run the CLI's login command in a terminal, or switch to Local Bridge (`:8081`) |
| `[CLI_RATE_LIMITED]` | Upstream `429` or exhausted quota | Wait and retry, or switch to another model/CLI |
| `[CLI_MODEL_UNAVAILABLE]` | Invalid model ID or missing permission | Verify the model list or select `auto` |
| `[CLI_UPSTREAM_UNREACHABLE]` | Timeout, `502/503/504`, or stopped local port | Check `:8081`, Ollama (`:11434`), Magpie (`:3425`), and bypass loopback proxy |
| `[CLI_TOOL_LOOP_DETECTED]` | 4+ repeated tool calls with no progress | Narrow the prompt or switch back to `default` / `plan` mode |
| `[CLI_TURN_STALLED]` | No stdout for >120s (auto-aborted) | Retry or switch to another ready CLI |
| `EADDRINUSE` / port conflict | `docker compose` or stale process holds `8081–8084` | Check owner with `lsof` or run `docker compose stop` |
| Empty reply / timeout | Global HTTP proxy intercepts `127.0.0.1` | Export `NO_PROXY=127.0.0.1,localhost,::1` |

## 1-Minute Diagnostic Commands

Run from any shell to inspect all four Rust services, listening ports, and CLI binaries (or run `make doctor` in repo root):

```bash
# 1. Check all four local Rust services
for port in 8081 8082 8083 8084; do
  printf ":%s -> " "$port"
  curl -fsS --max-time 2 "http://127.0.0.1:$port/health" || echo "DOWN"
done

# 2. Find processes occupying 8081-8084 (macOS / Linux)
lsof -nP -iTCP:8081-8084 -sTCP:LISTEN

# 3. Verify CLI binaries on PATH
for bin in claude codex gemini kimi qwen dsh opencode; do
  command -v "$bin" || echo "missing: $bin"
done
```

![Diagnostics screen displaying service health and local runtime checks](../../../public/screens/en-diagnostics.webp)

![Port listener check showing processes bound to 8081-8084](../../../public/screens/en-ports.webp)

## Targeted Checks

- **CLI works in shell but missing in MateOne**: Run `command -v <bin>` (`where.exe` on Windows) and paste the full path into the peer card; reinstall if a cross-arch npm shim is broken.
- **DLP false positive**: Dry-run against `POST http://127.0.0.1:8081/v1/dlp/scan` (`"record": false`) to see which rule matched; use `audit_only` temporarily when tuning.
- **External CLI bypassed DLP**: Ensure the CLI supports a custom base URL set to `http://127.0.0.1:8081`, or run it in Local Bridge mode.
- **Unbound chat scans an unrelated repo**: Verify no folder is attached (it should run in `~/.mateone/pure-chat-sandbox`).

## Next Steps

- Check env vars and ports: [Configuration Schema](config-schema.md)
- Verify auth commands for all 30 CLIs: [30 Supported CLIs Matrix](../models/supported-clis.md)
- Test DLP rules safely: [Local DLP Redaction](../security/dlp.md)

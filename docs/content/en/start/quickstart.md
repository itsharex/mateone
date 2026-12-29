# 3-Minute Quickstart

In 3–5 minutes, you will launch MateOne in solo local mode (no Java, no database, zero telemetry), auto-discover your installed AI coding CLIs, and finish one verified task with line-level Diff inspection.

## Minute 1: Install and Start

| Method | Platform & Prerequisites | What You Get |
| --- | --- | --- |
| Desktop installer (recommended) | macOS (signed & notarized Apple Silicon / Intel `.dmg`), Windows (`.exe`), Linux (`.deb` / `.rpm`) | Starts the local Rust engine automatically |
| CLI install script | macOS / Linux (x86_64, ARM64) | Installs the CLI binary and prebuilt web bundle |
| Build from source | Git, Make, stable Rust, Node.js 22.12+, npm | Full source access for debugging and development |

Download the desktop installer from GitHub Releases, or run either command below (working directory: repo root or any shell directory):

```bash
# Option A: Install release CLI + web bundle (macOS / Linux)
bash scripts/install.sh && "$HOME/.local/bin/mateone" start --open
```

```bash
# Option B: Run from source (repo root)
git clone https://github.com/mateaix/mateone.git
cd mateone
npm --prefix apps/web ci
make start
```

When running from source, open `http://127.0.0.1:5173/chat?mode=local`.

> **Note:** The local Rust engine binds ports `8081–8084` (`:8081` for `llm-bridge` & DLP, `:8082` for `agent-runtime`, `:8083` for `relay`, `:8084` for `mcp-gateway`). If a local Docker Compose stack is running, stop it with `docker compose stop` first.

## Minute 2: Verify Engine & Auto-Discover CLIs

Verify that the local `:8081` and `:8082` services respond:

```bash
curl -fsS http://127.0.0.1:8081/health
curl -fsS http://127.0.0.1:8082/health
```

Expected response:

```json
{"status":"ok"}
```

On startup, MateOne scans `PATH` for **30 supported AI coding CLIs** (`claude`, `codex`, `gemini`, `kimi`, `qwen`, `dsh`, `aider`, `opencode`, and more) and probes `Ollama` (`:11434`), `LM Studio` (`:1234`), and `Magpie`. It reuses your existing local login state without copying credentials to external servers.

| Your Local Setup | Action |
| --- | --- |
| `claude`, `codex`, or `gemini` is already installed | Select it directly in the composer engine picker |
| Ollama or LM Studio is running locally | Open Settings → Model Providers to confirm imported models |
| Cloud API key only | Add your key and base URL in [Configure API Providers](../models/cli-setup-guides.md) |

[TODO: 截图/GIF - MateOne Settings "Local CLI Discovery" list showing ready indicators, protocol tags (ACP / JSON-RPC), and one-click login buttons]

## Minute 3: Run Your First Task & Review Diff

1. Click **New**, select a local Git repository as the workspace, and run `` `/files` `` to confirm read access before granting write permission.
2. Pick any ready CLI (such as `Claude Code` or `Codex CLI`) or model at the bottom of the composer. Keep permission mode on **Ask (Default)**.
3. Paste this read-only inspection prompt:

```text
Inspect this repository in read-only mode first:
1. List the core top-level entry files and their roles (max 5 lines).
2. Find one typo or outdated statement in README.md.
3. Propose a minimal diff without running git commit.
```

4. Open **Code & Terminal → Diff** on the right side, review each changed line, then accept or discard.

[TODO: 截图/GIF - Composer prompt on the left paired with the right-hand Diff panel highlighting line additions/deletions and Approve/Discard controls]

> **Note:** Cloud CLIs and API providers receive the prompts and snippets you send. Before working on private codebases, confirm [Local DLP Redaction](../security/dlp.md) is enabled (default action: `redact`).

## Verification Checklist & Next Steps

| Check | Pass Criteria |
| --- | --- |
| Local engine alive | `curl http://127.0.0.1:8081/health` and `:8082/health` return `{"status":"ok"}` |
| CLI or model ready | At least one CLI or model appears in the composer picker |
| Workspace readable | `` `/files` `` lists files from your Git repository |
| End-to-end loop | Structured reply renders and Diff panel displays changes |

- Configure secret redaction and custom terms: [Local DLP Redaction](../security/dlp.md)
- Compare two models side by side: [Arena Comparison](../workspace/arena.md)
- Attach inline line comments to diffs: [Code Review](../workspace/diff-review.md)
- Fix port conflicts or probe failures: [Troubleshooting](../support/troubleshooting.md)

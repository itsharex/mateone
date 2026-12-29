# Core Concepts

After reading this page, you can distinguish MateOne's six core abstractions (`Workspace`, `CLI Adapter`, `Local Bridge`, `Arena`, `DLP Rule`, `Permission Mode`) and the boundary between the local Rust data plane and the optional team control plane.

## Core Abstractions

| Concept | Definition | Port or Storage |
| --- | --- | --- |
| `Workspace` | Local Git repo or directory attached to a chat, scoping file reads, diffs, and CLI cwd (falls back to `~/.mateone/pure-chat-sandbox` when unset) | `~/.mateone/local-workspace.json` |
| `CLI Adapter` | Unified wrapper over 30 AI coding CLIs handling `PATH` discovery, login checks, protocol parsing, and ACP warm pooling | `:8082` (`agent-runtime`) |
| `Local Bridge` | Local multi-protocol LLM proxy translating OpenAI Chat / Responses, Anthropic Messages, Gemini, and images | `:8081` (`llm-bridge`) |
| `Arena` | Runs one prompt across two models or CLIs in parallel with blind mode, inline diff, and `.md` export | Stored in local session |
| `DLP Rule` | Outbound inspection policy executed on `:8081` before cloud egress, supporting reversible placeholders and masked audit logs | `~/.mateone/dlp-policy.json` |
| `Permission Mode` | Shared guardrail controlling confirmation for file edits, DB queries, and shell commands | Scoped per session |

## Dual-Plane Architecture

Solo local mode starts only the local Rust data plane (`:8081–:8084`). Add the optional Java control plane (`:18080`) only when a team needs shared accounts, quotas, approvals, and hash-chained audit logs.

```mermaid
flowchart TD
  UI["Desktop / Web UI"] --> R81["llm-bridge (:8081) 4-way Proxy + DLP"]
  UI --> R82["agent-runtime (:8082) 30 CLIs / Git / DB / SSH"]
  UI --> R83["relay (:8083) Multi-device Relay"]
  UI --> R84["mcp-gateway (:8084/mcp) 17+ Local Tools"]
  UI -.->|"Optional team mode"| J["Java Control Plane (:18080) Auth / Quotas / Audit"]
```

> **Note:** In hybrid mode, the remote Java server never mounts your laptop repository. File reads, Git diffs, and local CLIs always execute via your local `:8082` runtime.

## Permission Modes and Guardrails

| Mode Key | Label | File Writes & Commands | When to Use |
| --- | --- | --- | --- |
| `default` | Ask (Default) | Pauses for confirmation before writes or risky commands | First run on a repo or critical code |
| `plan` | Plan Only | Read-only analysis and step outline, no disk writes | Architecture reviews and CLI health checks |
| `auto` | Auto Approve | Low-risk edits pass; destructive commands pause | Routine feature work and test runs |
| `bypassPermissions` | Full Access | Runs without interactive prompts | Disposable containers or isolated worktrees only |

## Next Steps

- Install and run your first task: [3-Minute Quickstart](quickstart.md)
- Manage discovery, credentials, and handoffs: [Unified CLI Management](../workspace/cli-management.md)
- Configure outbound secret scanning: [Local DLP Redaction](../security/dlp.md)
- Check the full 30-CLI matrix: [30 Supported CLIs Matrix](../models/supported-clis.md)

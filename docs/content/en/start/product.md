# Why MateOne

MateOne puts **30 AI coding CLIs** (16 via ACP), a local Rust DLP proxy, parallel Arena comparison, and line-level Git Diff Review inside one self-hostable desktop workbench. After reading this page, you can decide which concrete bottlenecks MateOne solves compared with running raw CLIs in separate terminals.

## Running CLIs Directly vs MateOne

When you maintain multiple repositories and mix local models with cloud CLIs, friction comes from context switching, secret leakage, and inconsistent review gates.

| Dimension | Running CLIs Directly | MateOne Workbench |
| --- | --- | --- |
| Multi-CLI discovery & auth | Remember 30 flag sets, env vars, and login sessions separately | Auto-scans `PATH` for 30 CLIs (9 domestic + 21 global, 16 ACP) and reuses existing logins |
| Outbound secret protection | API keys, private IPs, JWTs, and DSNs leave your machine verbatim | Local Rust DLP (`127.0.0.1:8081`) redacts secrets before egress and restores placeholders locally |
| Multi-model evaluation | Open multiple terminal tabs and copy-paste prompts manually | Arena runs the same prompt in parallel with blind mode and `.md` export |
| Code writes & review | CLIs write directly to disk, or you switch to a heavy IDE to inspect diffs | Built-in Rust code reader, Git graph, blame, and inline line comments before merging |
| Companion dev tooling | Separate apps for SSH, DB clients, API testing, and web encoders | SSH/SFTP, multi-DB read-only audit, HTTP/HAR runner, and `⌘K` offline toolkit in one window |
| Permission guardrails | Every CLI exposes different approval flags and risk boundaries | Shared 4-level permission modes (Ask / Plan / Auto / Full Access) and approval gates |
| Crash recovery & long runs | Killed terminal drops state and unfinished edits | Local session persistence, crash auto-resume, and `/goal` background loop |
| Solo vs team deployment | Personal scripts diverge from team compliance needs | Solo mode requires no Java and sends zero telemetry; team mode adds self-hosting and audit logs |

## Architecture and Core Loop

In solo local mode, the desktop app drives the local Rust engine (`127.0.0.1:8081–8084`) with no Java backend or database required. Any cloud request routed through the local bridge port `:8081` passes the DLP gate before reaching a CLI or LLM API.

```mermaid
flowchart LR
  W["Workspace & Prompt"] --> R["Local Rust Core (:8081-:8084)"]
  R --> D["Local DLP Gate (dlp-policy.json)"]
  D -->|"Redacted payload"| C["30 CLI Adapters / Cloud LLM APIs"]
  D -->|"exemptLocalUpstreams"| L["Ollama / LM Studio / Magpie"]
  C -->|"Restore placeholders locally"| G["Git Diff Review & Local Disk"]
  L --> G
```

Run the same specification through two models side by side to catch blind spots early.

![Arena comparison: side-by-side outputs from two models for one prompt](../../../public/screens/en-arena.webp)

When a task modifies files, inspect the diff line by line and attach feedback before accepting changes.

![Diff review: inspect line-level changes with inline comments](../../../public/screens/en-diff.webp)

High-impact tool calls pause for explicit confirmation according to the active permission mode.

![Approval gate: pause tool execution until you confirm](../../../public/screens/en-approval.webp)

## When to Use MateOne (and When Not To)

| Your Situation | Recommended Setup | Why |
| --- | --- | --- |
| You use ≥ 2 coding CLIs or mix cloud APIs with local models | MateOne (solo local mode) | Zero Java, zero telemetry, unified sessions and probe status |
| Repos contain secrets, internal IPs, or PII fields | MateOne + local DLP | `:8081` defaults to `redact` and stores masked audit previews only |
| Your team needs shared routing, quotas, and audit trails | MateOne (self-hosted team mode) | Docker Compose stack with Java, Postgres, and Rust runtime |
| You occasionally run one CLI command over a headless TTY | Native CLI directly | No need to launch a desktop GUI |

> **Note:** MateOne does not bundle cloud model weights or replace upstream CLI subscriptions and API billing. Existing local CLI credentials remain on your machine.

## Next Steps

| Goal | Guide |
| --- | --- |
| Install MateOne, detect local CLIs, and complete one verified task in 3–5 minutes | [3-Minute Quickstart](quickstart.md) |
| Inspect DLP rules, before/after examples, and `curl` dry-run verification | [Local DLP Redaction](../security/dlp.md) |
| Connect local CLIs, Ollama, LM Studio, or Magpie | [Local Tools and Models](../models/supported-clis.md) |
| Run parallel comparisons and line-level Diff Review on real repos | [Arena Comparison](../workspace/arena.md) · [Code Review](../workspace/diff-review.md) |

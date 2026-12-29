# API & QA Studio, Containers/Logs, and ⌘K Offline DevToolkit

To cut down on switching between third-party utilities, MateOne `v0.3.2` adds a pure-Rust `server_workbench.rs` backend powering the **API & QA Studio**, **Docker / K8s & Unified Logs**, and the **⌘K Offline DevToolkit**. See [Scheduled tasks](agents.md) for recurring checks and [Local tools](../models/local.md) for local CLI integration.

![MateOne API & QA Studio with environment variables, cURL/OpenAPI import, and assertion checks.](../../../public/tutorials/v032/mateone-v032-api-studio.png)

## API Runner and Contract Assertions

Open **More → API & QA Studio** from the left sidebar:

- **Pure-Rust HTTP Runner**: Supports `{{var}}` environment interpolation, a 2 MiB response cap, collections/environments/history, automatic sensitive header redaction in history, and `0600` local file persistence.
- **Four Assertion Types**: Built-in `status_equals`, `max_latency_ms`, `body_contains`, and `json_path_equals` with instant pass/fail breakdowns.
- **Import & AI Actions**: Includes a multiline cURL parser and OpenAPI 3.x import, plus one-click AI edge-case test generation and AI failure diagnosis.

## HAR Diff and PRD Acceptance Checklist

The studio includes dedicated QA acceptance panels:

- **HAR Capture & Diff**: Import browser HAR files to compare Baseline vs Candidate latency and status codes, filter slow or failing requests, and replay them with one click.
- **PRD Acceptance Criteria (AC)**: Paste a spec to decompose acceptance items, track pass/blocked status, export a Markdown report, or ask an agent to audit gaps against the codebase.

## Containers, K8s, and Unified Logs Center

Two new tabs inside **More → SSH Ops** validate every ID, namespace, and pod with strict regexes (no `sh -c`) and degrade gracefully when Docker or Kubernetes is unavailable:

- **Containers & K8s**: Read-only overview of Docker containers, Compose services, and Kubernetes pods with safe diagnostic actions.
- **Unified Logs**: Searches Docker, K8s, database security audit ledgers, and safe local `.log` / `.jsonl` files while blocking sensitive paths. Supports level, keyword, and TraceID filtering, JSON parsing, and one-click AI error attribution.

![MateOne Unified Logs tab inside SSH Ops aggregating database audit, container, and local logs.](../../../public/tutorials/v032/mateone-v032-ops-containers.png)

## ⌘K Offline DevToolkit and Embedded Fullscreen

With zero permanent sidebar footprint, press **⌘K** from anywhere to open the **Offline DevToolkit** (all computations stay local):

- **Six Offline Utilities**: JWT Decoder, Cron Preview, JSON Diff, Regex Tester, Codec / Timestamp Converter, and Local Listening Ports with two-step release confirmation (protects PID ≤ 1, self, and core MateOne ports).
- **Windowing & Embedded Fullscreen**: Drag, resize, or minimize to a non-blocking bottom-right dock pill. Clicking Fullscreen or double-clicking the header **embeds the toolkit natively inside the right-hand workbench**, keeping the sidebar intact; navigating away auto-minimizes it to the pill, and `Esc` returns to the floating window.

![MateOne Offline DevToolkit embedded fullscreen mode inside the right workbench with ⌘1–6 switching.](../../../public/tutorials/v032/mateone-v032-dev-toolkit.png)

## Troubleshooting

- **Containers & K8s tab is empty**: Verify Docker Desktop or your kubeconfig context is running; missing runtimes degrade safely without crashing.
- **Port release refused**: To protect the OS and MateOne itself, PID ≤ 1, the current process, and core ports (`:8081–:8084`) are guarded.
- **Local log file rejected**: Unified Logs only permits safe `.log` and `.jsonl` paths and blocks credential or system locations.

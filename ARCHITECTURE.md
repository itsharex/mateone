# MateOne System Architecture

MateOne adopts a **Dual-Plane Architecture**: a **Remote-Deployable Java 21 DDD Control Plane** (Spring Boot 4.2 + Spring AI 2.1 + AgentScope 2.0.3 + MyBatis-Plus 4) paired with a **Local-First Multi-Platform Rust Engine** and **React 19 + Tauri v2 Desktop Client**.

[![Desktop process lifecycle and request routing](docs/public/diagrams/en-desktop.png)](docs/public/diagrams/en-desktop.svg)

[Trace a Git request](docs/content/en/engineering/architecture.md) · [Build an installer](docs/content/en/engineering/packaging.md) · [Locate and back up chats](docs/content/en/engineering/storage.md)

## Desktop request paths

| Question | Source | Behavior |
| --- | --- | --- |
| What ships with the app? | `apps/desktop/src-tauri/tauri.conf.json` | Tauri embeds the React build and bundles the target-specific mateone executable. |
| Who owns the daemon? | `apps/desktop/src-tauri/src/lib.rs` | Open ports 8081 and 8082 suppress startup. The shell stops only its own child. |
| Where does Git run? | `apps/web/src/lib/localRuntime.ts` | Local and hybrid operations try the local runtime first. A backend fallback needs a checkout accessible to that backend. |
| Where do chats live? | `apps/web/src/lib/localWorkspaceStore.ts` and `rust/crates/agent-runtime/src/local_store.rs` | Local mode or a desktop with an empty backend URL routes supported requests to local storage. Browser fallback records can exist outside the Runtime file. |

## Dual-Plane Responsibility Split

1. **Remote Backend Plane (`java/` + `docker-compose.backend.yml`)**:
   - Auth/JWT (`CorsConfig` + `JwtAuthFilter` + `MATEONE_LOCAL_SKIP_ENABLED` gate + Tauri origins), Multi-Tenant Orgs & Audit Logs, Subscriptions & Provider Catalog metadata, Conversations/Inbox history, Automations Scheduler, Long-Term Memory, **8 IM Platforms & Webhooks**, and Team Relay Registry.
   - **Enterprise Control Plane & Flyway `V1`–`V7` Persistence**:
     - `V6__enterprise_governance_automation_offload.sql` (5 tables: `enterprise_governance_policies`, `enterprise_shared_memories`, `enterprise_pipeline_runs`, `enterprise_approval_cards`, `enterprise_offload_jobs`).
     - `V7__enterprise_roi_telemetry.sql` (`enterprise_roi_telemetry`) aggregating spend, savings, cache hit rate, DLP hits/blocks, AI code acceptance, and department seats across tenant members alongside `DailyModelUsageRepository`.
     - Centralized multi-tenant RBAC via `EnterpriseTenantAccessGuard` (covering Governance, Automation, Offload, AuditLog with `SESSION_RUN` write gating, and Executive ROI).
   - **Realtime Event Bus & Outbound Execution**:
     - Authenticated `fetch`-based SSE stream (`/api/v1/events/stream`, `EventBusRealtimeEventPublisher`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`) broadcasting live `enterprise.governance.updated`, `enterprise.approval.updated`, `enterprise.offload.updated`, and `enterprise.roi.updated` topics.
     - Real outbound **IM approval card dispatch** via `ImGatewayApplicationService.dispatchNotificationForChannel` across enabled bindings.
     - Real async **compute offload** via `RealComputeOffloadExecutor` (argument-array SSH with `0600` temp private key cleanup, 16 KB output cap, 60s timeout & force-cancel, plus HTTP `POST {endpointUrl}/v1/exec` cloud sandbox execution).
2. **Desktop & Local Execution Plane (`apps/desktop/` + `rust/` + `apps/web/src/lib/localRuntime.ts`)**:
   - Workspace File Browser, Git Context/Diff, Sandboxed Shell Execution, **30 Local CLI & ACP Harnesses** (16 with ACP warm pools + Codex App Server, TOML/JSON/YAML auto model probing, broken-shim filtering, single/batch read-only tests), and Local LLM Probing (`Magpie :3425`, `Ollama :11434`, `LM Studio :1234`) execute directly against the user's **Local Rust Daemon** without requiring remote server filesystem access.
   - **4-Way Multimodal Rust `llm-bridge` (`:8081`)**: real-time image translation across OpenAI Chat (`image_url`) ⇄ OpenAI Responses (`input_image`) ⇄ Anthropic (`image` base64) ⇄ Gemini (`inlineData`), plus native CLI image delivery (`localImage`, `codex exec -i`, `opencode -f` with auto-injected `OPENCODE_CONFIG_CONTENT` image modalities, `aider --read`, and ACP `promptCapabilities.image`).
   - **Signed Desktop Auto-Updater (`tauri-plugin-updater`)**: Tauri v2 Ed25519 signature verification (`pubkey` in `apps/desktop/src-tauri/tauri.conf.json`) with dual-source manifest resolution (GitHub Releases primary `latest.json` and Gitee mirror `docs/releases/latest-gitee.json` fallback) surfaced in **Settings → Desktop Updates**.
   - **Pure-Rust Code & Git Studio (`rust/crates/git-studio`)**: IDE-free `/git` workbench exposing `/v1/git-studio/**` for status, bounded branch/tag listings, commit topology graph, dual Side-by-Side/Unified diff, hunk ops, stash/fetch, lazy directory tree, bounded `File::take` file reader (`spawn_blocking`), on-demand Blame, full-text search (Git grep + `spawn_blocking` non-git fallback), atomic file save, and unified GitHub/GitLab/Gitee PR workflows. Uses zero-copy `Arc` `STATUS_CACHE` with `cached_file_status`, bounded PR caches (`64` max), and immediate invalidation (`invalidate_status_cache`, `invalidate_branches_cache`, `invalidate_reader_caches`) after every mutation.
   - **Artifacts Studio & 3D Blender Pipeline (`rust/crates/artifact-engine`)**: Sandboxed `/a/{ref}/` artifact serving, versioned diff/rollback, export (`html`/`zip`), 11 `artifact_*` MCP tools, Three.js PBR 3D studio with spatial comment pins, and native Tauri `open_external_url`.
   - **Permission Classifier & Native Print**: Supports `default` / `auto` / `bypassPermissions` / `plan` execution modes via the Rust `auto_reviewer` classifier (loopback-guarded `:8081` bridge, Tier-1 in-workspace edits, sensitive-path escalation) and unified `TurnPermissionCard` approvals across MCP/CLI/ACP. Native desktop printing uses Tauri `desktop_print_webview` (`core:webview:allow-print`) with a top-level `#mo-print-sheet` `@media print` portal.
   - **Frontend Bundle & Runtime Performance**: Lazy secondary locales (`es`/`ja`/`ko`), shared core `highlight.js` (replacing full `lowlight`), conditional math AST plugins, Vite 8 Rolldown vendor splitting (`index-*.js` reduced **−56.8% gzip**), chat `content-visibility: auto` with `rAF`-throttled scroll scanning, idle polling suppression on hidden tabs, and an `8`-tab LRU payload cap in the Code Reader.
   - **Zero-Telemetry & Security**: zero third-party analytics SDKs or tracking beacons; stored credentials use AES-256-GCM encryption; execution traces maintain tamper-evident SHA-256 hash chains.
   - Supports seamless switching across **Hybrid**, **Remote Backend Only**, and **Local Offline** modes.

## Enforced Architectural Boundaries (`scripts/check_architecture.py`)

1. **Rust Dependency Inversion**: `mateone-core` never depends on `macos`, `windows`, `linux`, `mobile`, `ffi`, or `wasm`.
2. **Java DDD Isolation**:
   - `mateone-domain` contains ZERO Spring, MyBatis, Servlet, or AgentScope imports.
   - `mateone-application` never imports `mateone-infrastructure`, `mateone-interfaces`, or MyBatis-Plus.
3. **Secret Hygiene**: Zero plaintext credentials or private keys in repository source.

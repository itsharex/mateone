# Changelog

All notable changes to MateOne are documented per version in dedicated Markdown files under `docs/releases/`.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased] (0.3.2-SNAPSHOT)

- **Pure-Rust Code & Git Workbench (`/git` / `/code`)**: Added `mateone-git-studio` crate and `/v1/git-studio/**` HTTP APIs delivering an IDE-free 4-tab workbench: **Commit** (IDEA-style changelist, dual Side-by-Side/Unified Diff, hunk stage/unstage/discard, stash/fetch, AI commit-draft & review), **Git Log** (colored SVG commit topology graph, branch/author/path filtering, cherry-pick/revert), **Code Reader** (lazy directory tree, multi-tab GPU-virtualized viewer, on-demand Blame gutter, Quick Open `⌘P`, Repo Search `⌘⇧F`, In-File Find `⌘F`, Symbol Outline `⌘⇧O`, inline edit/save), and **Unified PR Workbench** (GitHub/GitLab/Gitee list/detail/create/comment/merge/checkout). Integrated chat code blocks and PR links directly into the workbench.
- **Context Menus & Automatic Post-Commit Refresh**: Added reusable portal `UiContextMenu` with viewport clamping. Code Reader tabs now support right-click **Close / Close Others / Close Left / Close Right / Close All / Copy Path / File History / Reveal** plus middle-click close and `select-none`. Pending Commit rows support right-click **Open / Stage / Unstage / Discard / Delete File / Add to `.gitignore` / Copy Path / Reveal** with `UiModal` confirmation and automatic `unstage` for staged files. Added unified `refreshRevision` + passive `focus`/`visibilitychange`/tab-switch sync with immediate Rust cache invalidation (`invalidate_status_cache`, `invalidate_branches_cache`, `invalidate_reader_caches`) and `onRepoMutated` save wiring.
- **Artifacts Studio & Three.js PBR 3D Blender Studio (`/artifacts`)**: Added `mateone-artifact-engine` crate, sandboxed `/a/{ref}/` runtime, 11 `artifact_*` MCP tools, version diff/rollback, Blender 3D compilation pipeline, spatial 3D comment pins (`camelCase` anchors), and native Tauri `open_external_url`.
- **Permission Modes & AI Auto-Approval**: Added `default` / `auto` / `bypassPermissions` / `plan` permission selector in the composer, backed by the Rust `auto_reviewer` classifier (loopback-guarded `:8081` bridge, Tier-1 in-workspace edits, sensitive-path escalation) and end-to-end interactive `TurnPermissionCard` wiring across the MCP tool loop and CLI/ACP adapters.
- **Theme, Reading Scale, Framework Loader & Deliverable Export**: Added Eye-Care Green (`护眼绿`) theme preset, moved Projects / Code & Git / Artifacts into the **More** menu by default, fixed reading font-scale (`90%–125%`) to apply directly to Markdown prose, headings, tables, and code blocks, extracted unified `UiProcessLoader` / `UiBrandMark` components, upgraded standalone HTML export to full GFM Markdown (`h1`–`h6`, workspace file-ref link chips, protected inline code, task/nested lists, aligned tables, `overflow-wrap: anywhere`), and replaced broken hidden-iframe printing with top-level `#mo-print-sheet` + Tauri native `desktop_print_webview` (`core:webview:allow-print`).
- **Full-Stack Performance Engineering**: Virtualized giant-repo changelists and bounded branch/index queries (`orca` `49.7k` files / `29.5k` refs / `7,976` changes); switched Rust file reads and untracked diffs to bounded `File::take` inside `spawn_blocking`, `STATUS_CACHE` to zero-copy `Arc`, non-git fallback search to `spawn_blocking`, and PR caches to bounded LRU/TTL eviction (`64` max); lazy-loaded `es`/`ja`/`ko` locales, replaced full `rehype-highlight`/`lowlight` with shared core `highlight.js`, gated math AST plugins, and added Vite 8 Rolldown vendor splitting — shrinking main chunk `index-*.js` from **`3,881 kB` → `1,754 kB` (−54.8% raw, −56.8% gzip)**. Added chat `content-visibility: auto`, `rAF`-throttled scroll scanning, idle polling cleanup, and an `8`-tab Code Reader LRU payload budget. Details in [docs/performance/GIT_STUDIO_AND_WEB_PERF.md](docs/performance/GIT_STUDIO_AND_WEB_PERF.md).

## [0.3.1] - 2026-12-27

Full notes: [中文 (0.3.1.md)](docs/releases/zh-CN/0.3.1.md) · [English (0.3.1.md)](docs/releases/en/0.3.1.md)

- **SSH & Automated Ops Workbench (`/ssh`)**: Pure-Rust crates (`ssh-core` / `ssh-audit` / `ssh-agent-tools` / `ops-platform`), `~/.ssh/config` auto-sync, OS keyring & SSH Agent auth, JumpHost & port forwards, multi-tab/split `xterm.js` WebGL terminal (`8–16ms` micro-batched streaming, Tauri `Channel` + WS), dual-pane SFTP uploader & LF/CRLF editor, high-risk guard with **Adversarial Review** TOCTOU gate, SQLite audit ledger, NDJSON replay, batch ops, and 13 `ssh_*` MCP tools.
- **Remote Connection & Home Gateway**: Single-port Rust remote access engine with pairing unlock gate, Wake-on-LAN (WOL), SSH peer key distribution, lock-free telemetry, zero-buffering proxy, daemon autostart, and stress test report (`docs/performance/REMOTE_ACCESS_STRESS_TEST.md`).
- **Browser Use (MV3 Extension + Isolated Chrome)**: Bundled `apps/chrome-extension` with 6-digit pairing, WS first-frame auth, domain policy & redirect blocking, tab redaction, stale-ref guards, waits, safe uploads, console/network/dialog observability, quick-clip context menus, isolated Chrome CDP backend, bare-URL normalization, automatic `sidebar`/disconnected `my_browser` fallback, and 18 `browser_*` MCP tools.
- **Computer Use & Android ADB**: Full macOS / Windows / Linux 13-fn driver parity, visible app launching with localized aliases (`计算器` → `Calculator` / `calc` / `gnome-calculator`), AX inspection, desktop capture, pointer/keyboard sequences, safety guards (host refusal, hotkey block, password-field refusal, stale snapshot check), Android ADB UI summaries, and 25 MCP tools (73 total on `:8084/mcp`).
- **Direct LLM MCP Tool-Calling Loop**: Added `mcpToolLoop.ts` across Cloud (`/v1/chat/completions`), Local, and BYOK turns with fragmented SSE `tool_calls` assembly, MCP `structuredContent` preference, large base64 stripping, live tool cards, and `ToolsUnsupportedError` fallback.
- **Cloud Gateway, UI Polish & Dependencies**: Improved cloud channel routing/aliases/discounts, left-rail model source logos, frameless desktop titlebar/layout polish, companion starter-prompt truncation (`3e9674b`), scheduler P0 fixes, and Web/Docs/Java/Rust/Docker/CI dependency upgrades.

## [0.3.0] - 2026-12-25

Full notes: [中文 (0.3.0.md)](docs/releases/zh-CN/0.3.0.md) · [English (0.3.0.md)](docs/releases/en/0.3.0.md)

- **Scenario Apps & 3D icons**: 11 built-in apps (including Blender 3D Studio), 3 combo kits, 32 sculpted 3D icons × 10 palettes, and `/app` conversational creation in real chat sessions.
- **Managed Projects & invisible local Git**: Disk auto-discovery, silent local snapshots, isolated Git worktree copies, clean-workspace snapshot diff fallback, and heavy 3D asset `.gitignore` rules.
- **Zero-terminal runner, zero-Cron schedules & built-in runtimes**: One-click Node / Python / static / Blender runner with graceful `SIGTERM` stop, preset-based project schedule card, and `brew`/`winget` runtime installer (`node`, `python3`, `uv`, `git`, `blender`).
- **Real MCP runtime & multimodal preview**: External `stdio`/`http`/`sse` MCP gateway with guided setup, bidirectional Apps ⇄ Plugins ⇄ Skills ⇄ MCP wiring, Three.js `.glb` 3D inspector, and 5-language Blender tutorial + v0.3.0 demo video.
- **Stability & fixes**: ACP tool-loop deduplication, pure-chat sandbox isolation, Magpie routing preference, schedule-concierge guard, `workingDir` sync fix, secret-placeholder cleanup, and test alignment (`14` plugins, `3,506` web locale keys).

## [0.2.1] - 2026-12-24

Full notes: [中文 (0.2.1.md)](docs/releases/zh-CN/0.2.1.md) · [English (0.2.1.md)](docs/releases/en/0.2.1.md)

- **Model picker & deliverables**: Dual-pane searchable model picker, reasoning effort bar, sandboxed HTML preview, Markdown/HTML/PDF deliverable cards, and next-step suggestions.
- **Skills, MCP playground & market**: Always-on capabilities popover, `SKILL.md` import/editing, live MCP tool playground, and 8 role packs with 1-click plugin install.
- **Parallel Squad & clean naming**: In-chat 2-role parallel Squad, `/teams` primary route (with `/orca` compatibility), and `team_*` / `plugin_*` MCP tool names.
- **Companions, group live process & low-res layout**: In-place creation modals, persistent history, live speaker timer/tool cards, abort persistence with real CLI cancellation, and `1024px–1279px` responsive fixes.

## [0.2.0] - 2026-12-22

Full notes: [中文 (0.2.0.md)](docs/releases/zh-CN/0.2.0.md) · [English (0.2.0.md)](docs/releases/en/0.2.0.md)

- **30 local CLIs & 4-way multimodal bridge**: 16 ACP warm pools, broken-shim filtering, batch probes, and OpenAI Chat ⇄ Responses ⇄ Anthropic ⇄ Gemini image translation.
- **Diff review, Arena Pro & 8 IM platforms**: Split/Unified Git Diff, collapsible code blocks, blind Arena with W-L-T leaderboard, visual Cron builder, and 8 branded IM connectors.
- **Signed desktop auto-updates**: Tauri v2 Ed25519-verified updates via GitHub Releases with Gitee fallback (`docs/releases/latest-gitee.json`).
- **Enterprise control plane**: Multi-tenant RBAC guards, Flyway V6/V7 persistence, authenticated SSE sync, outbound IM approvals, and async SSH / cloud sandbox offload.

## [0.1.0] - 2026-12-20

Full notes: [中文 (0.1.0.md)](docs/releases/zh-CN/0.1.0.md) · [English (0.1.0.md)](docs/releases/en/0.1.0.md)

- **Dual-plane workspace**: Initial formal release pairing the local Rust execution plane (`:8081–:8084`) with an optional Java 21 DDD control plane, React 19 UI, and Tauri v2 desktop app.
- **Zero-Java personal mode**: Single-binary launcher (`mateone start`) with 15 initial local CLI peers, Arena PK, SQLite FTS5 memory, Git Diff review, and 5-locale UI.
- **Local Cron scheduler & signed installers**: Persistent `~/.mateone/schedules.json` Cron scheduler and signed macOS / Windows / Linux installers.

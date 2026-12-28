# Git Studio, Bundle Slimming & Runtime Performance Report

This report records the concrete architecture changes and measured before/after benchmarks from the `0.3.2-SNAPSHOT` optimization cycle (`f1935bb`, `c7468d8`, `96ec1f0`, `8e9ccdc`).

## 1. Frontend Main Bundle & Code-Splitting Benchmarks

Measured on `npm --prefix apps/web run build` (`vite v8.4.6` / Rolldown):

| Artifact / Metric | Before | After | Delta |
| --- | ---: | ---: | ---: |
| Main chunk `index-*.js` (raw) | `3,881.37 kB` | `1,753.92 kB` | **−54.8%** |
| Main chunk `index-*.js` (gzip) | `1,133.31 kB` | `490.12 kB` | **−56.8%** |
| `GitStudioView-*.js` (raw) | `253.88 kB` | `168.29 kB` | **−33.7%** |
| Production build time | `603 ms` | `482–581 ms` | **−4% to −20%** |

### Key Changes (`c7468d8`)
1. **Lazy secondary locales**: `en.json` and `zh-CN.json` stay synchronous for zero-flash startup and sync unit tests; `es.json` (`259.03 kB`), `ko.json` (`278.81 kB`), and `ja.json` (`294.99 kB`) load on demand via `ensureLocaleLoaded()` with in-flight promise deduplication.
2. **Removed duplicate `rehype-highlight` / `lowlight` pack**: Replaced `rehype-highlight` (37 languages) in `RichAnswerCard.tsx` with the shared `highlight.js/lib/core` registry in `syntaxHighlight.ts` (adding `diff`, `kotlin`, `swift`, and common aliases), keeping syntax highlighting in a shared `vendor-hljs` chunk (`99.06 kB` / gzip `34.29 kB`).
3. **Conditional math AST plugins**: `MarkdownChunkView` enables `remarkMath` and `rehypeKatex` only when a chunk contains `$`, `\(`, or `\[`, skipping math AST passes on normal prose and code.
4. **Vite 8 Rolldown vendor splitting**: Explicit `build.rolldownOptions.output.codeSplitting.groups` isolates `vendor-katex` (`296.96 kB`), `vendor-markdown` (`170.19 kB`), and `vendor-hljs` (`99.06 kB`).

## 2. Giant-Repository Git Studio Benchmarks

Tested against the local `orca` repository (`~49.7k` files, `~29.5k` refs, `7,976` pending changes) on an isolated runtime instance (`:18082`):

| Endpoint / Operation | Before | After (Warm / Filtered) | Mechanism |
| --- | ---: | ---: | --- |
| `GET /v1/git-studio/branches?localOnly=true` | `8.79 MB` / `2.05 s` | `397 B` / `1.5 ms` | Bounded parallel ref listing + `BRANCHES_CACHE` |
| `GET /v1/git-studio/files-index?q=...&limit=60` | `3.47 MB` | `3.72 KB` / `3.1 ms` | Server-side basename-priority filtering + `INDEX_CACHE` |
| `POST /v1/git-studio/log` | `1.05 s` | `0.46 s` | Default `HEAD` (`limit: 40`) instead of `--all` |
| Changelist & directory badges | Full DOM / O(N) scans | O(1) lookup + virtualized | Pre-aggregated `dir_status_map` + `useVirtualRows` (`38px`) |

### Key Changes (`f1935bb`, `8e9ccdc`)
- Virtualized `GitCommitPanel` changelist (`CHANGE_ROW_HEIGHT = 38`), `GitDiffViewer`, `GitLogPanel`, and `GitCodeReaderPanel`.
- Defaulted `GitBranchPicker` to `localOnly: true`, `GitLogPanel` to current `HEAD`, and `codeOutline.ts` to skip non-code data/lock formats (`yaml`, `json`, lockfiles).
- Introduced unified framework loading component `UiProcessLoader` / `UiBrandMark` (`panel`, `inline`, `overlay` variants, 7 scenes) across Git Studio views.

## 3. Rust I/O, Zero-Copy Caching & Bounded Memory

| Area | Before | After |
| --- | --- | --- |
| Large file open (`reader.rs`) & untracked diff (`diff.rs`) | Full `std::fs::read` before truncating; untracked diff ran on Tokio async worker | Streaming bounded `File::take(max + 1)` inside `tokio::task::spawn_blocking` (strict `≤ 2 MB + 1 B` allocation) |
| `STATUS_CACHE` lookup (`status.rs`) | Cloned both `file_map` and `dir_map` on every lookup | `Arc<HashMap<String, String>>` zero-copy `Arc::clone` + `cached_file_status(root, rel)` single-key lookup |
| Non-Git fallback search (`reader.rs`) | Synchronous directory walk + `std::fs::read` on Tokio thread | Offloaded to `spawn_blocking` with bounded `File::take(512 KiB)` |
| PR API caches (`pr.rs`) | TTL check on read only; unbounded growth | `insert_bounded_cache` evicts expired entries and caps each cache at `64` entries |
| Post-mutation cache freshness (`ops.rs`, `reader.rs`, `status.rs`) | 10–15 s stale window after commits/saves | Immediate `invalidate_status_cache`, `invalidate_branches_cache`, and `invalidate_reader_caches` after every mutating op |

## 4. Runtime UI Fluency & Memory Caps (`96ec1f0`, `8e9ccdc`)

- **Long chat scroll isolation**: Applied `.mo-chat-msg-item { content-visibility: auto; contain-intrinsic-size: auto 220px; }` to persisted user/assistant turns (excluding live streaming bubble) and moved scroll `querySelectorAll` + `getBoundingClientRect` scanning into a single `requestAnimationFrame` per frame with state deduplication.
- **Idle polling cleanup**: Removed the redundant `2.5s` `setInterval` in `WorkspaceProjectPill.tsx` (now pure event + `visibilitychange`), and guarded `SettingsBrowserAutomationSection.tsx` and `ProjectAppRunnerBar.tsx` intervals with `if (!document.hidden)`.
- **Code Reader tab memory cap**: `evictInactiveTabPayloads` keeps file content & Blame for the active tab, all `dirty` tabs, virtual chat snippets, and up to `8` most recently accessed inactive tabs; older background tabs release payloads and transparently re-hydrate on click.
- **Zero-flicker auto-refresh**: `computeGitStatusSignature` fingerprints repo state so passive `focus` / `visibilitychange` / tab-switch checks bump `refreshRevision` only when `HEAD`, branch, ahead/behind, or changed files actually differ.

## 5. Verification Summary

- Rust: `cargo test --manifest-path rust/Cargo.toml -p mateone-git-studio` (`4/4` unit + `5/5` integration tests passed).
- Web: `94/94` test files, `433/433` tests passed; `tsc --noEmit && vite build` green.
- Desktop: `arm64` Release sidecar (`21M`) and Tauri v2 `.app` (`46.92 MiB`) verified live on `:8081` / `:8082`.

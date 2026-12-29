# Replace 6 Standalone Developer Tools: SSH, Database, API, and Git Clients in One App

Setting up a fresh laptop usually starts with installing an SSH client, a database GUI, an API tester, a Git desktop app, and bookmarking half a dozen online JWT or Cron websites. MateOne runs all of those utilities inside one pure-Rust desktop workspace so you keep one memory footprint and stop copy-pasting stack traces across six windows.

![MateOne main workspace with the expanded More menu holding Projects, Code & Git, Database, API Studio, Artifacts, and SSH Ops.](../../../public/tutorials/v032/mateone-v032-chat-table-theme.png)

## Six Window Switches That Break Focus

Investigating a slow checkout endpoint rarely stays in one app. You tail container logs in a terminal, hop through a JumpHost in an SSH client, run `EXPLAIN` in a database GUI, replay a token-protected call in an API client, check Blame in a Git tool, and paste a JWT into a random web page. Most of the wasted time goes into copying IDs, SQL snippets, and headers from one window to another.

## Which Standalone Tools MateOne Replaces

| Daily Utility | Built-In Entry | What You Stop Doing |
| --- | --- | --- |
| SSH / SFTP client | More → SSH Ops | Reads your local SSH config, WebGL split terminals, SFTP drag upload, high-risk command guard |
| Database GUI client | More → Database | Pure-Rust access to 7 databases, multi-tab SQL, ER diagrams, and anti-bypass security audit |
| API testing client | More → API & QA Studio | Environment variables, 4 assertions, cURL/OpenAPI import, automatic header redaction |
| Git GUI & quick reader | More → Code & Git | Virtualized changelist, SVG commit graph, on-demand Blame, GitHub/GitLab/Gitee PRs |
| Online converters & port apps | ⌘K → Offline DevToolkit | Local-only JWT, Cron, JSON Diff, Regex, timestamps, and guarded local port cleanup |
| Scattered CLI terminals | Main chat workspace | Drives 30 local coding CLIs with permission modes and force-quit auto-resume |

## First-Day Setup in Ten Minutes

1. Open **More → Code & Git**, pick your active repository, and walk through the [Code & Git workbench](../workspace/diff-review.md). Set **Open With → MateOne** for quick source and Markdown inspection.
2. Open **More → Database** and run auto-discovery against your workspace `.env` or `docker-compose.yml` to hook up local databases; see [Multi-Database Workbench](../workspace/workbench-tools.md).
3. Press `⌘K` to launch the **Offline DevToolkit** for JWT decoding, regex checks, Cron previews, or freeing stuck ports; double-click the header to embed it fullscreen on the right side. See [API & DevToolkit](../workspace/workbench-tools.md).

## Why Consolidation Also Improves Security

- **Secrets stay on disk**: SSH auth reuses the OS keyring and SSH Agent, JWT/codec tools never hit remote sites, and API history redacts sensitive headers with `0600` file permissions.
- **Explicit guardrails**: Database writes pass an AST guard and TOCTOU approval tokens, risky server commands pause behind an adversarial review card, and CLI runs respect your composer permission mode.
- **Light local footprint**: The execution plane is pure Rust with zero OpenSSL system dependencies, requiring no Java server for solo development.

## Quick Self-Check

- Remove duplicate utility apps you no longer open while keeping your primary compiler or heavy IDE if needed.
- Register active repositories under **More → Projects** so local snapshots capture each change safely.
- Pick Light, Eye-Care Green, or Dark theme and reading scale under Appearance before long review sessions.

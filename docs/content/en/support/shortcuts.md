# Shortcuts & Slash Commands

Quick reference for all keyboard shortcuts, the 14 built-in slash commands, and `@` context triggers across the MateOne desktop and web apps.

## Global & Workspace Shortcuts

| Action | macOS | Windows / Linux | Context |
| --- | --- | --- | --- |
| Command Palette / Offline Toolkit | `⌘K` | `Ctrl+K` | Global |
| Toggle Left Sidebar | `⌘B` | `Ctrl+B` | Workbench |
| Toggle Right Code & Terminal Inspector | `⌘\` | `Ctrl+\` | Chat workspace |
| Find in Conversation | `⌘F` | `Ctrl+F` | Chat workspace |
| Send Message | `Enter` | `Enter` | Composer |
| New Line | `Shift+Enter` | `Shift+Enter` | Composer |
| Stop Active Stream | `Esc` | `Esc` | Streaming (no modal open) |
| Run SQL / Commit / Submit Diff Note / Save Edit | `⌘Enter` | `Ctrl+Enter` | SQL / Git / Diff / Inline edit |
| Save Remote SFTP File | `⌘S` | `Ctrl+S` | SSH SFTP editor |
| Undo / Redo Image Annotation | `⌘Z` / `⌘Y` | `Ctrl+Z` / `Ctrl+Y` | Image lightbox |

## 14 Built-in Slash Commands

Type `/` inside the composer to invoke any built-in command:

| Command | Kind | Action |
| --- | --- | --- |
| `` `/new` `` | Action | Start a fresh conversation |
| `` `/connect` `` | Template | Configure IM bots, model APIs, remote backends, or scan local CLIs |
| `` `/hire` `` | Template | Create an AI companion bound to a local CLI |
| `` `/app` `` | Action | Create or customize a scenario app in chat |
| `` `/task` `` | Template | Create a tracked task, goal, or scheduled check |
| `` `/goal` `` | Template | Create or inspect long-horizon goals with checkpoints |
| `` `/files` `` | Action | Open the workspace file browser on the right |
| `` `/diff` `` | Action | Inspect current Git Diff changes on the right |
| `` `/terminal` `` | Action | Open the guarded workspace terminal |
| `` `/workflow` `` | Action | Run or create deterministic workflows (`.mateone/workflows`) |
| `` `/db` `` | Action | Open the multi-database connector (auto-discover & AST-guarded SQL) |
| `` `/review` `` | Action | Attach `@git-diff` and start a code review |
| `` `/handoff` `` | Action | Switch engines (Claude Code / Codex / Pi / ACP) mid-session |
| `` `/compact` `` | Action | Compact a long chat into a structured summary checkpoint |

## `@` Context Triggers

Type `@` to attach minimal scoped context:

| Trigger | Attached Context | Example |
| --- | --- | --- |
| `@file` | Fuzzy-matched workspace file | `@file src/router.ts` to trace a route |
| `@git-diff` | Current uncommitted Git diff | Pair with `` `/review` `` before committing |
| `@bot` | Specific companion role and skills | Hand off a subtask in a group chat |
| `@memory` | Entries from local `memory.db` | Reuse repo conventions and decisions |
| `@skill` | Saved `SKILL.md` procedure | Follow a repeatable runbook |
| `@mcp` | `:8084/mcp` or external MCP tool metadata | Explicitly attach a tool to the turn |

## Next Steps

- Engine switching and credential modes: [Unified CLI Management](../workspace/cli-management.md)
- Diff inspection and inline comments: [Diff Review & Code Apply](../workspace/diff-review.md)
- Built-in DB, API, and toolkit modules: [Integrated Dev Workbench](../workspace/workbench-tools.md)

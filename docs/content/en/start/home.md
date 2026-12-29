# MateOne · Many agents, one workspace

Start with one model. Compare two answers in Arena, then use a local coding CLI to trace a bug and review the patch line by line.

[3-min quickstart](quickstart.md) [Why MateOne](product.md) [Local DLP](../security/dlp.md)

## 01　How the workspace reaches your files

![01　How the workspace reaches your files](../../../public/diagrams/home-0.webp)

**Workspace** Hybrid mode uses separate paths for team chats and local files. Select a node to trace a request. [Architecture](../support/architecture-dev.md)

**Java** Handles accounts, shared chats and workflows. A remote backend can also call its own Rust services. [Connections](../support/config-schema.md)

**Rust** The desktop engine handles Git, files, CLIs and MCP tools. Magpie can forward requests to the cloud. [Local tools](../models/supported-clis.md)

## 02　Two companions investigate one bug

![02　Two companions investigate one bug](../../../public/diagrams/home-1.webp)

**Assign** Undo disappears after six seconds instead of ten. Confirm permissions and paths before Plan & Run starts work. [Agent Teams](../workspace/automation-and-goals.md)

**Code** Ask one companion to locate the handler that cancels the previous timer when another note is deleted. [Chat tips](../workspace/cli-management.md)

**Test** Delete Report at zero seconds and Budget at six. Restore Report at nine. Budget should have seven seconds left. [Example](product.md)

**Review** Check both reports and run the test against the fix. Attach feedback to the relevant lines. [Review changes](../workspace/diff-review.md)

## Recent updates

- [Start locally](quickstart.md) Zero-Java, zero-telemetry solo mode managing 30 coding CLIs (16 ACP warm-pooled).
- [Background Cron in local mode](../workspace/automation-and-goals.md) Schedules keep firing on the local Rust runtime even after closing the tab.
- [Parallel chats, multimodal & Arena PK](../workspace/cli-management.md) 4-way image translation, Blind Mode, inline Diff, W-L-T leaderboard, `.md` export, and queued follow-ups.
- [Inline feedback](../workspace/diff-review.md) Select lines in a diff and review your notes before sending.

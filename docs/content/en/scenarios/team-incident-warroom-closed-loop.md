# Dev, QA, and Ops in One Workspace: Resolving a Live Incident in 15 Minutes

At 4:40 PM on Thursday, payment-callback latency spikes to four seconds. Instead of bouncing screenshots between chat, an SSH client, a DB GUI, a Git app, and an API tool, this 15-minute timeline shows how MateOne lets QA, backend, and ops investigate, patch, and verify inside one auditable workspace.

![MateOne Code & Git studio pinpointing the regression commit with side-by-side diffs.](../../../public/tutorials/v032/mateone-v032-git-studio.png)

## 16:40–16:44: QA Pins Down the Slow TraceID in Unified Logs

Right after the alert fires, QA opens **More → SSH Ops → Unified Logs**, filters by endpoint and `TraceID`, rules out container restarts, and spots the delay inside an `order_settlement` aggregation query; see [API & DevToolkit](../workspace/workbench-tools.md).

## 16:45–16:47: Backend Confirms the Missing Index Read-Only

Backend opens **More → Database** (see [Multi-Database Workbench](../workspace/workbench-tools.md)) and runs `db_explain` in read-only mode. The new filter added this week misses the composite index and triggers a full table scan. Every statement lands in the SHA-256 hash-chained audit ledger.

![MateOne Database Workbench with SQL console, inspection, and security audit ledger.](../../../public/tutorials/v032/mateone-v032-database.png)

## 16:48–16:51: Trace Blame, Apply a Minimal Fix, and Open a PR

- Inside **More → Code & Git** (see [Code & Git workbench](../workspace/diff-review.md)), turn on Blame to locate the exact commit introducing the unindexed clause.
- Add the index migration and test check, verify the side-by-side Diff, commit, and open the PR from the unified PR tab.

## 16:52–16:55: Replay API Assertions and Archive Evidence

- Once deployed to staging, QA replays the webhook request in **API & QA Studio** with `max_latency_ms` assertions, confirming P95 dropped from 4.1s to 120ms.
- Export redacted log snippets, audit references, and the PR link for post-mortem notes—keeping secrets and raw customer rows out of public chat.

## Post-Incident Checklist

- Build the timeline directly from **Audit & Replay** and **Security & Audit** instead of memory.
- Run the database health inspection workflows to catch similar missing indexes across sibling tables.
- Add the affected endpoint to your mandatory pre-release assertion collection.

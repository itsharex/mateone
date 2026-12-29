# QA Accessing Staging Servers via SSH: Pinpoint Intermittent 500s With Unified TraceID Logs

Filing a bug ticket with only a frontend screenshot forces developers to dig up logs themselves. With MateOne, QA engineers can connect read-only to staging hosts without a separate SSH app, filter Docker, K8s, and database audit logs by `TraceID` inside **Unified Logs**, and hand developers exact stack traces and file/line leads.

![MateOne Unified Logs tab inside SSH Ops filtering aggregated logs by level, keyword, and TraceID.](../../../public/tutorials/v032/mateone-v032-ops-containers.png)

## Scenario: An Intermittent Staging 500 Developers Cannot Reproduce

One in ten checkout clicks on staging returns `500`. Waiting for an engineer to SSH in and copy logs eats half a day—and by then rotating log files may have already overwritten the failure.

## Connect Read-Only Without Risking Shared Environments

1. Open **More → SSH Ops** and pick the synced staging host or JumpHost profile.
2. Auth reuses the OS keyring and SSH Agent; any restart or file-modification command pauses behind the adversarial review gate documented in [SSH adversarial ops](../playbooks/ssh-adversarial-ops.md).
3. Check **Containers & K8s** first to rule out rolling restarts or OOM crashes during your test run.

## Search Across Containers and DB Audits by TraceID

- Switch to **Unified Logs** and pick Docker, K8s, database security audit logs, or safe local `.log`/`.jsonl` files.
- Enter the failing `TraceID` or exception keyword; JSON log lines parse automatically while sensitive OS paths stay blocked. See [API & DevToolkit](../workspace/workbench-tools.md).

## Hand Filtered Errors Straight to AI Root-Cause Attribution

- Click **Attribute Error with AI** to carry the exact failing log snippet into chat.
- With the source repo linked, MateOne maps the stack trace to concrete files, lines, and triggering inputs so bug reports contain actionable evidence instead of guesswork.

## Quick Post-Triage Checklist

- Stick to read-only inspection so shared staging stays stable for other testers.
- Paste the redacted `TraceID` log snippet right into the bug ticket.
- Record the exact timestamp when you spot lock waits or pool exhaustion for backend follow-up.

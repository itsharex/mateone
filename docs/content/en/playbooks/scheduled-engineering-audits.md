# Automated Engineering Audits & Nightly Maintenance

Broken doc links, stale dependencies, flaky tests, and drifting skills slip through when checked only by memory. Offload **read-only audits** to `/scheduler` or zero-Cron project cards so you start each morning with a concise triage digest.

## Which Checks Belong in Nightly Read-Only Schedules

- **Docs & link integrity**: Confirm translated headings, links, and static prerenders still pass.
- **Cross-platform guards**: Verify zero production `unwrap()`, file size caps, and OS driver parity.
- **Skill & dependency drift**: Flag obsolete commands inside `/skills` ([Skill compounding](./skill-compounding.md)) or outdated packages.
- **Regression test digest**: Summarize failing specs tied to recent commits—**never auto-commit or auto-merge**.

## Zero-Cron Project Cards vs Visual `/scheduler`

- **Single project routine**: Pick a preset (`Daily 08:30`, `Weekdays 09:00`, `Hourly`) inside the project overview card—no Cron syntax needed.
- **Cross-project automation**: Use `/scheduler` (see [Scheduled tasks](../workspace/automation-and-goals.md)) with the visual Cron builder and script mode; run history survives even after deleting a job.

## Prompt Template for Actionable Morning Digests

```text
Run a read-only engineering audit. Do not edit files, commit, or push.
Execute in order:
1. git log -n 10 --oneline
2. python3 docs/check.py
3. python3 scripts/check_automation_cross_platform.py

Return a morning digest under 20 lines:
- Status: PASS / FAIL (exact failing lines only).
- Include suggested fix steps and P0/P1 severity only when something fails.
- If everything passes, reply in one line: "Audit passed" + runtime.
```

## Route Findings to IM & Human Approvals

- In team setups, forward audit alerts to IM channels (Feishu/DingTalk/Slack) so issues show up where you already work.
- Trigger fixes intentionally and pass release actions through `/workflows` ([Workflow approvals](../workspace/automation-and-goals.md)) so automation discovers issues while humans decide what ships.

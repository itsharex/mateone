# Safe SSH Ops & Adversarial Review in Production

Letting an agent run raw shell commands on production servers risks a stray `rm`, bad restart, or overwritten config. Inside MateOne `/ssh`, stick to three steps: **observe read-only → approve through Adversarial Review → audit & replay**.

## Connect Hosts and JumpHosts Safely

- Open `/ssh` to auto-sync `~/.ssh/config`, favoring OS keyring and SSH Agent auth instead of plaintext passwords.
- Multi-hop JumpHosts and port forwards run inside the pure-Rust engine. Group hosts first when running read-only batch checks.
- Apply the same P0/P1 mindset from [Adversarial review](./adversarial-review.md) before approving any remote change.

## Observe First: Read-Only Metrics, Logs & Containers

During an incident, restrict the agent to read-only inspection tools first:

```text
Diagnose why prod-app-01 is responding slowly using read-only checks only. Do not restart services or edit configs.
Check in order:
1. CPU, memory, disk free space, and load (`ssh_metrics`).
2. Last 200 lines of error logs (`ssh_logs`).
3. Container or service status (`ssh_containers` / `ssh_service` status).
Return a table of facts, suspected causes, and proposed next steps (submit changes for review—do not execute them).
```

## Change Safely via Adversarial Review Card & SFTP Editor

- Destructive commands, config edits, and critical service changes automatically pause on an **Adversarial Review card**.
- Inspect the command/script, highlighted risks, blast radius, and Diff preview before approving; tweak scripts in the SFTP editor (LF/CRLF handled automatically).
- For high-impact rollouts, record sign-off through [Workflow approvals](../workspace/automation-and-goals.md).

## Audit Ledger and Session Replay

1. Every command is logged in the SQLite audit ledger (with secrets redacted) and searchable by host, date, and risk level.
2. Replay incidents or share troubleshooting walkthroughs from the built-in session player or export `.cast` recordings.
3. Move routine read-only checks into [Automated engineering audits](./scheduled-engineering-audits.md).

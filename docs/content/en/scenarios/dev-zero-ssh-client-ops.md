# No Standalone SSH Client Needed: Debug 502 Errors, SFTP, and Containers in MateOne

When an API gateway starts throwing intermittent `502 Bad Gateway` errors, engineers usually juggle a commercial SSH client, an SFTP app to edit Nginx configs, and a separate terminal for Docker or Kubernetes. MateOne combines pure-Rust SSH, dual-pane SFTP, container/K8s views, and unified logs in one place with explicit review gates before risky commands run.

![MateOne Ops workbench uniting unified logs, Containers & K8s, SFTP, and WebGL terminals inside one tab bar.](../../../public/tutorials/v032/mateone-v032-ops-containers.png)

## Scenario: Friday Evening 502 Spike

An alert says checkout requests are returning 4% `502` responses. You are on a fresh laptop with no standalone SSH client installed and no desire to upload production keys to a third-party cloud tool. You have five minutes to tell whether an upstream container is OOM-looping or Nginx timed out.

## Connect Through Your JumpHost With Zero Extra Setup

1. Open **More → SSH Ops**. MateOne automatically reads `~/.ssh/config`, including `ProxyJump` hosts and port forwards.
2. Authentication reuses the OS keyring and SSH Agent so private keys never get copied into plain text fields.
3. Open tabbed or split `xterm.js` WebGL terminals; output uses `8–16ms` micro-batching so fast log tails stay responsive.

## Inspect Containers, Search TraceIDs, and Edit Remote Configs

- Open **Containers & K8s** to check restart loops or unhealthy pods. Every ID, namespace, and pod name passes strict regex validation with zero `sh -c` concatenation.
- Switch to **Unified Logs**, enter the failing `TraceID`, and search Docker, K8s, and database audit records together. Hand the filtered errors straight to an agent for root-cause attribution.
- If `proxy_read_timeout` needs adjustment, edit the remote file inside **SFTP Files** directly (LF/CRLF line endings are preserved automatically).

## Guardrails Against Costly Typos

Giving an agent server access works only with strict boundaries:

- **Read-only first**: Metrics, logs, and container status probes run without granting mutation rights.
- **Adversarial review card**: Any config edit, service restart, or risky flag pauses for human inspection of the exact command and risk rationale; see [SSH adversarial ops](../playbooks/ssh-adversarial-ops.md).
- **Audit ledger & replay**: Commands are redacted and logged to SQLite with full terminal playback for post-incident reviews.

## Quick Checklist

- Group staging and production hosts for safe read-only batch checks.
- Missing local Docker or `kubectl` runtimes degrade cleanly without errors; see [API & DevToolkit](../workspace/workbench-tools.md).
- Watch Host Metrics for a minute after any restart to verify error rates and load settle.

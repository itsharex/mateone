# Code Anywhere on Your Home Workstation: Remote Gateway, `/goal` Loop & Force-Quit Resume

Leaving heavy builds on a powerful home machine while continuing from a light laptop or phone browser usually breaks down in two ways: fragile remote setup and long tasks vanishing if the app restarts. MateOne handles both with a single-port home gateway, session-bound `/goal` loops, Codex prewarming, and automatic force-quit resume.

![MateOne Status & Devices panel showing host details, paired devices, LAN status, and home remote gateway.](../../../public/tutorials/v032/mateone-v032-devices.png)

## Scenario: Leaving Mid-Refactor While Tests Keep Running

You kick off a multi-module refactor and full test suite on your home workstation twenty minutes before commuting. You want to check progress from the road, wake the machine if it sleeps, and never lose half-finished work after an unexpected restart.

## Turn On the Single-Port Home Gateway

1. Open the bottom-left account pill or **Settings → Remote Connection** and enable Home Remote Access behind the pairing unlock gate. Toggle remote desktop, remote terminal, and SSH key distribution independently.
2. Paired devices sync live status, versions, and topology over SSE with priority grouping and Wake-on-LAN (WOL).
3. See [Desktop app](../start/quickstart.md) for installer details and [Artifacts & Devices](../workspace/automation-and-goals.md) for device controls.

## Track Verifiable Milestones With `/goal`

- Run `/goal` in chat with concrete completion criteria (for example, “all unit tests pass with zero type errors”) to keep the session advancing step by step.
- Transient failures trigger automatic backoff recovery and safety-net summaries instead of burning tokens endlessly.

## Codex Prewarm Pool and Force-Quit Auto-Resume

- **Lower wait times**: Codex CLI uses a `600s` TTL `app-server` prewarm pool, live lifecycle phase indicators, and a rolling command output tail, replacing scary red retry walls with calm amber indicators.
- **Interrupted task recovery**: After a force-quit or restart, unfinished tasks auto-resume cleanly while cold start stays fast.

## Security Habits When Working Remotely

- Keep remote desktop and terminal toggles off when you do not actively need them.
- Always run long refactors inside a managed project or isolated branch for safe snapshot rollback.
- Verify sleep/WOL settings on your home machine before heading out.

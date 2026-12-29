# Context Budgets & Project Memory: High-Signal Prompting

Bigger context windows do not fix noisy prompts. Stuffing unrelated logs, old threads, or entire folders into chat drowns out key constraints. Feed only relevant files with `@` and store durable rules in `/memory` to get sharper, faster, cheaper answers.

## Surgical Context with `@` and Extra Dirs

1. Confirm the active directory with `/files`, and mount Extra Dirs only when cross-repo context is genuinely required.
2. Attach 2–4 directly relevant files via `@` instead of asking the agent to scan everything blindly.
3. Keep pasted logs tight—trim repetitive lines and keep the real stack trace and final 30 lines.
4. See [Chat tips](../workspace/cli-management.md) for attachment and long-paste controls.

## Write High-Signal `/memory` Rules

Move conventions that keep repeating across sessions into compact memory notes. Keep one topic per note:

```text
Title: Rust Runtime Error-Handling Rules
Scope: rust/crates/agent-runtime/**
Must follow:
- Never use .unwrap() or .expect() in production paths; return Result or structured errors.
- Never leak absolute paths, tokens, or env secrets in external responses.
Verify: python3 scripts/check_automation_cross_platform.py
```

Keep one-off debugging notes out of memory. Multi-step reusable procedures belong in a skill — see [Skill compounding](./skill-compounding.md).

## Track Context Usage and Reset Early

- Click the top usage pill to inspect how much context goes to instructions, history, and tool output.
- Start a fresh thread with `/new` as soon as a distinct task is complete so stale tool output stops taxing every turn.
- Use `/clear` to wipe the current composer draft and attached chips without discarding history.
- Always open a new conversation when switching repositories to stop old names, ports, or conventions from leaking.

## 3 Habits That Keep Signal High

- **One thread, one goal**: Keep bug fixes separate from release notes or unrelated refactors.
- **Prune dead ends**: After a failed hypothesis, start fresh and state what is already ruled out using [4-part prompt engineering](./prompt-engineering.md).
- **Summarize big outputs**: Ask for concise tables or saved files instead of dumping hundreds of raw lines into chat.

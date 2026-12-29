# Mechanical Gates + Adversarial Code Review Loop

Asking the same coding thread to review its own patch rarely catches its blind spots. Pair **deterministic mechanical gates** (build, tests, static checks) with a **separate read-only adversarial reviewer** focused strictly on semantic bugs machines miss.

## Run Mechanical Gates First

Before running `/review`, pass typecheck, unit tests, and these read-only Git checks in the same checkout:

```bash
git status --short
git diff --stat
git diff --cached --stat
```

Let tooling catch formatting, unused imports, and compiler errors. Remember: `/review` sends **unstaged** diffs immediately; inspect staged edits under the Staged tab in `/diff` (see [Code review](../workspace/diff-review.md)).

## Grade Findings with P0 / P1 / P2

| Level | Criteria | Action |
| --- | --- | --- |
| **P0 Blocker** | Crashes, data loss, secret/auth leaks, broken upgrades, cross-OS failures | Must fix before merge |
| **P1 Must fix** | Real logic bugs, concurrency races, swallowed errors, missing regression tests | Fix in this round |
| **P2 Optional** | Style preferences, naming taste, speculative tweaks | Suppress by default |

Focus review on five classes: **silently swallowed exceptions**, **auth/validation bypasses**, **Windows/macOS/Linux path or newline mismatches**, **async races and leaks**, and **backward compatibility with old configs or data**.

## Read-Only Adversarial Reviewer Prompt

Start a fresh session—or save a read-only reviewer companion in `/bots`—and paste this prompt:

```text
Act as an independent read-only adversarial reviewer. Do not modify any files.
Assume this diff contains real bugs. Report only P0 (crash/security/data loss/cross-OS failure) and P1 (logic bug/race/swallowed error/missing test).
Ignore style preferences and speculative refactors (P2).

Every finding must include 4 items:
1. Severity (P0 / P1) and exact file:line.
2. Minimal trigger path or repro steps.
3. Why automated checks missed it.
4. Minimal fix direction plus a test case that fails before the fix.

If you lack direct code evidence, list it under "Needs verification" instead of guessing.
```

Chain real bugs into [Evidence-driven debugging & TDD](./tdd-bug-hunting.md), or automate handoffs with [Multi-agent role handoffs](./multi-agent-handoff.md).

## Close the Loop with Line-Level Annotations

1. In `/diff`, click each affected line to attach comments for confirmed P0/P1 findings (`Cmd/Ctrl+Enter` to save).
2. Bundle all comments plus any failing test output into one revision prompt back to the implementation thread.
3. Re-run mechanical gates and inspect the updated `/diff` to verify no unrelated edits slipped in.

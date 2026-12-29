# Plan Before Code: Two-Stage Specs & Scope Control

The bigger the feature, the worse it goes when an agent jumps straight into editing. Split complex work into **Stage 1 (read-only spec)** and **Stage 2 (approved implementation)** to catch wrong directions before any file changes.

## When to Split Planning from Coding

- The task touches **more than 3 files** or crosses frontend, Rust, and Java layers.
- It alters database schemas, auth/permissions, public API contracts, or existing user data.
- Edge cases (timeouts, retries, empty states, rollback) are not settled yet.

For a single-line typo or obvious fix, skip the ceremony and follow [4-part prompt engineering](./prompt-engineering.md) directly.

## Stage 1: Read-Only Spec Prompt

Switch permissions to read-only `Plan` mode, type `/plan`, and ask for a compact, reviewable spec before editing anything.

```text
Investigate read-only. Do not modify any files yet.
Goal: Add an "auto-scroll logs / pause scroll" toggle to the project runtime log viewer.

Return a compact spec containing only these 5 sections:
1. Exact files to change (what changes in each, rough line count).
2. Non-goals (what we intentionally leave untouched).
3. Invariants to preserve (e.g. scrolling up manually must never snap back down).
4. Edge cases & fallbacks (empty logs, truncated large output, unmount cleanup).
5. Verification plan (exact unit tests or manual checks to run).
```

## What to Check Before Approving the Spec

Do not reply "looks good" on autopilot. A one-minute check catches most rework:

1. **Missing callers**: Confirm every consumer of a changed type, prop, or endpoint is listed.
2. **Over-engineering**: Cut new dependencies, new DB tables, or global stores if local state solves it.
3. **Executable verification**: Reject vague "run tests" lines; require exact test paths or pass/fail steps.

## Stage 2: Lock Scope and Slice Execution

Once satisfied, switch to edit mode and unlock only the current slice:

```text
Spec approved. Execute step 1 only (log component and its unit test).
Do not touch files outside the agreed list. Run the tests, paste the output, and stop at /diff for review.
```

For large features, split delivery into 2–4 independently revertible slices and inspect `/diff` after each one. See [Chat tips](../workspace/cli-management.md) and [Safe legacy refactoring](./legacy-refactoring.md) for rollback discipline.

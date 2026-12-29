# Evidence-Driven Debugging & Regression TDD Loop

The easiest way to ship broken fixes is letting an agent patch code on the first hunch and declare "should be fixed." Follow a strict four-step loop: **separate facts from guesses → write a failing test → minimal green fix → anti-cheating diff check**.

## Separate Code-Proven Facts from Hypotheses

Before editing anything, ask the agent to split its findings into two buckets:

- **Proven by code**: backed by exact `file:line` references and call order.
- **Unverified hypotheses**: anything needing logs, live API payloads, or runtime state.

If there is no direct evidence yet, gather logs or a minimal repro first.

## Step 1: Reproduce with a Failing Test First

Type `/test` to draft the request, or paste this template:

```text
Write only the smallest test that reliably reproduces this bug. Do not edit production code yet.
Repro: Delete note A, then note B; undo B at 9s and assert note A is still undoable at 9.5s.
Run the test and paste the real failing (Red) output and assertion line.
```

**Seeing the test fail before the fix is mandatory.** A test that passes before any change proves nothing.

## Step 2: Minimal Fix & Anti-Cheating Check

Once Red is confirmed, allow the smallest possible production fix:

```text
Red failure confirmed. Apply the minimal fix to make the test pass (Green).
Strictly forbidden:
1. Deleting, skipping, or weakening new or existing test assertions.
2. Swallowing errors with empty try/catch blocks to hide the root cause.
3. Refactoring unrelated functions.
Paste the real test output and stop at /diff for review.
```

## Step 3: Regression Check & Root-Cause Summary

- Run the full test suite for the touched module so fixing A never breaks B.
- Check `/diff` carefully to verify no assertions were weakened or bypassed (see [Code review](../workspace/diff-review.md) and [Adversarial review](./adversarial-review.md)).
- For fragile legacy code, lock existing behavior first following [Safe legacy refactoring](./legacy-refactoring.md).
- Finish with a 3-line summary: **root cause, why tests missed it, and how to prevent recurrence**.

# Safe Legacy Refactoring: Small Slices, Snapshots & Rollback

Telling an agent to "clean up this 1,800-line file" invites silent behavior drift, renamed fields, and painful rollbacks. Safe refactoring rests on three rules: **lock existing behavior first, move one slice at a time, and keep rollback instant**.

## Lock Existing Behavior with Characterization Tests

Before splitting any file, ensure critical behavior is pinned by tests (following [Evidence-driven debugging & TDD](./tdd-bug-hunting.md)):

- Core inputs and outputs including empty, huge, and error cases.
- Public route paths, event names, and JSON field casing.
- Cross-OS details such as Windows backslashes and LF/CRLF line endings.

Where coverage is missing, add passing characterization tests in their own round first.

## Split Large Files into Behavior-Preserving Slices

Draft the split plan with `/plan` ([Plan before code](./plan-before-code.md)) and perform one mechanical move per turn—never mix refactoring with feature changes:

```text
Extract pure helper functions from this oversized file into a sibling module with zero behavior changes.
Constraints:
1. Move only pure helpers and types. Do not alter business logic, error strings, or public exports.
2. Re-export from the original file so callers stay untouched.
3. Run existing tests and typecheck, paste raw output, and stop at /diff for review.
```

## Lean on Snapshots, Worktrees & ChangeSet Rewind

- **Automatic local snapshots**: Managed projects save a snapshot after each turn, letting you click Revert Turn or single-file Revert immediately if a slice drifts.
- **Multi-file refactors**: Open an isolated Git worktree first and merge back only after every check is green.
- **What to watch in `/diff`**: See [Code review](../workspace/diff-review.md) — watch for accidental default-value, branch, or error-handling edits disguised as code moves.

## Delete Compatibility Shims Only After Parity Holds

Only after tests, typechecks, and builds pass cleanly—and public exports are verified—remove temporary re-exports in a dedicated final commit so every step stays obvious and reversible.

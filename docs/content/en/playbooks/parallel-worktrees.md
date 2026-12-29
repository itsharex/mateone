# Parallel Worktree Racing: Escape the Serial Agent Trap

Waiting for one agent to try Approach A, fail, and then try Approach B wastes time and leaves messy diffs. With isolated Git worktrees and `/teams`, you can run two CLIs in parallel without touching the same checkout and ship only the verified winner.

## When to Race Parallel Worktrees

- **Ambiguous bugs**: Test two competing root-cause hypotheses simultaneously in separate folders.
- **Implementation trade-offs**: Let two agents solve the same spec against the exact same test suite.
- **Independent slices**: Assign backend + unit tests to one member and UI wiring to another.

When you only need to debate architecture without writing code yet, start with [Blind Arena design reviews](./arena-design-review.md).

## Launch a Worktree Race in `/teams`

Open `/teams` (see [Agent Teams](../workspace/automation-and-goals.md)), enable **Isolated Worktree** per member, and send the exact same acceptance contract:

```text
Same bug, solved independently in isolated worktrees:
Repro: Delete note A at 0s, delete note B at 6s, undo B at 9s. Note A must remain undoable until 10s.
Rules:
1. State your chosen fix strategy and exact files touched.
2. Run the same regression test and paste raw pass/fail output.
3. Keep edits minimal and stop inside your worktree for review.
```

## Compare Fairly and Avoid Port Collisions

Worktrees isolate files, **not localhost ports**. If both agents start dev servers, assign distinct ports (e.g. `5173` vs `5174`) or use ephemeral test ports.

Before picking a winner, run these read-only checks in each worktree and in the target repo:

```bash
git status --short
git diff --stat
```

Compare three signals: smaller diff footprint, identical test results, and zero stray untracked files or new dependencies. See [Code review](../workspace/diff-review.md) for staging checks.

## Merge the Winner and Clean Up

1. Inspect the winning worktree line-by-line via `/diff` to remove stray logs or temp files.
2. Run the target test suite on the winning branch before merging back.
3. Delete losing worktrees so your checkout and branch list stay clean.

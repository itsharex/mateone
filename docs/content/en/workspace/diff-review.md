# Diff Review & Code Apply

After reading this page, you can inspect large repos in MateOne's native Rust Code & Git workbench, view the Git Log graph and line-level blame, attach inline Diff comments, and apply or roll back changes safely with Worktree isolation.

## Native Rust Code & Git Capabilities

Open **More → Code & Git** (or the right-hand **Code & Terminal → Diff** tab) to handle commits and reviews without switching to a heavy IDE.

| Module | Capabilities | Shortcut / Entry |
| --- | --- | --- |
| Commit panel | Stage/unstage, right-click delete untracked files, auto-refresh after commit | `⌘Enter` / `Ctrl+Enter` to commit |
| Git Log graph | Branch/merge graph (full diff for `--no-ff` merges), commit filtering | Code & Git → History |
| Side-by-side Diff & comments | Split/unified toggle, attach notes to specific lines before sending | `` `/diff` `` / `` `/review` `` |
| Code reader & Blame | Fast Rust file loading for large repos, author/timestamp per line | File tree / OS right-click for code & `.md` |
| PR workbench | Integrated directly beside code reading and linked to active chats | Code & Git → PR |

## Review, Inline Comments & Partial Apply

1. Run `` `/diff` `` to inspect current changes, or `` `/review` `` to attach `@git-diff` and trigger a review pass.
2. Select specific changed lines, write your feedback, and review the queued note in the composer before sending.
3. Accept only verified hunks and leave unrelated files unstaged or discard them.

![Diff review panel displaying line-level changes with inline feedback](../../../public/screens/en-diff.webp)

[TODO: 截图/GIF - Native Rust Code & Git workbench highlighting the Git Log topology graph, side-by-side Diff, and right-click context menu]

## Worktree Isolation & Safe Rollback

For multi-file refactors or parallel experiments, work inside an isolated Git Worktree so your main checkout stays clean. Verify state from the repo root before merging or rolling back:

```bash
# Inspect branch status, worktrees, and merge commit diff safely
git status -s
git worktree list
git log --oneline --graph -n 10
```

> **Note:** `--no-ff` merge commits from worktrees are inspected with `-m --first-parent` so full patch lists stay visible. If a worktree directory is deleted externally, the UI falls back to the parent repo instead of failing with `500`.

## Next Steps

- Use built-in SSH, DB, and API tools: [Integrated Dev Workbench](workbench-tools.md)
- Add automated review gates: [Adversarial Code Review](../playbooks/adversarial-review.md)
- Run parallel edits without conflicts: [Parallel Worktrees](../playbooks/parallel-worktrees.md)

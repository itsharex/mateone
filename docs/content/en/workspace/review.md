# Review changes

Check the files an agent will see before asking it to review your work. You need a local engine and a Git repository with changes.

## Check the folder

Choose the repository root and run `/diff`. Compare the file list with `git status --short`. Untracked files may be missing from the diff.

![Switch between staged and unstaged changes.](../../../public/screens/en-diff.webp)

## Request a review

> Selecting `/review` immediately sends **unstaged changes** even if the Staged tab is open. Compare `git diff --stat` with `git diff --cached --stat`. To review staged work, inspect `git diff --cached` and paste only the relevant, sanitized lines into a normal message.

Check for credentials or private data before using `/review` to attach the diff. To focus on one file, select it with `@` and ask for analysis without edits.

```bash
git status --short
git diff --stat
git diff --cached --stat
```

**Example** If status shows `MM undo.ts` and `?? undo.test.ts`, the first file has staged and unstaged edits. The new test is untracked. Ask for the test separately after checking its contents.

## Verify findings

Ask for the file, trigger and reproduction steps for each issue. Read the referenced code, run the existing tests and check `/diff` again before committing.

## Leave feedback on specific lines

Open Diff in the inspector. Click a line, then Shift-click another to select a range. Add a note such as “Does this cancel the first timer? Add a two-note regression test.” Save with Cmd/Ctrl + Enter. Insert Prompt lets you check paths and notes before sending. Send forwards pending notes directly. Draft Commit fills the composer without making a Git commit.

## Use the integrated Code & Git workbench

For reading, committing, and PR reviews in one place, open **More → Code & Git** (`/git`), powered by the pure-Rust `mateone-git-studio` crate:

- **Commit (`⌘1`)**: Review Split or Unified diffs, stage or discard individual hunks, and draft commit messages. Right-click pending rows to open in the reader, stage/unstage, discard changes, delete files from disk (with confirmation and automatic unstage for staged entries), add untracked files to `.gitignore`, copy paths, or reveal in your file manager.
- **Git Log (`⌘2`)**: Browse a colored SVG commit topology graph that defaults to `HEAD` for instant loading on large repositories, with branch/author/path filters, cherry-pick, and revert.
- **Code Reader (`⌘3`)**: Use the GPU-virtualized multi-tab viewer with on-demand Blame, Quick Open (`⌘P`), repo search (`⌘⇧F`), in-file find (`⌘F`), symbol outline (`⌘⇧O`), and inline save (`⌘S`). Right-click any tab to close it, close others, close left/right, close all, copy paths, open file history, or reveal the file; middle-click also closes tabs, and up to `8` inactive clean tabs keep hydrated payloads.
- **PR Workbench (`⌘4`)**: List, inspect, comment on, create, merge, and check out GitHub, GitLab, or Gitee pull requests without leaving the workbench.
- **Automatic refresh**: Commits, saves, pushes, pulls, and branch switches invalidate Rust caches immediately and sync the log, directory status badges, and PR context; returning to the window after an external commit refreshes silently when the repository signature changes.

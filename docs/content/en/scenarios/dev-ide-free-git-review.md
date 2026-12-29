# Review a 400-Line PR Without a Heavy IDE: Fast Blame, Topology Graph & OS Open With

Waiting thirty seconds for a heavy IDE to index a repo just to read a 400-line PR or check one Blame line interrupts everything. MateOne's pure-Rust **Code & Git** studio opens current-branch history fast on 50k-file repos, pairs dual Diff with GitHub/GitLab/Gitee PR workflows, and registers OS right-click **Open With** for source files and Markdown.

![MateOne Code & Git studio showing colored SVG commit topology, changed files, and side-by-side diff.](../../../public/tutorials/v032/mateone-v032-git-studio.png)

## Scenario: Reviewing a Cross-Cutting PR in Ten Minutes

A teammate shares a PR modifying five files inside a repository with tens of thousands of source files. You need to see who wrote the original line, inspect exact diffs side by side, leave a comment, and check out or merge the branch without launching a full IDE.

## Commit Topology, Dual Diff, and Unified PRs in One View

1. Open **More → Code & Git** and pick the repository using the componentized project and branch pickers.
2. **Git Log (⌘2)** renders a colored SVG topology graph scoped to `HEAD` by default so giant repos open immediately; click any commit for side-by-side or unified Diff.
3. Switch to **PR (⌘4)** inside the same studio to browse, comment, check out, or merge GitHub, GitLab, and Gitee pull requests directly.

## Code Reader: On-Demand Blame, Shortcuts, and Tab Menus

- Use `⌘P` Quick Open, `⌘⇧F` Repo Search, `⌘F` In-File Find, and `⌘⇧O` Symbol Outline. Markdown files include Preview/Source toggling with CJK-aware tables.
- Turn on **Blame** on demand so routine file opens stay instant. Right-click tabs for Close Others, Close Left, Close Right, or Close All; an 8-tab LRU cap keeps memory lean.
- Right-click rows in **Commit (⌘1)** to discard, delete, add to `.gitignore`, or reveal in Finder/Explorer. Mutations automatically invalidate Rust caches and refresh the view.

## OS Right-Click Open With Straight Into the Reader

The desktop app registers 14 file-association groups covering major programming languages, Markdown, and folders. Right-click any file or folder in your OS file manager and pick **Open With → MateOne** to locate the `.git`/worktree root automatically and open it in the existing window.

## Giant-Repo Tips

- Toggle **All Branches** only when comparing distant branches; stick with `HEAD` for daily speed. See [Code & Git workbench](../workspace/diff-review.md).
- Pair visual reading with [Code review](../workspace/diff-review.md) in chat to catch subtle P0/P1 edge cases.
- After running Git commands in an external terminal, refocusing MateOne silently resyncs status.

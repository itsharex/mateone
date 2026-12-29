# Review and Commit Without an IDE Using Pure-Rust Code & Git Studio

MateOne ships a 4-tab workbench under **More → Code & Git**, powered by the pure-Rust `mateone-git-studio` engine. You can stage hunks, explore a colored commit topology graph, read code across multiple tabs with on-demand Blame, and manage GitHub, GitLab, or Gitee pull requests without switching to a separate IDE. See [Code review](review.md) for chat diff review workflows and [Local tools](../models/local.md) to configure local CLIs.

![MateOne Code & Git workbench showing the colored SVG commit topology graph, changed files list, and side-by-side syntax-highlighted diff.](../../../public/tutorials/v032/mateone-v032-git-studio.png)

## Four Integrated Tabs

- **Commit (⌘1)**: Virtualized changelist built to handle thousands of modified files smoothly, with Split and Unified Diff modes, hunk-level stage/unstage/discard, AI commit-message drafting, and one-click review dispatch.
- **Git Log (⌘2)**: Colored SVG commit topology graph that scopes to the current branch by default for instant opens on giant repos, with branch, author, and path filters plus Cherry-pick and Revert actions.
- **Code Reader (⌘3)**: Lazy directory tree with O(1) status badges and a GPU-virtualized multi-tab reader featuring on-demand Blame gutter, Quick Open (⌘P), Repo Search (⌘⇧F), In-File Find (⌘F), Symbol Outline (⌘⇧O), and inline edit/save (⌘S). Markdown files include a Preview/Source toggle and CJK-aware tables.
- **PR Workbench (⌘4)**: Unified inside the same studio via pure-Rust GitHub, GitLab, and Gitee clients for browsing, reading diffs, commenting, creating, merging, and checking out pull request branches.

## Context Menus and Auto Refresh

- **Reader Tab Right-Click**: Close, Close Others, Close Left, Close Right, Close All, Copy Path, File History, and Reveal in File Manager, plus middle-click close. An 8-tab LRU budget bounds memory usage for unmodified file contents and Blame data.
- **Pending Commit Right-Click**: Open in Reader, Stage / Unstage, Discard Changes, Delete File, Add to `.gitignore`, Copy Relative or Absolute Path, and Reveal. Destructive actions require confirmation and automatically clean staged index entries.
- **Automatic Post-Commit Refresh**: Commits, staging, pulls, pushes, branch switches, and file saves invalidate Rust caches immediately and refresh the topology graph and tree badges. Returning from an external terminal or editor silently resyncs via status fingerprint.

## OS Right-Click Open With Integration

The desktop app registers 14 file-association groups covering major programming languages, Markdown documents, and folders. Right-click any source file, `.md` note, or folder in your OS file manager and choose **Open With → MateOne** to jump directly into the Code & Git reader:

- Decodes UTF-8 percent-encoded paths and walks upward to locate the `.git` or worktree root automatically.
- Routes through a local single-instance lock channel so an already-running window receives and opens the tab without spawning duplicate app instances.

## Giant-Repo Performance and Verification

For repositories with tens of thousands of files, the Rust backend uses bounded `File::take` reads inside `spawn_blocking`, zero-copy `Arc` status caching, and bounded LRU/TTL PR caches (max 64 entries) to keep scrolling and switching responsive. You can cross-check repository state from any terminal:

```bash
git rev-parse --show-toplevel
git status --short
git log -n 10 --oneline --graph
```

## Troubleshooting

- **Commit History shows fewer branches on first load**: By default, Git Log loads only the current `HEAD` branch for speed. Select **All Branches** in the left rail to expand full topology.
- **Percent-encoded non-ASCII Markdown links fail to open**: Both the inspector and Code Reader decode percent-encoded local paths automatically starting in `v0.3.2`.
- **Changes made outside MateOne do not appear yet**: Click the toolbar refresh icon or refocus the MateOne window to trigger passive state sync.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use mateone_git_studio::{
    apply_hunk_action, commit_changes, detect_pr_context, discard_files, list_branches_and_tags,
    list_directory, list_file_index, list_project_tree, list_stashes, parse_pr_url,
    parse_remote_url, read_code_file, read_commit_detail, read_commit_graph, read_diff,
    read_file_blame, read_status, save_code_file, search_project_code, stage_files,
    stash_apply_or_pop, stash_drop, stash_push, unstage_files, validate_rel_path, CommitLogQuery,
    DiffRequest, FileChangeKind, HunkActionRequest, PrProvider,
};

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("{prefix}-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn path(&self) -> &Path {
        &self.0
    }
    fn str(&self) -> &str {
        self.0.to_str().unwrap()
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn git(dir: &Path, args: &[&str]) {
    let status = Command::new("git")
        .current_dir(dir)
        .args(args)
        .env("GIT_AUTHOR_NAME", "Tester")
        .env("GIT_AUTHOR_EMAIL", "tester@example.com")
        .env("GIT_COMMITTER_NAME", "Tester")
        .env("GIT_COMMITTER_EMAIL", "tester@example.com")
        .status()
        .unwrap();
    assert!(status.success(), "git {:?} failed", args);
}

fn init_repo(dir: &Path) {
    git(dir, &["init", "-b", "main"]);
    git(dir, &["config", "user.name", "Tester"]);
    git(dir, &["config", "user.email", "tester@example.com"]);
    git(dir, &["config", "commit.gpgsign", "false"]);
}

#[tokio::test]
async fn full_workflow_status_graph_diff_hunk_blame_and_security() {
    let tmp = TempDir::new("mateone-git-studio-it");
    init_repo(tmp.path());

    // Initial files including Chinese filename and multi-hunk file.
    fs::write(tmp.path().join(".gitignore"), "ignored.log\n").unwrap();
    fs::write(tmp.path().join("中文文档.md"), "# 初始标题\n正文第一行\n").unwrap();
    let multi = (1..=30)
        .map(|i| format!("line {i}: hello world"))
        .collect::<Vec<_>>()
        .join("\n")
        + "\n";
    fs::write(tmp.path().join("app.rs"), &multi).unwrap();
    fs::write(tmp.path().join("old_name.txt"), "rename payload\n").unwrap();
    fs::write(tmp.path().join("ignored.log"), "secret log\n").unwrap();

    git(tmp.path(), &["add", ".gitignore", "中文文档.md", "app.rs", "old_name.txt"]);
    git(tmp.path(), &["commit", "-m", "feat: initial commit with 中文"]);

    // Create a feature branch and merge it back to test colored graph lanes.
    git(tmp.path(), &["checkout", "-b", "feat/graph"]);
    fs::write(tmp.path().join("feature.txt"), "branch line\n").unwrap();
    git(tmp.path(), &["add", "feature.txt"]);
    git(tmp.path(), &["commit", "-m", "feat: branch work"]);
    git(tmp.path(), &["checkout", "main"]);
    fs::write(tmp.path().join("main_only.txt"), "main line\n").unwrap();
    git(tmp.path(), &["add", "main_only.txt"]);
    git(tmp.path(), &["commit", "-m", "feat: main parallel work"]);
    git(tmp.path(), &["merge", "--no-ff", "feat/graph", "-m", "merge: feat/graph"]);

    // Branches & Graph
    let br = list_branches_and_tags(tmp.str()).await.unwrap();
    assert_eq!(br.current_branch.as_deref(), Some("main"));
    assert!(br.local_branches.iter().any(|b| b.name == "feat/graph"));

    let log = read_commit_graph(&CommitLogQuery {
        root: tmp.str().to_string(),
        branch: None,
        all_refs: true,
        author: None,
        query: None,
        path: None,
        limit: Some(20),
        skip: None,
    })
    .await
    .unwrap();
    assert_eq!(log.commits.len(), 4);
    assert!(log.max_lanes >= 2, "expected merge topology >= 2 lanes, got {}", log.max_lanes);
    assert!(log.commits[0].is_merge);

    // Commit detail
    let head_detail = read_commit_detail(tmp.str(), &log.commits[0].oid).await.unwrap();
    assert_eq!(head_detail.subject, "merge: feat/graph");
    assert!(head_detail.files.iter().any(|f| f.path == "feature.txt"));

    // Create rename, modification (2 hunks), and untracked file.
    git(tmp.path(), &["mv", "old_name.txt", "new_name.txt"]);
    let modified = multi
        .replace("line 2: hello world", "line 2: hello mateone")
        .replace("line 28: hello world", "line 28: hello rust");
    fs::write(tmp.path().join("app.rs"), &modified).unwrap();
    fs::write(tmp.path().join("untracked_笔记.txt"), "new untracked content\n").unwrap();

    let st = read_status(tmp.str()).await.unwrap();
    assert!(st.is_git_repo);
    assert!(st.staged.iter().any(|f| f.path == "new_name.txt" && f.kind == FileChangeKind::Renamed));
    assert!(st.unstaged.iter().any(|f| f.path == "app.rs"));
    assert!(st.untracked.iter().any(|f| f.path == "untracked_笔记.txt"));

    // Side-by-side + word-level diff on app.rs
    let diff = read_diff(&DiffRequest {
        root: tmp.str().to_string(),
        scope: "unstaged".to_string(),
        path: Some("app.rs".to_string()),
        oid: None,
        base: None,
        head: None,
        context_lines: Some(2),
    })
    .await
    .unwrap();
    assert_eq!(diff.files.len(), 1);
    let f = &diff.files[0];
    assert_eq!(f.hunks.len(), 2, "expected 2 separate hunks");
    let first_hunk_del = f.hunks[0].lines.iter().find(|l| l.kind == "del").unwrap();
    assert!(
        first_hunk_del.spans.iter().any(|s| s.changed && s.text.contains("world")),
        "expected word-level diff span highlighting 'world', got {:?}",
        first_hunk_del.spans
    );

    // Stage ONLY hunk 0
    let hunk0 = &f.hunks[0];
    apply_hunk_action(&HunkActionRequest {
        root: tmp.str().to_string(),
        path: "app.rs".to_string(),
        action: "stage".to_string(),
        file_header: f.file_header.clone().unwrap(),
        raw_patch: hunk0.raw_patch.clone(),
    })
    .await
    .unwrap();
    let st_after_hunk = read_status(tmp.str()).await.unwrap();
    assert!(st_after_hunk.staged.iter().any(|e| e.path == "app.rs"));
    assert!(st_after_hunk.unstaged.iter().any(|e| e.path == "app.rs"));

    // Commit staged changes (rename + hunk 0), leaving hunk 1 unstaged
    let cmt = commit_changes(tmp.str(), "feat: rename and partial hunk", false, false)
        .await
        .unwrap();
    assert!(cmt.ok && cmt.oid.is_some());

    // Amend commit message
    let amended = commit_changes(tmp.str(), "feat: rename and hunk 0 (amended)", true, false)
        .await
        .unwrap();
    assert!(amended.ok);

    // Untracked diff & discard
    let udiff = read_diff(&DiffRequest {
        root: tmp.str().to_string(),
        scope: "untracked".to_string(),
        path: Some("untracked_笔记.txt".to_string()),
        oid: None,
        base: None,
        head: None,
        context_lines: None,
    })
    .await
    .unwrap();
    assert_eq!(udiff.files[0].additions, 1);
    discard_files(tmp.str(), &["untracked_笔记.txt".to_string()], true)
        .await
        .unwrap();
    assert!(!tmp.path().join("untracked_笔记.txt").exists());

    // Stage & unstage full file
    stage_files(tmp.str(), &["app.rs".to_string()]).await.unwrap();
    unstage_files(tmp.str(), &["app.rs".to_string()]).await.unwrap();
    let st2 = read_status(tmp.str()).await.unwrap();
    assert!(st2.staged.is_empty());
    assert!(st2.unstaged.iter().any(|e| e.path == "app.rs"));

    // Code Reader: .gitignore hides ignored.log, git status propagates to app.rs
    let tree = list_project_tree(tmp.str()).await.unwrap();
    assert!(tree.is_git_repo);
    assert!(tree.nodes.iter().all(|n| n.name != "ignored.log"));
    let app_node = tree.nodes.iter().find(|n| n.name == "app.rs").unwrap();
    assert_eq!(app_node.git_status.as_deref(), Some("M"));

    // Read file with blame porcelain
    let code = read_code_file(tmp.str(), "app.rs", true).await.unwrap();
    assert_eq!(code.language.as_deref(), Some("rust"));
    assert_eq!(code.blame.len(), 30);
    assert!(code.blame[1].summary.contains("amended"));
    assert!(code.blame[27].is_uncommitted);

    // Save code file atomically
    let saved = save_code_file(tmp.str(), "docs/hello.md", "saved content\n")
        .await
        .unwrap();
    assert_eq!(saved.line_count, 1);
    assert_eq!(
        fs::read_to_string(tmp.path().join("docs/hello.md")).unwrap(),
        "saved content\n"
    );

    // Search code
    let hits = search_project_code(tmp.str(), "mateone", false, Some(20))
        .await
        .unwrap();
    assert!(hits.matches.iter().any(|m| m.path == "app.rs" && m.line == 2));

    // Security checks: block .., .git/config, absolute paths, symlink escape
    assert!(validate_rel_path("../etc/passwd").is_err());
    assert!(validate_rel_path("/etc/passwd").is_err());
    assert!(save_code_file(tmp.str(), ".git/config", "evil").await.is_err());
    assert!(read_code_file(tmp.str(), ".git/config", false).await.is_err());

    #[cfg(unix)]
    {
        let outside = TempDir::new("mateone-git-outside");
        fs::write(outside.path().join("secret.txt"), "top secret").unwrap();
        std::os::unix::fs::symlink(
            outside.path().join("secret.txt"),
            tmp.path().join("escape_link.txt"),
        )
        .unwrap();
        assert!(read_code_file(tmp.str(), "escape_link.txt", false).await.is_err());
        assert!(save_code_file(tmp.str(), "escape_link.txt", "overwrite").await.is_err());
    }
}

#[tokio::test]
async fn non_git_directory_works_for_reader_and_search() {
    let tmp = TempDir::new("mateone-nongit-it");
    fs::write(tmp.path().join("notes.txt"), "hello non-git world\n").unwrap();

    let st = read_status(tmp.str()).await.unwrap();
    assert!(!st.is_git_repo);

    let tree = list_project_tree(tmp.str()).await.unwrap();
    assert!(!tree.is_git_repo);
    assert!(tree.nodes.iter().any(|n| n.name == "notes.txt"));

    let hits = search_project_code(tmp.str(), "non-git", false, Some(10))
        .await
        .unwrap();
    assert_eq!(hits.matches.len(), 1);
}

#[tokio::test]
async fn lazy_directory_compaction_ignored_index_and_blame() {
    let tmp = TempDir::new("mateone-lazy-dir-it");
    init_repo(tmp.path());

    fs::write(tmp.path().join(".gitignore"), "node_modules/\n.turbo/\n").unwrap();
    fs::create_dir_all(tmp.path().join("mate-ui/crates/taiyi-mobile-core")).unwrap();
    fs::write(tmp.path().join("mate-ui/crates/taiyi-mobile-core/lib.rs"), "pub fn ok() {}\n").unwrap();
    fs::create_dir_all(tmp.path().join("mate-ui/node_modules/pkg")).unwrap();
    fs::write(tmp.path().join("mate-ui/node_modules/pkg/index.js"), "module.exports = {}\n").unwrap();
    fs::create_dir_all(tmp.path().join("mate-ui/.turbo")).unwrap();
    fs::write(tmp.path().join("mate-ui/package.json"), "{}\n").unwrap();
    fs::write(tmp.path().join("mate-ui/nginx.conf"), "server {}\n").unwrap();

    git(tmp.path(), &["add", ".gitignore", "mate-ui/crates/taiyi-mobile-core/lib.rs", "mate-ui/package.json", "mate-ui/nginx.conf"]);
    git(tmp.path(), &["commit", "-m", "feat: add mate-ui structure"]);

    let listing = list_directory(tmp.str(), Some("mate-ui")).await.unwrap();
    assert!(listing.is_git_repo);
    assert!(listing.entries.iter().any(|e| e.name == "crates" && e.compact_label.as_deref() == Some("crates/taiyi-mobile-core")));
    assert!(listing.entries.iter().any(|e| e.name == "node_modules" && e.ignored));
    assert!(listing.entries.iter().any(|e| e.name == ".turbo" && e.ignored));
    assert!(listing.entries.iter().any(|e| e.name == "package.json" && !e.ignored));
    assert!(listing.entries.iter().any(|e| e.name == "nginx.conf" && !e.ignored));

    // Ignored dirs should sort after non-ignored dirs and before files
    let crates_idx = listing.entries.iter().position(|e| e.name == "crates").unwrap();
    let nm_idx = listing.entries.iter().position(|e| e.name == "node_modules").unwrap();
    let nginx_idx = listing.entries.iter().position(|e| e.name == "nginx.conf").unwrap();
    assert!(crates_idx < nm_idx && nm_idx < nginx_idx);

    let index = list_file_index(tmp.str()).await.unwrap();
    assert!(index.files.iter().any(|p| p == "mate-ui/crates/taiyi-mobile-core/lib.rs"));
    assert!(index.files.iter().all(|p| !p.contains("node_modules")));

    let blame_res = read_file_blame(tmp.str(), "mate-ui/package.json").await.unwrap();
    assert_eq!(blame_res.blame.len(), 1);
    assert_eq!(blame_res.blame[0].summary, "feat: add mate-ui structure");
}

#[tokio::test]
async fn stash_push_list_apply_pop_and_drop_workflow() {
    let tmp = TempDir::new("mateone-stash-it");
    init_repo(tmp.path());

    fs::write(tmp.path().join("tracked.txt"), "v1\n").unwrap();
    git(tmp.path(), &["add", "tracked.txt"]);
    git(tmp.path(), &["commit", "-m", "init"]);

    assert!(list_stashes(tmp.str()).await.unwrap().stashes.is_empty());

    // Push stash with untracked file
    fs::write(tmp.path().join("tracked.txt"), "v2-wip\n").unwrap();
    fs::write(tmp.path().join("scratch.txt"), "temp notes\n").unwrap();
    let pushed = stash_push(tmp.str(), Some("wip: feature draft"), true)
        .await
        .unwrap();
    assert!(pushed.ok);
    assert_eq!(fs::read_to_string(tmp.path().join("tracked.txt")).unwrap(), "v1\n");
    assert!(!tmp.path().join("scratch.txt").exists());

    let listed = list_stashes(tmp.str()).await.unwrap();
    assert_eq!(listed.stashes.len(), 1);
    assert_eq!(listed.stashes[0].index, 0);
    assert!(listed.stashes[0].message.contains("wip: feature draft"));

    // Apply keeps stash entry
    stash_apply_or_pop(tmp.str(), 0, false).await.unwrap();
    assert_eq!(fs::read_to_string(tmp.path().join("tracked.txt")).unwrap(), "v2-wip\n");
    assert!(tmp.path().join("scratch.txt").exists());
    assert_eq!(list_stashes(tmp.str()).await.unwrap().stashes.len(), 1);

    // Drop removes stash entry
    stash_drop(tmp.str(), 0).await.unwrap();
    assert!(list_stashes(tmp.str()).await.unwrap().stashes.is_empty());

    // Reset worktree, create another stash, and pop it
    fs::remove_file(tmp.path().join("scratch.txt")).unwrap();
    fs::write(tmp.path().join("tracked.txt"), "v3-pop\n").unwrap();
    stash_push(tmp.str(), Some("wip: pop test"), false).await.unwrap();
    assert_eq!(fs::read_to_string(tmp.path().join("tracked.txt")).unwrap(), "v1\n");
    stash_apply_or_pop(tmp.str(), 0, true).await.unwrap();
    assert_eq!(fs::read_to_string(tmp.path().join("tracked.txt")).unwrap(), "v3-pop\n");
    assert!(list_stashes(tmp.str()).await.unwrap().stashes.is_empty());
}

#[tokio::test]
async fn pr_url_parsing_and_local_pr_context() {
    let gh_ssh = parse_remote_url("git@github.com:mateaix/mateone.git", "github").unwrap();
    assert_eq!(gh_ssh.provider, PrProvider::Github);
    assert_eq!(gh_ssh.owner, "mateaix");
    assert_eq!(gh_ssh.repo, "mateone");
    assert_eq!(gh_ssh.web_url, "https://github.com/mateaix/mateone");

    let gh_https = parse_remote_url("https://github.com/mateaix/mateone", "origin").unwrap();
    assert_eq!(gh_https.provider, PrProvider::Github);

    let gl_nested =
        parse_remote_url("ssh://git@git.example.com/team/sub/service.git", "origin").unwrap();
    assert_eq!(gl_nested.provider, PrProvider::Gitlab);
    assert_eq!(gl_nested.owner, "team/sub");
    assert_eq!(gl_nested.repo, "service");

    let gitee = parse_remote_url("https://gitee.com/mateos/mateone.git", "gitee").unwrap();
    assert_eq!(gitee.provider, PrProvider::Gitee);

    assert!(parse_remote_url("C:\\local\\repo", "local").is_none());
    assert!(parse_remote_url("https://github.com/../evil/repo", "bad").is_none());

    assert_eq!(
        parse_pr_url("https://github.com/mateaix/mateone/pull/42"),
        Some((
            PrProvider::Github,
            "github.com".to_string(),
            "mateaix".to_string(),
            "mateone".to_string(),
            42
        ))
    );
    assert_eq!(
        parse_pr_url("https://gitlab.example.com/org/sub/app/-/merge_requests/19#notes"),
        Some((
            PrProvider::Gitlab,
            "gitlab.example.com".to_string(),
            "org/sub".to_string(),
            "app".to_string(),
            19
        ))
    );
    assert_eq!(
        parse_pr_url("https://gitee.com/mateos/mateone/pulls/7"),
        Some((
            PrProvider::Gitee,
            "gitee.com".to_string(),
            "mateos".to_string(),
            "mateone".to_string(),
            7
        ))
    );
    assert!(parse_pr_url("https://github.com/../evil/pull/1").is_none());
    assert!(parse_pr_url("https://github.com/a/b/pull/0").is_none());

    // Local repo context test with remote & feature branch ahead of main
    let tmp = TempDir::new("mateone-pr-ctx-it");
    init_repo(tmp.path());
    fs::write(tmp.path().join("README.md"), "base\n").unwrap();
    git(tmp.path(), &["add", "README.md"]);
    git(tmp.path(), &["commit", "-m", "init"]);
    git(
        tmp.path(),
        &["remote", "add", "origin", "https://gitee.com/mateos/mateone.git"],
    );
    git(
        tmp.path(),
        &["remote", "add", "github", "https://github.com/mateaix/mateone.git"],
    );
    git(tmp.path(), &["checkout", "-b", "feat/pr-workbench"]);
    fs::write(tmp.path().join("a.txt"), "1\n").unwrap();
    git(tmp.path(), &["add", "a.txt"]);
    git(tmp.path(), &["commit", "-m", "c1"]);
    fs::write(tmp.path().join("b.txt"), "2\n").unwrap();
    git(tmp.path(), &["add", "b.txt"]);
    git(tmp.path(), &["commit", "-m", "c2"]);

    let ctx = detect_pr_context(tmp.str()).await.unwrap();
    assert_eq!(ctx.current_branch.as_deref(), Some("feat/pr-workbench"));
    assert_eq!(ctx.default_base.as_deref(), Some("main"));
    assert_eq!(ctx.ahead_of_base, 2);
    assert_eq!(ctx.behind_base, 0);
    assert_eq!(ctx.remotes.len(), 2);
    assert_eq!(ctx.primary_remote.as_ref().map(|r| r.name.as_str()), Some("github"));
    assert_eq!(
        ctx.compare_url.as_deref(),
        Some("https://github.com/mateaix/mateone/compare/main...feat/pr-workbench?expand=1")
    );
}

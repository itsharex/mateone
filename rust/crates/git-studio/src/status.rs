use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use parking_lot::RwLock;

use crate::runner::{detect_git_root, require_git_root, resolve_dir_root, run_git_ok};
use crate::types::{
    BranchEntry, BranchesResponse, FileChangeKind, GitStatusResponse, Result, StatusFileEntry,
    TagEntry,
};

const STATUS_CACHE_TTL: Duration = Duration::from_secs(10);
const BRANCHES_CACHE_TTL: Duration = Duration::from_secs(10);
const MAX_LOCAL_BRANCHES: usize = 500;

type StatusCacheValue = (
    Instant,
    Arc<HashMap<String, String>>,
    Arc<HashMap<String, String>>,
);
type BranchesCacheKey = (PathBuf, bool, usize, usize);

static EMPTY_STATUS_MAP: LazyLock<Arc<HashMap<String, String>>> =
    LazyLock::new(|| Arc::new(HashMap::new()));
static STATUS_CACHE: LazyLock<RwLock<HashMap<PathBuf, StatusCacheValue>>> =
    LazyLock::new(|| RwLock::new(HashMap::new()));
static BRANCHES_CACHE: LazyLock<RwLock<HashMap<BranchesCacheKey, (Instant, BranchesResponse)>>> =
    LazyLock::new(|| RwLock::new(HashMap::new()));

fn status_priority(code: &str) -> u8 {
    match code {
        "U" => 6,
        "D" => 5,
        "M" => 4,
        "R" | "C" => 3,
        "A" => 2,
        "?" => 1,
        _ => 0,
    }
}

fn merge_status_code(existing: &mut String, candidate: &str) {
    if existing.is_empty() || status_priority(candidate) > status_priority(existing) {
        existing.clear();
        existing.push_str(candidate);
    }
}

/// Invalidates cached Git status maps for `repo_root` after mutating operations.
pub fn invalidate_status_cache(repo_root: &Path) {
    STATUS_CACHE.write().remove(repo_root);
}

/// Invalidates cached branch/tag listings for `repo_root` after mutating Git operations.
pub fn invalidate_branches_cache(repo_root: &Path) {
    BRANCHES_CACHE
        .write()
        .retain(|(root, _, _, _), _| root != repo_root);
}

/// Returns cached `(file_status_map, dir_status_map)` for `repo_root` in O(1) via zero-copy `Arc::clone`.
pub fn cached_status_maps(
    repo_root: &Path,
) -> (Arc<HashMap<String, String>>, Arc<HashMap<String, String>>) {
    let guard = STATUS_CACHE.read();
    if let Some((ts, file_map, dir_map)) = guard.get(repo_root) {
        if ts.elapsed() <= STATUS_CACHE_TTL {
            return (Arc::clone(file_map), Arc::clone(dir_map));
        }
    }
    (Arc::clone(&EMPTY_STATUS_MAP), Arc::clone(&EMPTY_STATUS_MAP))
}

/// Returns the cached status map for `repo_root` in O(1) without ever spawning `git status`.
pub fn cached_status_map(repo_root: &Path) -> Arc<HashMap<String, String>> {
    cached_status_maps(repo_root).0
}

/// Looks up a single file's cached Git status in O(1) with zero map cloning.
pub fn cached_file_status(repo_root: &Path, rel: &str) -> Option<String> {
    let guard = STATUS_CACHE.read();
    if let Some((ts, file_map, _)) = guard.get(repo_root) {
        if ts.elapsed() <= STATUS_CACHE_TTL {
            return file_map.get(rel).cloned();
        }
    }
    None
}

fn build_dir_status_map(file_map: &HashMap<String, String>) -> HashMap<String, String> {
    let mut dir_map: HashMap<String, String> = HashMap::new();
    for (path, code) in file_map {
        let mut slice = path.as_str();
        while let Some(idx) = slice.rfind('/') {
            slice = &slice[..idx];
            if slice.is_empty() {
                break;
            }
            match dir_map.get_mut(slice) {
                Some(existing) => merge_status_code(existing, code),
                None => {
                    dir_map.insert(slice.to_string(), code.clone());
                }
            }
        }
    }
    dir_map
}

fn store_status_cache(
    repo_root: &Path,
    conflicted: &[StatusFileEntry],
    unstaged: &[StatusFileEntry],
    staged: &[StatusFileEntry],
    untracked: &[StatusFileEntry],
) {
    let mut map = HashMap::with_capacity(
        conflicted.len() + unstaged.len() + staged.len() + untracked.len(),
    );
    for e in conflicted {
        map.insert(e.path.clone(), "U".to_string());
    }
    for e in unstaged {
        map.entry(e.path.clone())
            .or_insert_with(|| e.kind.short_code().to_string());
    }
    for e in staged {
        map.entry(e.path.clone())
            .or_insert_with(|| e.kind.short_code().to_string());
    }
    for e in untracked {
        map.entry(e.path.clone()).or_insert_with(|| "?".to_string());
    }
    let dir_map = build_dir_status_map(&map);
    let mut guard = STATUS_CACHE.write();
    if guard.len() > 32 {
        guard.retain(|_, (ts, _, _)| ts.elapsed() <= STATUS_CACHE_TTL);
    }
    guard.insert(
        repo_root.to_path_buf(),
        (Instant::now(), Arc::new(map), Arc::new(dir_map)),
    );
}

async fn detect_in_progress_op(repo_root: &Path) -> Option<String> {
    let args = vec!["rev-parse".to_string(), "--git-dir".to_string()];
    let out = run_git_ok(repo_root, &args).await.ok()?;
    let git_dir_raw = out.stdout_lossy().trim().to_string();
    if git_dir_raw.is_empty() {
        return None;
    }
    let git_dir = {
        let p = Path::new(&git_dir_raw);
        if p.is_absolute() {
            p.to_path_buf()
        } else {
            repo_root.join(p)
        }
    };
    if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
        Some("REBASE".to_string())
    } else if git_dir.join("MERGE_HEAD").exists() {
        Some("MERGE".to_string())
    } else if git_dir.join("CHERRY_PICK_HEAD").exists() {
        Some("CHERRY_PICK".to_string())
    } else if git_dir.join("REVERT_HEAD").exists() {
        Some("REVERT".to_string())
    } else if git_dir.join("BISECT_LOG").exists() {
        Some("BISECT".to_string())
    } else {
        None
    }
}

pub fn parse_porcelain_v2_z(raw: &[u8]) -> (Option<String>, Option<String>, bool, Option<String>, u32, u32, Vec<StatusFileEntry>) {
    let mut branch: Option<String> = None;
    let mut head_oid: Option<String> = None;
    let mut detached = false;
    let mut upstream: Option<String> = None;
    let mut ahead: u32 = 0;
    let mut behind: u32 = 0;
    let mut entries: Vec<StatusFileEntry> = Vec::new();

    let records: Vec<&[u8]> = raw.split(|&b| b == 0).collect();
    let mut i = 0;
    while i < records.len() {
        let rec = records[i];
        if rec.is_empty() {
            i += 1;
            continue;
        }
        let line = String::from_utf8_lossy(rec);
        if let Some(rest) = line.strip_prefix("# ") {
            if let Some(oid) = rest.strip_prefix("branch.oid ") {
                if oid != "(initial)" {
                    head_oid = Some(oid.to_string());
                }
            } else if let Some(name) = rest.strip_prefix("branch.head ") {
                if name == "(detached)" {
                    detached = true;
                    branch = None;
                } else {
                    branch = Some(name.to_string());
                }
            } else if let Some(up) = rest.strip_prefix("branch.upstream ") {
                upstream = Some(up.to_string());
            } else if let Some(ab) = rest.strip_prefix("branch.ab ") {
                for token in ab.split_whitespace() {
                    if let Some(a) = token.strip_prefix('+') {
                        ahead = a.parse::<u32>().unwrap_or(0);
                    } else if let Some(b) = token.strip_prefix('-') {
                        behind = b.parse::<u32>().unwrap_or(0);
                    }
                }
            }
            i += 1;
            continue;
        }

        let tag = rec[0];
        match tag {
            b'1' => {
                // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
                let mut parts = line.splitn(9, ' ');
                let _ = parts.next();
                let xy = parts.next().unwrap_or("..");
                for _ in 0..6 {
                    let _ = parts.next();
                }
                let path = parts.next().unwrap_or("").to_string();
                let mut chars = xy.chars();
                let x = chars.next().unwrap_or('.');
                let y = chars.next().unwrap_or('.');
                let staged = x != '.' && x != ' ';
                let unstaged = y != '.' && y != ' ';
                let kind_char = if staged { x } else { y };
                if !path.is_empty() {
                    entries.push(StatusFileEntry {
                        path,
                        old_path: None,
                        kind: FileChangeKind::from_xy_char(kind_char),
                        index_status: x.to_string(),
                        worktree_status: y.to_string(),
                        staged,
                        unstaged,
                        conflicted: false,
                        untracked: false,
                    });
                }
                i += 1;
            }
            b'2' => {
                // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>\0
                let mut parts = line.splitn(10, ' ');
                let _ = parts.next();
                let xy = parts.next().unwrap_or("..");
                for _ in 0..7 {
                    let _ = parts.next();
                }
                let path = parts.next().unwrap_or("").to_string();
                let old_path = if i + 1 < records.len() && !records[i + 1].is_empty() {
                    i += 1;
                    Some(String::from_utf8_lossy(records[i]).into_owned())
                } else {
                    None
                };
                let mut chars = xy.chars();
                let x = chars.next().unwrap_or('.');
                let y = chars.next().unwrap_or('.');
                let staged = x != '.' && x != ' ';
                let unstaged = y != '.' && y != ' ';
                let kind_char = if staged { x } else { y };
                if !path.is_empty() {
                    entries.push(StatusFileEntry {
                        path,
                        old_path,
                        kind: FileChangeKind::from_xy_char(kind_char),
                        index_status: x.to_string(),
                        worktree_status: y.to_string(),
                        staged,
                        unstaged,
                        conflicted: false,
                        untracked: false,
                    });
                }
                i += 1;
            }
            b'u' => {
                // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
                let mut parts = line.splitn(11, ' ');
                let _ = parts.next();
                let xy = parts.next().unwrap_or("UU");
                for _ in 0..8 {
                    let _ = parts.next();
                }
                let path = parts.next().unwrap_or("").to_string();
                let mut chars = xy.chars();
                let x = chars.next().unwrap_or('U');
                let y = chars.next().unwrap_or('U');
                if !path.is_empty() {
                    entries.push(StatusFileEntry {
                        path,
                        old_path: None,
                        kind: FileChangeKind::Conflicted,
                        index_status: x.to_string(),
                        worktree_status: y.to_string(),
                        staged: false,
                        unstaged: false,
                        conflicted: true,
                        untracked: false,
                    });
                }
                i += 1;
            }
            b'?' => {
                let path = line.strip_prefix("? ").unwrap_or("").to_string();
                if !path.is_empty() {
                    entries.push(StatusFileEntry {
                        path,
                        old_path: None,
                        kind: FileChangeKind::Untracked,
                        index_status: "?".to_string(),
                        worktree_status: "?".to_string(),
                        staged: false,
                        unstaged: false,
                        conflicted: false,
                        untracked: true,
                    });
                }
                i += 1;
            }
            _ => {
                i += 1;
            }
        }
    }

    (branch, head_oid, detached, upstream, ahead, behind, entries)
}

pub async fn read_status(raw_root: &str) -> Result<GitStatusResponse> {
    let dir = resolve_dir_root(raw_root)?;
    let Some(repo_root) = detect_git_root(&dir).await else {
        return Ok(GitStatusResponse {
            root_path: dir.to_string_lossy().into_owned(),
            is_git_repo: false,
            repo_root: None,
            branch: None,
            head_oid: None,
            detached: false,
            upstream: None,
            ahead: 0,
            behind: 0,
            in_progress_op: None,
            staged: Vec::new(),
            unstaged: Vec::new(),
            untracked: Vec::new(),
            conflicted: Vec::new(),
            total_changes: 0,
        });
    };

    let args = vec![
        "status".to_string(),
        "--porcelain=v2".to_string(),
        "--branch".to_string(),
        "-z".to_string(),
        "-uall".to_string(),
    ];
    let out = run_git_ok(&repo_root, &args).await?;
    let (branch, head_oid, detached, upstream, ahead, behind, entries) =
        parse_porcelain_v2_z(&out.stdout);
    let in_progress_op = detect_in_progress_op(&repo_root).await;

    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut untracked = Vec::new();
    let mut conflicted = Vec::new();

    for e in entries {
        if e.conflicted {
            conflicted.push(e);
        } else if e.untracked {
            untracked.push(e);
        } else {
            if e.staged {
                let mut s = e.clone();
                s.kind = FileChangeKind::from_xy_char(s.index_status.chars().next().unwrap_or('M'));
                staged.push(s);
            }
            if e.unstaged {
                let mut u = e;
                u.kind =
                    FileChangeKind::from_xy_char(u.worktree_status.chars().next().unwrap_or('M'));
                unstaged.push(u);
            }
        }
    }

    let total_changes = staged.len() + unstaged.len() + untracked.len() + conflicted.len();
    store_status_cache(&repo_root, &conflicted, &unstaged, &staged, &untracked);
    let root_str = repo_root.to_string_lossy().into_owned();
    Ok(GitStatusResponse {
        root_path: root_str.clone(),
        is_git_repo: true,
        repo_root: Some(root_str),
        branch,
        head_oid,
        detached,
        upstream,
        ahead,
        behind,
        in_progress_op,
        staged,
        unstaged,
        untracked,
        conflicted,
        total_changes,
    })
}

pub async fn list_branches_and_tags(raw_root: &str) -> Result<BranchesResponse> {
    list_branches_and_tags_filtered(raw_root, false, 60, 60).await
}

pub async fn list_branches_and_tags_filtered(
    raw_root: &str,
    local_only: bool,
    max_remote: usize,
    max_tags: usize,
) -> Result<BranchesResponse> {
    let repo_root = require_git_root(raw_root).await?;
    let eff_remote = if local_only { 0 } else { max_remote.min(300) };
    let eff_tags = if local_only { 0 } else { max_tags.min(300) };
    let cache_key = (repo_root.clone(), local_only, eff_remote, eff_tags);
    {
        let guard = BRANCHES_CACHE.read();
        if let Some((ts, cached)) = guard.get(&cache_key) {
            if ts.elapsed() <= BRANCHES_CACHE_TTL {
                return Ok(cached.clone());
            }
        }
    }

    let fmt = "%(refname)%00%(refname:short)%00%(objectname:short)%00%(HEAD)%00%(upstream:short)%00%(upstream:track)%00%(authordate:iso-strict)%00%(contents:subject)%1e";
    let heads_args = vec![
        "for-each-ref".to_string(),
        "--sort=-committerdate".to_string(),
        format!("--count={MAX_LOCAL_BRANCHES}"),
        format!("--format={fmt}"),
        "refs/heads".to_string(),
    ];
    let remotes_fut = async {
        if eff_remote == 0 {
            return None;
        }
        let args = vec![
            "for-each-ref".to_string(),
            "--sort=-committerdate".to_string(),
            format!("--count={eff_remote}"),
            format!("--format={fmt}"),
            "refs/remotes".to_string(),
        ];
        run_git_ok(&repo_root, &args).await.ok()
    };
    let tags_fut = async {
        if eff_tags == 0 {
            return None;
        }
        let args = vec![
            "for-each-ref".to_string(),
            "--sort=-creatordate".to_string(),
            format!("--count={eff_tags}"),
            format!("--format={fmt}"),
            "refs/tags".to_string(),
        ];
        run_git_ok(&repo_root, &args).await.ok()
    };

    let (heads_res, remotes_out, tags_out) =
        tokio::join!(run_git_ok(&repo_root, &heads_args), remotes_fut, tags_fut);
    let heads_out = heads_res?;

    let mut current_branch: Option<String> = None;
    let mut local_branches = Vec::new();
    let mut remote_branches = Vec::new();
    let mut tags = Vec::new();

    let parse_records = |text: &str,
                         cur: &mut Option<String>,
                         locals: &mut Vec<BranchEntry>,
                         remotes: &mut Vec<BranchEntry>,
                         tag_list: &mut Vec<TagEntry>| {
        for rec in text.split('\x1e') {
            let rec = rec.trim_start_matches('\n');
            if rec.is_empty() {
                continue;
            }
            let cols: Vec<&str> = rec.split('\0').collect();
            if cols.len() < 8 {
                continue;
            }
            let full_ref = cols[0];
            let short_name = cols[1];
            let oid = cols[2];
            let is_current = cols[3].trim() == "*";
            let upstream = if cols[4].is_empty() {
                None
            } else {
                Some(cols[4].to_string())
            };
            let track = cols[5].to_string();
            let date = cols[6].to_string();
            let subject = cols[7].trim().to_string();

            if full_ref.starts_with("refs/heads/") {
                if is_current {
                    *cur = Some(short_name.to_string());
                }
                locals.push(BranchEntry {
                    name: short_name.to_string(),
                    full_ref: full_ref.to_string(),
                    oid: oid.to_string(),
                    is_remote: false,
                    is_current,
                    upstream,
                    track,
                    subject,
                    author_date: date,
                });
            } else if full_ref.starts_with("refs/remotes/") {
                if short_name.ends_with("/HEAD") {
                    continue;
                }
                remotes.push(BranchEntry {
                    name: short_name.to_string(),
                    full_ref: full_ref.to_string(),
                    oid: oid.to_string(),
                    is_remote: true,
                    is_current: false,
                    upstream: None,
                    track: String::new(),
                    subject,
                    author_date: date,
                });
            } else if full_ref.starts_with("refs/tags/") {
                tag_list.push(TagEntry {
                    name: short_name.to_string(),
                    oid: oid.to_string(),
                    subject,
                    date,
                });
            }
        }
    };

    parse_records(
        &heads_out.stdout_lossy(),
        &mut current_branch,
        &mut local_branches,
        &mut remote_branches,
        &mut tags,
    );
    if let Some(ro) = remotes_out {
        parse_records(
            &ro.stdout_lossy(),
            &mut current_branch,
            &mut local_branches,
            &mut remote_branches,
            &mut tags,
        );
    }
    if let Some(to) = tags_out {
        parse_records(
            &to.stdout_lossy(),
            &mut current_branch,
            &mut local_branches,
            &mut remote_branches,
            &mut tags,
        );
    }

    let response = BranchesResponse {
        repo_root: repo_root.to_string_lossy().into_owned(),
        current_branch,
        local_branches,
        remote_branches,
        tags,
    };

    let mut guard = BRANCHES_CACHE.write();
    if guard.len() > 32 {
        guard.retain(|_, (ts, _)| ts.elapsed() <= BRANCHES_CACHE_TTL);
    }
    guard.insert(cache_key, (Instant::now(), response.clone()));

    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dir_status_map_aggregates_highest_priority_for_ancestors() {
        let mut files = HashMap::new();
        files.insert("src/a/b/new.ts".to_string(), "?".to_string());
        files.insert("src/a/mod.ts".to_string(), "M".to_string());
        files.insert("src/conflict.ts".to_string(), "U".to_string());
        files.insert("docs/readme.md".to_string(), "A".to_string());

        let dirs = build_dir_status_map(&files);
        assert_eq!(dirs.get("src/a/b").map(String::as_str), Some("?"));
        assert_eq!(dirs.get("src/a").map(String::as_str), Some("M"));
        assert_eq!(dirs.get("src").map(String::as_str), Some("U"));
        assert_eq!(dirs.get("docs").map(String::as_str), Some("A"));
        assert_eq!(dirs.get("missing"), None);
    }

    #[test]
    fn invalidate_status_cache_clears_entry_immediately() {
        let fake_root = PathBuf::from("/tmp/mateone-test-invalidate-status-cache");
        let entry = StatusFileEntry {
            path: "src/main.rs".to_string(),
            old_path: None,
            kind: FileChangeKind::Modified,
            index_status: " ".to_string(),
            worktree_status: "M".to_string(),
            staged: false,
            unstaged: true,
            conflicted: false,
            untracked: false,
        };
        store_status_cache(&fake_root, &[], &[entry], &[], &[]);
        assert_eq!(
            cached_file_status(&fake_root, "src/main.rs").as_deref(),
            Some("M")
        );
        invalidate_status_cache(&fake_root);
        assert_eq!(cached_file_status(&fake_root, "src/main.rs"), None);
    }
}

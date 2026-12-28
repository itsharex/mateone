use std::path::Path;

use crate::runner::{
    ensure_confined_existing_path, ensure_not_git_metadata, literal_pathspec, require_git_root,
    run_git_ok, run_git_raw, validate_git_ref, validate_oid, validate_rel_path,
    DEFAULT_GIT_TIMEOUT, DEFAULT_NETWORK_TIMEOUT,
};
use crate::types::{
    GitOpResult, GitStudioError, HunkActionRequest, Result, StashEntry, StashListResponse,
};

fn invalidate_repo_caches(repo_root: &Path, include_branches: bool, include_reader: bool) {
    crate::status::invalidate_status_cache(repo_root);
    if include_branches {
        crate::status::invalidate_branches_cache(repo_root);
    }
    if include_reader {
        crate::reader::invalidate_reader_caches(repo_root);
    }
}

fn normalize_paths(paths: &[String]) -> Result<Vec<String>> {
    if paths.is_empty() {
        return Err(GitStudioError::InvalidInput("no paths specified".into()));
    }
    let mut out = Vec::with_capacity(paths.len());
    for p in paths {
        let rel = validate_rel_path(p)?;
        ensure_not_git_metadata(&rel)?;
        out.push(literal_pathspec(&rel));
    }
    Ok(out)
}

pub async fn stage_files(raw_root: &str, paths: &[String]) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let specs = normalize_paths(paths)?;
    let mut args = vec!["add".to_string(), "--".to_string()];
    args.extend(specs);
    let out = run_git_ok(&repo_root, &args).await?;
    invalidate_repo_caches(&repo_root, false, false);
    Ok(GitOpResult {
        ok: true,
        message: format!("staged {} file(s)", paths.len()),
        oid: None,
        output: out.stdout_lossy(),
    })
}

pub async fn stage_all(raw_root: &str) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let args = vec!["add".to_string(), "-A".to_string()];
    let out = run_git_ok(&repo_root, &args).await?;
    invalidate_repo_caches(&repo_root, false, false);
    Ok(GitOpResult {
        ok: true,
        message: "staged all changes".to_string(),
        oid: None,
        output: out.stdout_lossy(),
    })
}

pub async fn unstage_files(raw_root: &str, paths: &[String]) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let specs = normalize_paths(paths)?;
    // Use `git reset -q HEAD -- <paths>` so it works cleanly for newly staged files too.
    // On an unborn repo without HEAD, fall back to `git rm --cached -r -- <paths>`.
    let mut args = vec![
        "reset".to_string(),
        "-q".to_string(),
        "HEAD".to_string(),
        "--".to_string(),
    ];
    args.extend(specs.clone());
    match run_git_ok(&repo_root, &args).await {
        Ok(out) => {
            invalidate_repo_caches(&repo_root, false, false);
            Ok(GitOpResult {
                ok: true,
                message: format!("unstaged {} file(s)", paths.len()),
                oid: None,
                output: out.stdout_lossy(),
            })
        }
        Err(GitStudioError::GitFailed(msg)) if msg.contains("ambiguous argument 'HEAD'") || msg.contains("Failed to resolve 'HEAD'") => {
            let mut rm_args = vec![
                "rm".to_string(),
                "--cached".to_string(),
                "-f".to_string(),
                "-r".to_string(),
                "--".to_string(),
            ];
            rm_args.extend(specs);
            let out = run_git_ok(&repo_root, &rm_args).await?;
            invalidate_repo_caches(&repo_root, false, false);
            Ok(GitOpResult {
                ok: true,
                message: format!("unstaged {} file(s)", paths.len()),
                oid: None,
                output: out.stdout_lossy(),
            })
        }
        Err(e) => Err(e),
    }
}

pub async fn unstage_all(raw_root: &str) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let args = vec!["reset".to_string(), "-q".to_string(), "HEAD".to_string()];
    let out = run_git_ok(&repo_root, &args).await?;
    invalidate_repo_caches(&repo_root, false, false);
    Ok(GitOpResult {
        ok: true,
        message: "unstaged all changes".to_string(),
        oid: None,
        output: out.stdout_lossy(),
    })
}

/// Applies a single hunk patch via stdin to `git apply` (stage / unstage / discard).
pub async fn apply_hunk_action(req: &HunkActionRequest) -> Result<GitOpResult> {
    let repo_root = require_git_root(&req.root).await?;
    let rel = validate_rel_path(&req.path)?;
    ensure_not_git_metadata(&rel)?;
    if req.raw_patch.trim().is_empty() || !req.raw_patch.trim_start().starts_with("@@ ") {
        return Err(GitStudioError::InvalidInput("invalid hunk patch header".into()));
    }
    let header_block = req.file_header.trim();
    if header_block.is_empty() {
        return Err(GitStudioError::InvalidInput("missing file header for hunk apply".into()));
    }

    // Reconstruct minimal clean single-hunk patch: keep diff/index/---/+++ lines from file_header.
    let mut patch = String::new();
    for line in header_block.lines() {
        let clean = line.strip_suffix('\r').unwrap_or(line);
        if clean.starts_with("diff --git ")
            || clean.starts_with("index ")
            || clean.starts_with("new file mode ")
            || clean.starts_with("deleted file mode ")
            || clean.starts_with("old mode ")
            || clean.starts_with("new mode ")
            || clean.starts_with("--- ")
            || clean.starts_with("+++ ")
        {
            patch.push_str(clean);
            patch.push('\n');
        }
    }
    patch.push_str(req.raw_patch.trim_end_matches('\n'));
    patch.push('\n');

    let action = req.action.trim().to_ascii_lowercase();
    let args = match action.as_str() {
        "stage" => vec![
            "apply".to_string(),
            "--cached".to_string(),
            "--whitespace=nowarn".to_string(),
            "--recount".to_string(),
            "-".to_string(),
        ],
        "unstage" => vec![
            "apply".to_string(),
            "--cached".to_string(),
            "-R".to_string(),
            "--whitespace=nowarn".to_string(),
            "--recount".to_string(),
            "-".to_string(),
        ],
        "discard" => vec![
            "apply".to_string(),
            "-R".to_string(),
            "--whitespace=nowarn".to_string(),
            "--recount".to_string(),
            "-".to_string(),
        ],
        other => {
            return Err(GitStudioError::InvalidInput(format!(
                "unknown hunk action: {other}"
            )));
        }
    };

    let out = run_git_raw(
        &repo_root,
        &args,
        Some(patch.as_bytes()),
        DEFAULT_GIT_TIMEOUT,
        256 * 1024,
    )
    .await?;
    if out.exit_code != 0 {
        return Err(GitStudioError::GitFailed(if out.stderr.is_empty() {
            format!("git apply failed with code {}", out.exit_code)
        } else {
            out.stderr
        }));
    }

    invalidate_repo_caches(&repo_root, false, false);
    Ok(GitOpResult {
        ok: true,
        message: format!("hunk {action}d for {rel}"),
        oid: None,
        output: out.stdout_lossy(),
    })
}

pub async fn discard_files(
    raw_root: &str,
    paths: &[String],
    include_untracked: bool,
) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    if paths.is_empty() {
        return Err(GitStudioError::InvalidInput("no paths specified".into()));
    }

    let mut tracked_specs = Vec::new();
    let mut removed_untracked = 0usize;

    for raw_p in paths {
        let rel = validate_rel_path(raw_p)?;
        ensure_not_git_metadata(&rel)?;
        if include_untracked {
            let target = ensure_confined_existing_path(&repo_root, &rel)?;
            let meta = std::fs::symlink_metadata(&target)?;
            if meta.is_dir() {
                std::fs::remove_dir_all(&target)?;
            } else {
                std::fs::remove_file(&target)?;
            }
            removed_untracked += 1;
        } else {
            tracked_specs.push(literal_pathspec(&rel));
        }
    }

    if include_untracked {
        invalidate_repo_caches(&repo_root, false, true);
        return Ok(GitOpResult {
            ok: true,
            message: format!("removed {removed_untracked} untracked item(s)"),
            oid: None,
            output: String::new(),
        });
    }

    let mut args = vec![
        "restore".to_string(),
        "--worktree".to_string(),
        "--".to_string(),
    ];
    args.extend(tracked_specs);
    let out = run_git_ok(&repo_root, &args).await?;
    invalidate_repo_caches(&repo_root, false, true);
    Ok(GitOpResult {
        ok: true,
        message: format!("discarded {} file(s)", paths.len()),
        oid: None,
        output: out.stdout_lossy(),
    })
}

pub async fn commit_changes(
    raw_root: &str,
    message: &str,
    amend: bool,
    stage_all_first: bool,
) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let trimmed_msg = message.trim();
    if trimmed_msg.is_empty() {
        return Err(GitStudioError::InvalidInput(
            "commit message cannot be empty".into(),
        ));
    }

    if stage_all_first {
        let _ = run_git_ok(&repo_root, &["add".to_string(), "-A".to_string()]).await?;
    }

    let mut args = vec!["commit".to_string(), "-F".to_string(), "-".to_string()];
    if amend {
        args.push("--amend".to_string());
    }
    let out = run_git_raw(
        &repo_root,
        &args,
        Some(trimmed_msg.as_bytes()),
        DEFAULT_GIT_TIMEOUT,
        256 * 1024,
    )
    .await?;
    if out.exit_code != 0 {
        let detail = if !out.stderr.is_empty() {
            out.stderr
        } else {
            out.stdout_lossy().trim().to_string()
        };
        return Err(GitStudioError::GitFailed(detail));
    }

    let head_out = run_git_ok(
        &repo_root,
        &["rev-parse".to_string(), "--short=8".to_string(), "HEAD".to_string()],
    )
    .await
    .ok();
    let oid = head_out.map(|o| o.stdout_lossy().trim().to_string());
    invalidate_repo_caches(&repo_root, true, true);

    Ok(GitOpResult {
        ok: true,
        message: if amend {
            "amended commit".to_string()
        } else {
            "created commit".to_string()
        },
        oid,
        output: out.stdout_lossy(),
    })
}

pub async fn push_changes(
    raw_root: &str,
    remote: Option<&str>,
    branch: Option<&str>,
) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let mut args = vec!["push".to_string()];
    if let Some(r) = remote {
        let rt = r.trim();
        if !rt.is_empty() {
            args.push(validate_git_ref(rt)?);
        }
    }
    if let Some(b) = branch {
        let bt = b.trim();
        if !bt.is_empty() {
            args.push(validate_git_ref(bt)?);
        }
    }
    let out = run_git_raw(&repo_root, &args, None, DEFAULT_NETWORK_TIMEOUT, 512 * 1024).await?;
    if out.exit_code != 0 {
        return Err(GitStudioError::GitFailed(if out.stderr.is_empty() {
            out.stdout_lossy()
        } else {
            out.stderr
        }));
    }
    invalidate_repo_caches(&repo_root, true, false);
    Ok(GitOpResult {
        ok: true,
        message: "pushed".to_string(),
        oid: None,
        output: format!("{}{}", out.stdout_lossy(), out.stderr),
    })
}

pub async fn pull_changes(raw_root: &str, rebase: bool) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let mut args = vec!["pull".to_string()];
    if rebase {
        args.push("--rebase".to_string());
    }
    let out = run_git_raw(&repo_root, &args, None, DEFAULT_NETWORK_TIMEOUT, 512 * 1024).await?;
    if out.exit_code != 0 {
        return Err(GitStudioError::GitFailed(if out.stderr.is_empty() {
            out.stdout_lossy()
        } else {
            out.stderr
        }));
    }
    invalidate_repo_caches(&repo_root, true, true);
    Ok(GitOpResult {
        ok: true,
        message: "pulled".to_string(),
        oid: None,
        output: format!("{}{}", out.stdout_lossy(), out.stderr),
    })
}

pub async fn checkout_branch(raw_root: &str, target: &str, create: bool) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let name = validate_git_ref(target)?;
    let args = if create {
        vec!["checkout".to_string(), "-b".to_string(), name.clone()]
    } else {
        vec!["checkout".to_string(), name.clone()]
    };
    let out = run_git_ok(&repo_root, &args).await?;
    invalidate_repo_caches(&repo_root, true, true);
    Ok(GitOpResult {
        ok: true,
        message: if create {
            format!("created and switched to {name}")
        } else {
            format!("switched to {name}")
        },
        oid: None,
        output: format!("{}{}", out.stdout_lossy(), out.stderr),
    })
}

pub async fn cherry_pick(raw_root: &str, raw_oid: &str) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let oid = validate_oid(raw_oid)?;
    let out = run_git_ok(&repo_root, &["cherry-pick".to_string(), oid.clone()]).await?;
    invalidate_repo_caches(&repo_root, true, true);
    Ok(GitOpResult {
        ok: true,
        message: format!("cherry-picked {oid}"),
        oid: Some(oid),
        output: out.stdout_lossy(),
    })
}

pub async fn revert_commit(raw_root: &str, raw_oid: &str) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let oid = validate_oid(raw_oid)?;
    let out = run_git_ok(
        &repo_root,
        &[
            "revert".to_string(),
            "--no-edit".to_string(),
            oid.clone(),
        ],
    )
    .await?;
    invalidate_repo_caches(&repo_root, true, true);
    Ok(GitOpResult {
        ok: true,
        message: format!("reverted {oid}"),
        oid: Some(oid),
        output: out.stdout_lossy(),
    })
}

pub async fn fetch_remote(raw_root: &str, remote: Option<&str>) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let mut args = vec!["fetch".to_string(), "--prune".to_string()];
    match remote.map(str::trim).filter(|s| !s.is_empty()) {
        Some(r) => args.push(validate_git_ref(r)?),
        None => args.push("--all".to_string()),
    }
    let out = run_git_raw(&repo_root, &args, None, DEFAULT_NETWORK_TIMEOUT, 512 * 1024).await?;
    if out.exit_code != 0 {
        return Err(GitStudioError::GitFailed(if out.stderr.is_empty() {
            out.stdout_lossy()
        } else {
            out.stderr
        }));
    }
    invalidate_repo_caches(&repo_root, true, false);
    Ok(GitOpResult {
        ok: true,
        message: "fetched".to_string(),
        oid: None,
        output: format!("{}{}", out.stdout_lossy(), out.stderr),
    })
}

pub async fn list_stashes(raw_root: &str) -> Result<StashListResponse> {
    let repo_root = require_git_root(raw_root).await?;
    let args = vec![
        "stash".to_string(),
        "list".to_string(),
        "--format=%H%x1f%gd%x1f%gs%x1f%aI".to_string(),
    ];
    let out = run_git_ok(&repo_root, &args).await?;
    let text = out.stdout_lossy();
    let mut stashes = Vec::new();
    for (fallback_idx, line) in text.lines().enumerate() {
        let trimmed = line.trim_end_matches('\r');
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split('\x1f');
        let oid = parts.next().unwrap_or("").trim().to_string();
        let selector = parts.next().unwrap_or("").trim().to_string();
        let message = parts.next().unwrap_or("").trim().to_string();
        let date = parts.next().unwrap_or("").trim().to_string();
        let index = selector
            .strip_prefix("stash@{")
            .and_then(|s| s.strip_suffix('}'))
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(fallback_idx);
        stashes.push(StashEntry {
            index,
            selector: if selector.is_empty() {
                format!("stash@{{{index}}}")
            } else {
                selector
            },
            oid,
            message,
            date,
        });
    }
    Ok(StashListResponse {
        repo_root: repo_root.to_string_lossy().to_string(),
        stashes,
    })
}

pub async fn stash_push(
    raw_root: &str,
    message: Option<&str>,
    include_untracked: bool,
) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let mut args = vec!["stash".to_string(), "push".to_string()];
    if include_untracked {
        args.push("-u".to_string());
    }
    if let Some(msg) = message.map(str::trim).filter(|s| !s.is_empty()) {
        if msg.len() > 500 {
            return Err(GitStudioError::InvalidInput(
                "stash message too long".into(),
            ));
        }
        args.push("-m".to_string());
        args.push(msg.to_string());
    }
    let out = run_git_ok(&repo_root, &args).await?;
    invalidate_repo_caches(&repo_root, false, true);
    Ok(GitOpResult {
        ok: true,
        message: "stashed changes".to_string(),
        oid: None,
        output: format!("{}{}", out.stdout_lossy(), out.stderr),
    })
}

pub async fn stash_apply_or_pop(raw_root: &str, index: usize, pop: bool) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let selector = format!("stash@{{{index}}}");
    let subcmd = if pop { "pop" } else { "apply" };
    let args = vec!["stash".to_string(), subcmd.to_string(), selector.clone()];
    let out = run_git_ok(&repo_root, &args).await?;
    invalidate_repo_caches(&repo_root, false, true);
    Ok(GitOpResult {
        ok: true,
        message: if pop {
            format!("popped {selector}")
        } else {
            format!("applied {selector}")
        },
        oid: None,
        output: format!("{}{}", out.stdout_lossy(), out.stderr),
    })
}

pub async fn stash_drop(raw_root: &str, index: usize) -> Result<GitOpResult> {
    let repo_root = require_git_root(raw_root).await?;
    let selector = format!("stash@{{{index}}}");
    let args = vec!["stash".to_string(), "drop".to_string(), selector.clone()];
    let out = run_git_ok(&repo_root, &args).await?;
    Ok(GitOpResult {
        ok: true,
        message: format!("dropped {selector}"),
        oid: None,
        output: format!("{}{}", out.stdout_lossy(), out.stderr),
    })
}

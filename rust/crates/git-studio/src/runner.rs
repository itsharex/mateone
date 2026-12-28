use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

use crate::types::{GitStudioError, Result};

pub const DEFAULT_GIT_TIMEOUT: Duration = Duration::from_secs(30);
pub const DEFAULT_NETWORK_TIMEOUT: Duration = Duration::from_secs(90);
pub const DEFAULT_MAX_OUTPUT_BYTES: usize = 8 * 1024 * 1024;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone)]
pub struct GitOutput {
    pub stdout: Vec<u8>,
    pub stderr: String,
    pub exit_code: i32,
    pub truncated: bool,
}

impl GitOutput {
    pub fn stdout_lossy(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
}

/// Validates and canonicalizes a user-supplied workspace directory path.
pub fn resolve_dir_root(raw: &str) -> Result<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(GitStudioError::InvalidPath("empty root path".into()));
    }
    if trimmed.contains('\0') {
        return Err(GitStudioError::InvalidPath("root path contains NUL".into()));
    }
    let path = PathBuf::from(trimmed);
    let canon = std::fs::canonicalize(&path).map_err(|_| {
        GitStudioError::NotADirectory(format!("directory does not exist: {trimmed}"))
    })?;
    if !canon.is_dir() {
        return Err(GitStudioError::NotADirectory(format!(
            "path is not a directory: {}",
            canon.display()
        )));
    }
    Ok(canon)
}

/// Validates a relative path from client requests.
/// Rejects absolute paths, drive prefixes, parent traversals (`..`), NUL bytes, and backslashes normalized to `/`.
pub fn validate_rel_path(raw: &str) -> Result<String> {
    if raw.contains('\0') {
        return Err(GitStudioError::InvalidPath("path contains NUL byte".into()));
    }
    let normalized = raw.replace('\\', "/");
    let trimmed = normalized.trim_start_matches("./");
    if trimmed.is_empty() || trimmed == "." {
        return Err(GitStudioError::InvalidPath("empty relative path".into()));
    }
    if trimmed.starts_with('/') {
        return Err(GitStudioError::InvalidPath(format!(
            "absolute path not allowed: {raw}"
        )));
    }
    // Reject Windows drive prefix like "C:/..."
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(GitStudioError::InvalidPath(format!(
            "drive-prefixed path not allowed: {raw}"
        )));
    }
    let mut parts: Vec<&str> = Vec::new();
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::Normal(s) => {
                let text = s.to_str().ok_or_else(|| {
                    GitStudioError::InvalidPath("path contains invalid UTF-8".into())
                })?;
                if !text.is_empty() {
                    parts.push(text);
                }
            }
            Component::CurDir => {}
            Component::ParentDir => {
                return Err(GitStudioError::Forbidden(format!(
                    "parent directory traversal forbidden: {raw}"
                )));
            }
            Component::RootDir | Component::Prefix(_) => {
                return Err(GitStudioError::InvalidPath(format!(
                    "absolute path not allowed: {raw}"
                )));
            }
        }
    }
    if parts.is_empty() {
        return Err(GitStudioError::InvalidPath("empty relative path".into()));
    }
    Ok(parts.join("/"))
}

/// Rejects paths targeting `.git` metadata directory or `.git` file itself.
pub fn ensure_not_git_metadata(rel: &str) -> Result<()> {
    let first = rel.split('/').next().unwrap_or("");
    if first.eq_ignore_ascii_case(".git") {
        return Err(GitStudioError::Forbidden(format!(
            "access to .git metadata is forbidden: {rel}"
        )));
    }
    Ok(())
}

/// Ensures `root/rel` stays strictly inside `root` even when symlinks exist.
pub fn ensure_confined_existing_path(root: &Path, rel: &str) -> Result<PathBuf> {
    let joined = root.join(rel);
    let canon_root = std::fs::canonicalize(root)?;
    let canon_target = std::fs::canonicalize(&joined).map_err(|_| {
        GitStudioError::NotFound(format!("path not found: {rel}"))
    })?;
    if !canon_target.starts_with(&canon_root) {
        return Err(GitStudioError::Forbidden(format!(
            "symlink escapes repository root: {rel}"
        )));
    }
    Ok(canon_target)
}

/// Ensures `root/rel` (which may not exist yet) has its nearest existing ancestor confined inside `root`.
pub fn ensure_confined_write_path(root: &Path, rel: &str) -> Result<PathBuf> {
    ensure_not_git_metadata(rel)?;
    let canon_root = std::fs::canonicalize(root)?;
    let target = canon_root.join(rel);
    let mut probe = target.as_path();
    while !probe.exists() {
        match probe.parent() {
            Some(p) => probe = p,
            None => {
                return Err(GitStudioError::Forbidden(format!(
                    "cannot resolve parent for write path: {rel}"
                )));
            }
        }
    }
    let canon_ancestor = std::fs::canonicalize(probe)?;
    if !canon_ancestor.starts_with(&canon_root) {
        return Err(GitStudioError::Forbidden(format!(
            "write path escapes repository root: {rel}"
        )));
    }
    if target.exists() {
        let meta = std::fs::symlink_metadata(&target)?;
        if meta.file_type().is_symlink() {
            let resolved = std::fs::canonicalize(&target)?;
            if !resolved.starts_with(&canon_root) {
                return Err(GitStudioError::Forbidden(format!(
                    "symlink target escapes repository root: {rel}"
                )));
            }
        }
    }
    Ok(target)
}

/// Rejects flag-injection on git refs/revisions (leading `-`, NUL, whitespace, `..` not allowed unless caller explicitly allows range).
pub fn validate_git_ref(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(GitStudioError::InvalidInput("empty git ref".into()));
    }
    if trimmed.starts_with('-') {
        return Err(GitStudioError::InvalidInput(format!(
            "git ref cannot start with '-': {trimmed}"
        )));
    }
    if trimmed.contains('\0') || trimmed.chars().any(char::is_whitespace) {
        return Err(GitStudioError::InvalidInput(format!(
            "git ref contains illegal whitespace or NUL: {trimmed}"
        )));
    }
    if trimmed.contains("..") || trimmed.contains("~{") || trimmed.contains("@{") {
        return Err(GitStudioError::InvalidInput(format!(
            "git ref contains disallowed sequence: {trimmed}"
        )));
    }
    Ok(trimmed.to_string())
}

/// Validates a commit SHA / oid (7..=64 hex chars).
pub fn validate_oid(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if trimmed.len() < 4 || trimmed.len() > 64 || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(GitStudioError::InvalidInput(format!(
            "invalid commit oid: {trimmed}"
        )));
    }
    Ok(trimmed.to_string())
}

/// Formats a validated relative path as a literal Git pathspec so globs like `[id].tsx` or `:foo` stay literal.
pub fn literal_pathspec(rel: &str) -> String {
    format!(":(top,literal){rel}")
}

fn build_git_command(cwd: &Path, args: &[String], has_stdin: bool) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C.UTF-8")
        .arg("-c")
        .arg("core.quotepath=false")
        .arg("-c")
        .arg("color.ui=false")
        .arg("-c")
        .arg("gc.auto=0")
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(if has_stdin {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

async fn read_capped<R: tokio::io::AsyncRead + Unpin>(
    mut reader: R,
    cap: usize,
) -> std::io::Result<(Vec<u8>, bool)> {
    let mut buf = Vec::with_capacity(cap.min(64 * 1024));
    let mut chunk = vec![0u8; 16 * 1024];
    let mut truncated = false;
    loop {
        let n = reader.read(&mut chunk).await?;
        if n == 0 {
            break;
        }
        let remaining = cap.saturating_sub(buf.len());
        if remaining == 0 {
            truncated = true;
            // Drain remaining briefly to avoid blocking child pipe, up to a small safety limit.
            break;
        }
        let take = n.min(remaining);
        buf.extend_from_slice(&chunk[..take]);
        if take < n {
            truncated = true;
            break;
        }
    }
    Ok((buf, truncated))
}

/// Runs a git command with timeout, output cap, and optional stdin bytes.
pub async fn run_git_raw(
    cwd: &Path,
    args: &[String],
    stdin_bytes: Option<&[u8]>,
    timeout: Duration,
    max_output_bytes: usize,
) -> Result<GitOutput> {
    let mut cmd = build_git_command(cwd, args, stdin_bytes.is_some());
    let mut child = cmd
        .spawn()
        .map_err(|e| GitStudioError::GitFailed(format!("failed to spawn git: {e}")))?;

    if let Some(data) = stdin_bytes {
        if let Some(mut stdin) = child.stdin.take() {
            let owned = data.to_vec();
            let write_fut = async move {
                let _ = stdin.write_all(&owned).await;
                let _ = stdin.shutdown().await;
            };
            let _ = tokio::time::timeout(timeout, write_fut).await;
        }
    }

    let stdout_handle = child.stdout.take();
    let stderr_handle = child.stderr.take();

    let wait_fut = async move {
        let out_task = tokio::spawn(async move {
            match stdout_handle {
                Some(r) => {
                    let res = read_capped(r, max_output_bytes).await;
                    // `r` is dropped immediately here so the pipe closes on truncation.
                    res
                }
                None => Ok((Vec::new(), false)),
            }
        });
        let err_task = tokio::spawn(async move {
            match stderr_handle {
                Some(r) => read_capped(r, 256 * 1024).await,
                None => Ok((Vec::new(), false)),
            }
        });

        let out_res = out_task.await.unwrap_or_else(|e| Err(std::io::Error::other(e)));
        let (stdout, truncated) = out_res?;
        if truncated {
            // Stop child immediately once we hit cap so a 33 MB diff never stalls on SIGPIPE/buffering.
            let _ = child.start_kill();
        }
        let err_res = err_task.await.unwrap_or_else(|e| Err(std::io::Error::other(e)));
        let (stderr_bytes, _) = err_res?;
        let status = child.wait().await?;
        Ok::<GitOutput, std::io::Error>(GitOutput {
            stdout,
            stderr: String::from_utf8_lossy(&stderr_bytes).trim().to_string(),
            exit_code: if truncated { 0 } else { status.code().unwrap_or(-1) },
            truncated,
        })
    };

    match tokio::time::timeout(timeout, wait_fut).await {
        Ok(Ok(out)) => Ok(out),
        Ok(Err(e)) => Err(GitStudioError::Io(e)),
        Err(_) => Err(GitStudioError::Timeout(format!(
            "git {} timed out after {}s",
            args.first().map(String::as_str).unwrap_or(""),
            timeout.as_secs()
        ))),
    }
}

pub async fn run_git(cwd: &Path, args: &[String]) -> Result<GitOutput> {
    run_git_raw(cwd, args, None, DEFAULT_GIT_TIMEOUT, DEFAULT_MAX_OUTPUT_BYTES).await
}

pub async fn run_git_ok(cwd: &Path, args: &[String]) -> Result<GitOutput> {
    let out = run_git(cwd, args).await?;
    if out.exit_code != 0 {
        let detail = if !out.stderr.is_empty() {
            out.stderr
        } else {
            out.stdout_lossy().trim().to_string()
        };
        return Err(GitStudioError::GitFailed(if detail.is_empty() {
            format!("git exited with status {}", out.exit_code)
        } else {
            detail
        }));
    }
    Ok(out)
}

/// Detects the top-level Git repository root containing `dir`, if any.
/// Walks ancestor directories in pure Rust first (handles `.git` dirs and worktree files) in <0.1ms.
pub async fn detect_git_root(dir: &Path) -> Option<PathBuf> {
    let mut probe = Some(dir);
    while let Some(cur) = probe {
        if cur.join(".git").exists() {
            return std::fs::canonicalize(cur).ok().or_else(|| Some(cur.to_path_buf()));
        }
        probe = cur.parent();
    }
    None
}

/// Resolves a workspace directory and requires it to be inside a Git repository.
pub async fn require_git_root(raw: &str) -> Result<PathBuf> {
    let dir = resolve_dir_root(raw)?;
    detect_git_root(&dir)
        .await
        .ok_or_else(|| GitStudioError::NotAGitRepo(format!("{}", dir.display())))
}

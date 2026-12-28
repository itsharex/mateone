use std::path::Path;

use crate::runner::{
    ensure_confined_existing_path, ensure_not_git_metadata, literal_pathspec, require_git_root,
    run_git_raw, validate_git_ref, validate_oid, validate_rel_path, DEFAULT_GIT_TIMEOUT,
};
use crate::types::{
    DiffHunk, DiffLine, DiffRequest, DiffResponse, FileChangeKind, FileDiff, GitStudioError,
    Result, SideBySideCell, SideBySideRow, WordSpan, MAX_DIFF_BYTES, MAX_FILE_DIFF_LINES,
    MAX_MULTI_FILE_DIFF_BYTES, MAX_MULTI_FILE_DIFF_FILES, MAX_MULTI_FILE_DIFF_LINES,
};

fn parse_hunk_header(header: &str) -> Option<(u32, u32, u32, u32)> {
    // @@ -old_start[,old_lines] +new_start[,new_lines] @@ ...
    let rest = header.strip_prefix("@@ -")?;
    let end_idx = rest.find(" @@")?;
    let range_part = &rest[..end_idx];
    let mut halves = range_part.split(" +");
    let old_part = halves.next()?;
    let new_part = halves.next()?;
    let parse_pair = |s: &str| -> Option<(u32, u32)> {
        if let Some((a, b)) = s.split_once(',') {
            Some((a.parse().ok()?, b.parse().ok()?))
        } else {
            Some((s.parse().ok()?, 1))
        }
    };
    let (os, ol) = parse_pair(old_part)?;
    let (ns, nl) = parse_pair(new_part)?;
    Some((os, ol, ns, nl))
}

/// Computes lightweight inline word-level highlight spans between a deleted and added line.
/// Uses common prefix/suffix trimming for O(N) speed without pathological LCS blowups.
pub fn compute_word_spans(old_line: &str, new_line: &str) -> (Vec<WordSpan>, Vec<WordSpan>) {
    if old_line.len() > 2_000 || new_line.len() > 2_000 {
        return (Vec::new(), Vec::new());
    }
    let old_chars: Vec<char> = old_line.chars().collect();
    let new_chars: Vec<char> = new_line.chars().collect();

    let mut prefix = 0;
    let min_len = old_chars.len().min(new_chars.len());
    while prefix < min_len && old_chars[prefix] == new_chars[prefix] {
        prefix += 1;
    }

    let mut suffix = 0;
    while suffix < (old_chars.len() - prefix)
        && suffix < (new_chars.len() - prefix)
        && old_chars[old_chars.len() - 1 - suffix] == new_chars[new_chars.len() - 1 - suffix]
    {
        suffix += 1;
    }

    // If the entire line changed with zero shared context, skip noisy full-line highlight.
    if prefix == 0 && suffix == 0 {
        return (Vec::new(), Vec::new());
    }

    let build = |chars: &[char]| -> Vec<WordSpan> {
        let mut spans = Vec::with_capacity(3);
        let mid_end = chars.len().saturating_sub(suffix);
        if prefix > 0 {
            spans.push(WordSpan {
                text: chars[..prefix].iter().collect(),
                changed: false,
            });
        }
        if mid_end > prefix {
            spans.push(WordSpan {
                text: chars[prefix..mid_end].iter().collect(),
                changed: true,
            });
        }
        if suffix > 0 {
            spans.push(WordSpan {
                text: chars[mid_end..].iter().collect(),
                changed: false,
            });
        }
        spans
    };

    (build(&old_chars), build(&new_chars))
}

fn build_side_by_side_rows(lines: &mut [DiffLine]) -> Vec<SideBySideRow> {
    let mut rows: Vec<SideBySideRow> = Vec::with_capacity(lines.len());
    let mut i = 0;
    while i < lines.len() {
        let kind = lines[i].kind.as_str();
        if kind == "context" {
            let l = &lines[i];
            rows.push(SideBySideRow {
                left: SideBySideCell {
                    line_no: l.old_line,
                    kind: "context".to_string(),
                    text: l.text.clone(),
                    spans: Vec::new(),
                },
                right: SideBySideCell {
                    line_no: l.new_line,
                    kind: "context".to_string(),
                    text: l.text.clone(),
                    spans: Vec::new(),
                },
            });
            i += 1;
        } else if kind == "del" {
            // Collect consecutive dels then consecutive adds to align pairs.
            let del_start = i;
            while i < lines.len() && lines[i].kind == "del" {
                i += 1;
            }
            let del_end = i;
            let add_start = i;
            while i < lines.len() && lines[i].kind == "add" {
                i += 1;
            }
            let add_end = i;
            let del_count = del_end - del_start;
            let add_count = add_end - add_start;
            let max_pairs = del_count.max(add_count);
            for k in 0..max_pairs {
                let d_idx = (k < del_count).then_some(del_start + k);
                let a_idx = (k < add_count).then_some(add_start + k);
                if let (Some(di), Some(ai)) = (d_idx, a_idx) {
                    let (old_spans, new_spans) =
                        compute_word_spans(&lines[di].text, &lines[ai].text);
                    lines[di].spans = old_spans.clone();
                    lines[ai].spans = new_spans.clone();
                    rows.push(SideBySideRow {
                        left: SideBySideCell {
                            line_no: lines[di].old_line,
                            kind: "del".to_string(),
                            text: lines[di].text.clone(),
                            spans: old_spans,
                        },
                        right: SideBySideCell {
                            line_no: lines[ai].new_line,
                            kind: "add".to_string(),
                            text: lines[ai].text.clone(),
                            spans: new_spans,
                        },
                    });
                } else if let Some(di) = d_idx {
                    rows.push(SideBySideRow {
                        left: SideBySideCell {
                            line_no: lines[di].old_line,
                            kind: "del".to_string(),
                            text: lines[di].text.clone(),
                            spans: Vec::new(),
                        },
                        right: SideBySideCell {
                            line_no: None,
                            kind: "empty".to_string(),
                            text: String::new(),
                            spans: Vec::new(),
                        },
                    });
                } else if let Some(ai) = a_idx {
                    rows.push(SideBySideRow {
                        left: SideBySideCell {
                            line_no: None,
                            kind: "empty".to_string(),
                            text: String::new(),
                            spans: Vec::new(),
                        },
                        right: SideBySideCell {
                            line_no: lines[ai].new_line,
                            kind: "add".to_string(),
                            text: lines[ai].text.clone(),
                            spans: Vec::new(),
                        },
                    });
                }
            }
        } else if kind == "add" {
            let l = &lines[i];
            rows.push(SideBySideRow {
                left: SideBySideCell {
                    line_no: None,
                    kind: "empty".to_string(),
                    text: String::new(),
                    spans: Vec::new(),
                },
                right: SideBySideCell {
                    line_no: l.new_line,
                    kind: "add".to_string(),
                    text: l.text.clone(),
                    spans: Vec::new(),
                },
            });
            i += 1;
        } else {
            i += 1;
        }
    }
    rows
}

/// Parses a full unified `git diff` output into structured files, hunks, side-by-side rows, and word spans.
pub fn parse_unified_diff(raw: &str) -> (Vec<FileDiff>, u32, u32) {
    let mut files: Vec<FileDiff> = Vec::new();
    let mut total_add: u32 = 0;
    let mut total_del: u32 = 0;

    let mut cur_file: Option<FileDiff> = None;
    let mut cur_header_lines: Vec<String> = Vec::new();
    let mut cur_hunk_header: Option<String> = None;
    let mut cur_hunk_coords: (u32, u32, u32, u32) = (0, 0, 0, 0);
    let mut cur_hunk_lines: Vec<DiffLine> = Vec::new();
    let mut cur_hunk_raw: Vec<String> = Vec::new();
    let mut old_ln: u32 = 0;
    let mut new_ln: u32 = 0;
    let mut file_line_count: usize = 0;

    let flush_hunk = |file: &mut FileDiff,
                      hunk_header: &mut Option<String>,
                      coords: (u32, u32, u32, u32),
                      hunk_lines: &mut Vec<DiffLine>,
                      hunk_raw: &mut Vec<String>| {
        if let Some(header) = hunk_header.take() {
            let mut lines = std::mem::take(hunk_lines);
            let rows = build_side_by_side_rows(&mut lines);
            let mut raw_patch = header.clone();
            raw_patch.push('\n');
            for rl in hunk_raw.drain(..) {
                raw_patch.push_str(&rl);
                raw_patch.push('\n');
            }
            let idx = file.hunks.len();
            file.hunks.push(DiffHunk {
                index: idx,
                header,
                old_start: coords.0,
                old_lines: coords.1,
                new_start: coords.2,
                new_lines: coords.3,
                lines,
                rows,
                raw_patch,
            });
        }
    };

    let flush_file = |files: &mut Vec<FileDiff>,
                      cur_file: &mut Option<FileDiff>,
                      cur_header_lines: &mut Vec<String>,
                      hunk_header: &mut Option<String>,
                      coords: (u32, u32, u32, u32),
                      hunk_lines: &mut Vec<DiffLine>,
                      hunk_raw: &mut Vec<String>| {
        if let Some(mut f) = cur_file.take() {
            flush_hunk(&mut f, hunk_header, coords, hunk_lines, hunk_raw);
            if !cur_header_lines.is_empty() {
                f.file_header = Some(cur_header_lines.join("\n"));
                cur_header_lines.clear();
            }
            files.push(f);
        }
    };

    for raw_line in raw.lines() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if let Some(rest) = line.strip_prefix("diff --git ") {
            flush_file(
                &mut files,
                &mut cur_file,
                &mut cur_header_lines,
                &mut cur_hunk_header,
                cur_hunk_coords,
                &mut cur_hunk_lines,
                &mut cur_hunk_raw,
            );
            file_line_count = 0;
            let (old_p, new_p) = parse_diff_git_paths(rest);
            cur_header_lines.push(line.to_string());
            cur_file = Some(FileDiff {
                path: new_p,
                old_path: old_p,
                kind: FileChangeKind::Modified,
                additions: 0,
                deletions: 0,
                binary: false,
                truncated: false,
                file_header: None,
                hunks: Vec::new(),
            });
            continue;
        }

        let Some(ref mut f) = cur_file else {
            continue;
        };

        if cur_hunk_header.is_none() {
            if line.starts_with("new file mode") {
                f.kind = FileChangeKind::Added;
                cur_header_lines.push(line.to_string());
            } else if line.starts_with("deleted file mode") {
                f.kind = FileChangeKind::Deleted;
                cur_header_lines.push(line.to_string());
            } else if let Some(rf) = line.strip_prefix("rename from ") {
                f.kind = FileChangeKind::Renamed;
                f.old_path = Some(rf.to_string());
                cur_header_lines.push(line.to_string());
            } else if let Some(rt) = line.strip_prefix("rename to ") {
                f.kind = FileChangeKind::Renamed;
                f.path = rt.to_string();
                cur_header_lines.push(line.to_string());
            } else if line.starts_with("Binary files ") || line.starts_with("GIT binary patch") {
                f.binary = true;
                cur_header_lines.push(line.to_string());
            } else if line.starts_with("@@ ") {
                let coords = parse_hunk_header(line).unwrap_or((1, 0, 1, 0));
                cur_hunk_header = Some(line.to_string());
                cur_hunk_coords = coords;
                old_ln = coords.0;
                new_ln = coords.2;
            } else {
                if let Some(p) = line.strip_prefix("+++ b/") {
                    if p != "/dev/null" {
                        f.path = p.to_string();
                    }
                } else if let Some(p) = line.strip_prefix("--- a/") {
                    if p != "/dev/null" && f.kind == FileChangeKind::Renamed {
                        f.old_path = Some(p.to_string());
                    }
                }
                cur_header_lines.push(line.to_string());
            }
            continue;
        }

        if line.starts_with("@@ ") {
            flush_hunk(
                f,
                &mut cur_hunk_header,
                cur_hunk_coords,
                &mut cur_hunk_lines,
                &mut cur_hunk_raw,
            );
            let coords = parse_hunk_header(line).unwrap_or((1, 0, 1, 0));
            cur_hunk_header = Some(line.to_string());
            cur_hunk_coords = coords;
            old_ln = coords.0;
            new_ln = coords.2;
            continue;
        }

        if f.truncated {
            continue;
        }
        if file_line_count >= MAX_FILE_DIFF_LINES {
            f.truncated = true;
            continue;
        }
        file_line_count += 1;

        if let Some(text) = line.strip_prefix('+') {
            f.additions = f.additions.saturating_add(1);
            total_add = total_add.saturating_add(1);
            cur_hunk_lines.push(DiffLine {
                kind: "add".to_string(),
                old_line: None,
                new_line: Some(new_ln),
                text: text.to_string(),
                spans: Vec::new(),
            });
            cur_hunk_raw.push(line.to_string());
            new_ln = new_ln.saturating_add(1);
        } else if let Some(text) = line.strip_prefix('-') {
            f.deletions = f.deletions.saturating_add(1);
            total_del = total_del.saturating_add(1);
            cur_hunk_lines.push(DiffLine {
                kind: "del".to_string(),
                old_line: Some(old_ln),
                new_line: None,
                text: text.to_string(),
                spans: Vec::new(),
            });
            cur_hunk_raw.push(line.to_string());
            old_ln = old_ln.saturating_add(1);
        } else if let Some(text) = line.strip_prefix(' ') {
            cur_hunk_lines.push(DiffLine {
                kind: "context".to_string(),
                old_line: Some(old_ln),
                new_line: Some(new_ln),
                text: text.to_string(),
                spans: Vec::new(),
            });
            cur_hunk_raw.push(line.to_string());
            old_ln = old_ln.saturating_add(1);
            new_ln = new_ln.saturating_add(1);
        } else if line.starts_with("\\ No newline") {
            cur_hunk_raw.push(line.to_string());
        }
    }

    flush_file(
        &mut files,
        &mut cur_file,
        &mut cur_header_lines,
        &mut cur_hunk_header,
        cur_hunk_coords,
        &mut cur_hunk_lines,
        &mut cur_hunk_raw,
    );

    (files, total_add, total_del)
}

fn parse_diff_git_paths(rest: &str) -> (Option<String>, String) {
    // Format: "a/path1 b/path2"
    if let Some(stripped_a) = rest.strip_prefix("a/") {
        if let Some(pos) = stripped_a.rfind(" b/") {
            let old_p = &stripped_a[..pos];
            let new_p = &stripped_a[pos + 3..];
            if old_p != new_p {
                return (Some(old_p.to_string()), new_p.to_string());
            }
            return (None, new_p.to_string());
        }
    }
    (None, rest.to_string())
}

fn read_bounded_bytes(path: &Path, max_bytes: usize) -> std::io::Result<(Vec<u8>, bool)> {
    use std::io::Read;
    let file = std::fs::File::open(path)?;
    let cap = max_bytes.saturating_add(1);
    let mut buf = Vec::with_capacity(cap.min(64 * 1024));
    file.take(cap as u64).read_to_end(&mut buf)?;
    let truncated = buf.len() > max_bytes;
    if truncated {
        buf.truncate(max_bytes);
    }
    Ok((buf, truncated))
}

fn build_untracked_diff(repo_root: &Path, rel_path: &str) -> Result<FileDiff> {
    ensure_not_git_metadata(rel_path)?;
    let target = ensure_confined_existing_path(repo_root, rel_path)?;
    let meta = std::fs::metadata(&target)?;
    if meta.is_dir() {
        return Err(GitStudioError::InvalidInput("cannot diff a directory".into()));
    }
    let (bytes, bytes_truncated) = read_bounded_bytes(&target, MAX_DIFF_BYTES)?;
    let sample = &bytes[..];
    let binary = memchr::memchr(0, sample).is_some();
    if binary {
        return Ok(FileDiff {
            path: rel_path.to_string(),
            old_path: None,
            kind: FileChangeKind::Untracked,
            additions: 0,
            deletions: 0,
            binary: true,
            truncated: bytes_truncated,
            file_header: None,
            hunks: Vec::new(),
        });
    }

    let text = String::from_utf8_lossy(sample);
    let all_lines: Vec<&str> = text.lines().collect();
    let truncated = bytes_truncated || all_lines.len() > MAX_FILE_DIFF_LINES;
    let take_n = all_lines.len().min(MAX_FILE_DIFF_LINES);
    let mut lines = Vec::with_capacity(take_n);
    let mut raw_patch = format!("@@ -0,0 +1,{take_n} @@\n");
    for (idx, line) in all_lines.iter().take(take_n).enumerate() {
        let clean = line.strip_suffix('\r').unwrap_or(line);
        let ln = (idx + 1) as u32;
        lines.push(DiffLine {
            kind: "add".to_string(),
            old_line: None,
            new_line: Some(ln),
            text: clean.to_string(),
            spans: Vec::new(),
        });
        raw_patch.push('+');
        raw_patch.push_str(clean);
        raw_patch.push('\n');
    }
    let rows = build_side_by_side_rows(&mut lines);
    let hunk = if take_n > 0 {
        vec![DiffHunk {
            index: 0,
            header: format!("@@ -0,0 +1,{take_n} @@"),
            old_start: 0,
            old_lines: 0,
            new_start: 1,
            new_lines: take_n as u32,
            lines,
            rows,
            raw_patch,
        }]
    } else {
        Vec::new()
    };

    Ok(FileDiff {
        path: rel_path.to_string(),
        old_path: None,
        kind: FileChangeKind::Untracked,
        additions: take_n as u32,
        deletions: 0,
        binary: false,
        truncated,
        file_header: Some(format!(
            "diff --git a/{rel_path} b/{rel_path}\nnew file mode 100644\n--- /dev/null\n+++ b/{rel_path}"
        )),
        hunks: hunk,
    })
}

pub async fn read_diff(req: &DiffRequest) -> Result<DiffResponse> {
    let repo_root = require_git_root(&req.root).await?;
    let ctx = req.context_lines.unwrap_or(3).min(20);
    let scope = req.scope.trim().to_ascii_lowercase();

    if scope == "untracked" {
        let rel = validate_rel_path(
            req.path
                .as_deref()
                .ok_or_else(|| GitStudioError::InvalidInput("path required for untracked diff".into()))?,
        )?;
        let repo_root_clone = repo_root.clone();
        let rel_clone = rel.clone();
        let f = tokio::task::spawn_blocking(move || build_untracked_diff(&repo_root_clone, &rel_clone))
            .await
            .map_err(|e| GitStudioError::Io(std::io::Error::other(e)))??;
        let add = f.additions;
        let del = f.deletions;
        let trunc = f.truncated;
        return Ok(DiffResponse {
            repo_root: repo_root.to_string_lossy().into_owned(),
            scope,
            files: vec![f],
            total_additions: add,
            total_deletions: del,
            truncated: trunc,
        });
    }

    let mut args = vec![
        "diff".to_string(),
        "--no-color".to_string(),
        "--no-ext-diff".to_string(),
        "--find-renames".to_string(),
        format!("-U{ctx}"),
    ];

    match scope.as_str() {
        "unstaged" => {}
        "staged" => args.push("--cached".to_string()),
        "commit" => {
            let oid = validate_oid(
                req.oid
                    .as_deref()
                    .ok_or_else(|| GitStudioError::InvalidInput("oid required for commit diff".into()))?,
            )?;
            args = vec![
                "show".to_string(),
                "-m".to_string(),
                "--first-parent".to_string(),
                "--no-color".to_string(),
                "--no-ext-diff".to_string(),
                "--find-renames".to_string(),
                "--pretty=format:".to_string(),
                format!("-U{ctx}"),
                oid,
            ];
        }
        "branch" => {
            let base = validate_git_ref(
                req.base
                    .as_deref()
                    .ok_or_else(|| GitStudioError::InvalidInput("base ref required".into()))?,
            )?;
            let head = validate_git_ref(req.head.as_deref().unwrap_or("HEAD"))?;
            args.push(format!("{base}...{head}"));
        }
        other => {
            return Err(GitStudioError::InvalidInput(format!(
                "unknown diff scope: {other}"
            )));
        }
    }

    let has_path_filter = req
        .path
        .as_deref()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    if let Some(ref p) = req.path {
        let pt = p.trim();
        if !pt.is_empty() {
            let rel = validate_rel_path(pt)?;
            args.push("--".to_string());
            args.push(literal_pathspec(&rel));
        }
    } else {
        args.push("--".to_string());
    }

    let max_bytes = if has_path_filter {
        MAX_DIFF_BYTES
    } else {
        MAX_MULTI_FILE_DIFF_BYTES
    };
    let out = run_git_raw(&repo_root, &args, None, DEFAULT_GIT_TIMEOUT, max_bytes).await?;
    if out.exit_code != 0 && !out.truncated && !out.stderr.is_empty() {
        return Err(GitStudioError::GitFailed(out.stderr));
    }

    let text = out.stdout_lossy();
    let raw_truncated = out.truncated;
    let (mut files, total_additions, total_deletions, capped_multi) =
        tokio::task::spawn_blocking(move || {
            let (mut parsed, add, del) = parse_unified_diff(&text);
            let mut hit_cap = raw_truncated;
            if !has_path_filter {
                if parsed.len() > MAX_MULTI_FILE_DIFF_FILES {
                    parsed.truncate(MAX_MULTI_FILE_DIFF_FILES);
                    hit_cap = true;
                }
                let mut total_lines = 0usize;
                for f in &mut parsed {
                    for h in &mut f.hunks {
                        if total_lines >= MAX_MULTI_FILE_DIFF_LINES {
                            h.lines.clear();
                            h.rows.clear();
                            f.truncated = true;
                            hit_cap = true;
                            continue;
                        }
                        let rem = MAX_MULTI_FILE_DIFF_LINES - total_lines;
                        if h.lines.len() > rem {
                            h.lines.truncate(rem);
                            if h.rows.len() > rem {
                                h.rows.truncate(rem);
                            }
                            f.truncated = true;
                            hit_cap = true;
                        }
                        total_lines += h.lines.len();
                    }
                    f.hunks.retain(|h| !h.lines.is_empty());
                }
            }
            (parsed, add, del, hit_cap)
        })
        .await
        .map_err(|e| GitStudioError::GitFailed(format!("diff parse failed: {e}")))?;
    // Ensure clean summary counters if multi-file cap stripped trailing empty files.
    if capped_multi && !has_path_filter && files.iter().any(|f| f.truncated) {
        files.retain(|f| f.binary || !f.hunks.is_empty() || f.truncated);
    }

    Ok(DiffResponse {
        repo_root: repo_root.to_string_lossy().into_owned(),
        scope,
        files,
        total_additions,
        total_deletions,
        truncated: capped_multi,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_bounded_bytes_truncates_oversized_file_without_loading_all() {
        let dir = std::env::temp_dir().join(format!("mo-git-bounded-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let file = dir.join("big.bin");
        std::fs::write(&file, vec![b'a'; 1024]).expect("write temp file");

        let (small, small_trunc) = read_bounded_bytes(&file, 2048).expect("read full");
        assert_eq!(small.len(), 1024);
        assert!(!small_trunc);

        let (capped, capped_trunc) = read_bounded_bytes(&file, 256).expect("read bounded");
        assert_eq!(capped.len(), 256);
        assert!(capped_trunc);

        let _ = std::fs::remove_dir_all(&dir);
    }
}

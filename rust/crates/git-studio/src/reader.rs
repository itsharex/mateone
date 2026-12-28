use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use crate::runner::{
    detect_git_root, ensure_confined_existing_path, ensure_confined_write_path,
    ensure_not_git_metadata, resolve_dir_root, run_git, run_git_raw, validate_rel_path,
    DEFAULT_GIT_TIMEOUT,
};
use crate::status::read_status;
use crate::types::{
    BlameLine, CodeFileResponse, FileTreeNode, GitStudioError, ProjectTreeResponse, Result,
    SaveCodeFileResponse, SearchCodeResponse, SearchMatchItem, MAX_CODE_FILE_BYTES,
    MAX_SEARCH_MATCHES, MAX_TREE_ENTRIES,
};

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".turbo",
    "__pycache__",
    ".venv",
    "venv",
];

fn detect_language(path: &str) -> Option<String> {
    let lower = path.to_ascii_lowercase();
    let name = lower.rsplit('/').next().unwrap_or(&lower);
    let ext = name.rsplit('.').next().unwrap_or("");
    let lang = match name {
        "dockerfile" => "dockerfile",
        "makefile" => "makefile",
        "cargo.toml" | "cargo.lock" => "toml",
        _ => match ext {
            "rs" => "rust",
            "ts" | "mts" | "cts" => "typescript",
            "tsx" => "typescript",
            "js" | "mjs" | "cjs" => "javascript",
            "jsx" => "javascript",
            "json" | "jsonc" => "json",
            "toml" => "toml",
            "yaml" | "yml" => "yaml",
            "md" | "mdx" => "markdown",
            "py" => "python",
            "go" => "go",
            "java" => "java",
            "kt" | "kts" => "kotlin",
            "swift" => "swift",
            "c" | "h" => "c",
            "cc" | "cpp" | "cxx" | "hpp" => "cpp",
            "cs" => "csharp",
            "rb" => "ruby",
            "php" => "php",
            "sql" => "sql",
            "sh" | "bash" | "zsh" => "bash",
            "ps1" => "powershell",
            "css" | "scss" | "less" => "css",
            "html" | "htm" | "svg" | "xml" => "xml",
            "ini" | "conf" | "env" => "ini",
            _ => return None,
        },
    };
    Some(lang.to_string())
}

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

fn merge_status(existing: &mut Option<String>, candidate: &str) {
    let take = match existing {
        Some(prev) => status_priority(candidate) > status_priority(prev),
        None => true,
    };
    if take {
        *existing = Some(candidate.to_string());
    }
}

fn collect_dir_fallback(
    root: &Path,
    dir: &Path,
    paths: &mut Vec<String>,
    truncated: &mut bool,
    depth: usize,
) {
    if depth > 14 || *truncated {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = rd.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        if paths.len() >= MAX_TREE_ENTRIES {
            *truncated = true;
            return;
        }
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        let path = entry.path();
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_dir() {
            if SKIP_DIRS.contains(&name_str.as_ref()) {
                continue;
            }
            collect_dir_fallback(root, &path, paths, truncated, depth + 1);
        } else if ft.is_file() {
            if let Ok(rel) = path.strip_prefix(root) {
                let s = rel.to_string_lossy().replace('\\', "/");
                if !s.is_empty() {
                    paths.push(s);
                }
            }
        }
    }
}

#[derive(Default)]
struct TreeBuilder {
    dirs: BTreeMap<String, TreeBuilder>,
    files: BTreeMap<String, (String, Option<u64>, Option<String>)>,
    dir_status: Option<String>,
}

impl TreeBuilder {
    fn insert(&mut self, parts: &[&str], full_path: &str, size: Option<u64>, status: Option<&str>) {
        if let Some(st) = status {
            merge_status(&mut self.dir_status, st);
        }
        if parts.is_empty() {
            return;
        }
        if parts.len() == 1 {
            self.files.insert(
                parts[0].to_string(),
                (full_path.to_string(), size, status.map(ToString::to_string)),
            );
            return;
        }
        let child = self.dirs.entry(parts[0].to_string()).or_default();
        child.insert(&parts[1..], full_path, size, status);
    }

    fn into_nodes(self, prefix: &str) -> Vec<FileTreeNode> {
        let mut nodes = Vec::with_capacity(self.dirs.len() + self.files.len());
        // Directories first (sorted)
        for (name, builder) in self.dirs {
            let path = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            let git_status = builder.dir_status.clone();
            let children = builder.into_nodes(&path);
            nodes.push(FileTreeNode {
                name,
                path,
                is_dir: true,
                size: None,
                git_status,
                children,
            });
        }
        // Files second (sorted)
        for (name, (full_path, size, git_status)) in self.files {
            nodes.push(FileTreeNode {
                name,
                path: full_path,
                is_dir: false,
                size,
                git_status,
                children: Vec::new(),
            });
        }
        nodes
    }
}

pub async fn list_project_tree(raw_root: &str) -> Result<ProjectTreeResponse> {
    let dir = resolve_dir_root(raw_root)?;
    let git_root = detect_git_root(&dir).await;
    let is_git_repo = git_root.is_some();
    let effective_root = git_root.clone().unwrap_or_else(|| dir.clone());
    let root_str = effective_root.to_string_lossy().into_owned();

    let mut status_map: HashMap<String, String> = HashMap::new();
    if is_git_repo {
        if let Ok(st) = read_status(&root_str).await {
            for e in st.conflicted {
                status_map.insert(e.path, "U".to_string());
            }
            for e in st.unstaged {
                status_map
                    .entry(e.path)
                    .or_insert_with(|| e.kind.short_code().to_string());
            }
            for e in st.staged {
                status_map
                    .entry(e.path)
                    .or_insert_with(|| e.kind.short_code().to_string());
            }
            for e in st.untracked {
                status_map.entry(e.path).or_insert_with(|| "?".to_string());
            }
        }
    }

    let mut file_paths: Vec<String> = Vec::new();
    let mut truncated = false;

    if is_git_repo {
        let args = vec![
            "ls-files".to_string(),
            "--cached".to_string(),
            "--others".to_string(),
            "--exclude-standard".to_string(),
            "-z".to_string(),
        ];
        if let Ok(out) = run_git(&effective_root, &args).await {
            if out.exit_code == 0 {
                for rec in out.stdout.split(|&b| b == 0) {
                    if rec.is_empty() {
                        continue;
                    }
                    if file_paths.len() >= MAX_TREE_ENTRIES {
                        truncated = true;
                        break;
                    }
                    let rel = String::from_utf8_lossy(rec).into_owned();
                    file_paths.push(rel);
                }
            }
        }
    }

    if file_paths.is_empty() {
        collect_dir_fallback(&effective_root, &effective_root, &mut file_paths, &mut truncated, 0);
    }

    let mut builder = TreeBuilder::default();
    let mut total_files = 0usize;
    for rel in &file_paths {
        let normalized = rel.replace('\\', "/");
        if normalized.starts_with(".git/") || normalized == ".git" {
            continue;
        }
        let full = effective_root.join(&normalized);
        let size = std::fs::metadata(&full).ok().map(|m| m.len());
        let st = status_map.get(&normalized).map(String::as_str);
        let parts: Vec<&str> = normalized.split('/').filter(|s| !s.is_empty()).collect();
        if !parts.is_empty() {
            builder.insert(&parts, &normalized, size, st);
            total_files += 1;
        }
    }

    Ok(ProjectTreeResponse {
        root_path: root_str,
        is_git_repo,
        total_files,
        truncated,
        nodes: builder.into_nodes(""),
    })
}

/// Parses `git blame --porcelain` output into per-line metadata.
pub fn parse_blame_porcelain(raw: &str) -> Vec<BlameLine> {
    let mut lines: Vec<BlameLine> = Vec::new();
    let mut meta_cache: HashMap<String, (String, i64, String)> = HashMap::new();

    let mut cur_oid = String::new();
    let mut cur_final_line: u32 = 0;
    let mut cur_author = String::new();
    let mut cur_time: i64 = 0;
    let mut cur_summary = String::new();
    let mut in_header = false;

    for raw_line in raw.lines() {
        if raw_line.starts_with('\t') {
            if !cur_oid.is_empty() && cur_final_line > 0 {
                let is_uncommitted = cur_oid.bytes().all(|b| b == b'0');
                let (author, time, summary) = if !cur_author.is_empty() {
                    meta_cache.insert(
                        cur_oid.clone(),
                        (cur_author.clone(), cur_time, cur_summary.clone()),
                    );
                    (cur_author.clone(), cur_time, cur_summary.clone())
                } else if let Some(cached) = meta_cache.get(&cur_oid) {
                    cached.clone()
                } else {
                    (String::new(), 0, String::new())
                };
                let short_oid = if is_uncommitted {
                    "uncommit".to_string()
                } else if cur_oid.len() > 8 {
                    cur_oid[..8].to_string()
                } else {
                    cur_oid.clone()
                };
                lines.push(BlameLine {
                    line: cur_final_line,
                    oid: cur_oid.clone(),
                    short_oid,
                    author: if is_uncommitted {
                        "Not Committed Yet".to_string()
                    } else {
                        author
                    },
                    author_time: time,
                    summary,
                    is_uncommitted,
                });
            }
            cur_oid.clear();
            cur_final_line = 0;
            cur_author.clear();
            cur_time = 0;
            cur_summary.clear();
            in_header = false;
            continue;
        }

        if !in_header {
            let mut parts = raw_line.split_whitespace();
            if let (Some(oid), Some(_orig), Some(final_s)) =
                (parts.next(), parts.next(), parts.next())
            {
                if oid.len() >= 7 && oid.bytes().all(|b| b.is_ascii_hexdigit()) {
                    cur_oid = oid.to_string();
                    cur_final_line = final_s.parse::<u32>().unwrap_or(0);
                    in_header = true;
                }
            }
        } else if let Some(a) = raw_line.strip_prefix("author ") {
            cur_author = a.to_string();
        } else if let Some(t) = raw_line.strip_prefix("author-time ") {
            cur_time = t.parse::<i64>().unwrap_or(0);
        } else if let Some(s) = raw_line.strip_prefix("summary ") {
            cur_summary = s.to_string();
        }
    }

    lines.sort_by_key(|b| b.line);
    lines
}

pub async fn read_code_file(
    raw_root: &str,
    raw_path: &str,
    with_blame: bool,
) -> Result<CodeFileResponse> {
    let dir = resolve_dir_root(raw_root)?;
    let git_root = detect_git_root(&dir).await;
    let effective_root = git_root.clone().unwrap_or_else(|| dir.clone());
    let rel = validate_rel_path(raw_path)?;
    ensure_not_git_metadata(&rel)?;
    let target = ensure_confined_existing_path(&effective_root, &rel)?;
    let meta = std::fs::metadata(&target)?;
    if meta.is_dir() {
        return Err(GitStudioError::InvalidInput("path is a directory".into()));
    }

    let size_bytes = meta.len();
    let bytes = std::fs::read(&target)?;
    let truncated = bytes.len() > MAX_CODE_FILE_BYTES;
    let slice = &bytes[..bytes.len().min(MAX_CODE_FILE_BYTES)];
    let binary = memchr::memchr(0, &slice[..slice.len().min(8192)]).is_some();

    let content = if binary {
        String::new()
    } else {
        String::from_utf8_lossy(slice).into_owned()
    };
    let line_count = if binary || content.is_empty() {
        0
    } else {
        content.lines().count()
    };
    let language = detect_language(&rel);

    let mut git_status = None;
    let mut blame = Vec::new();
    let mut blame_error = None;

    if let Some(ref g_root) = git_root {
        let g_root_str = g_root.to_string_lossy();
        if let Ok(st) = read_status(&g_root_str).await {
            for e in st
                .conflicted
                .iter()
                .chain(st.unstaged.iter())
                .chain(st.staged.iter())
                .chain(st.untracked.iter())
            {
                if e.path == rel {
                    git_status = Some(e.kind.short_code().to_string());
                    break;
                }
            }
        }
        if with_blame && !binary {
            let args = vec![
                "blame".to_string(),
                "--porcelain".to_string(),
                "--".to_string(),
                rel.clone(),
            ];
            match run_git_raw(g_root, &args, None, DEFAULT_GIT_TIMEOUT, 4 * 1024 * 1024).await {
                Ok(out) if out.exit_code == 0 => {
                    blame = parse_blame_porcelain(&out.stdout_lossy());
                }
                Ok(out) => {
                    blame_error = Some(if out.stderr.is_empty() {
                        "blame unavailable".to_string()
                    } else {
                        out.stderr
                    });
                }
                Err(e) => {
                    blame_error = Some(e.to_string());
                }
            }
        }
    }

    Ok(CodeFileResponse {
        root_path: effective_root.to_string_lossy().into_owned(),
        path: rel,
        size_bytes,
        line_count,
        binary,
        truncated,
        readonly: binary || truncated || meta.permissions().readonly(),
        content,
        language,
        git_status,
        blame,
        blame_error,
    })
}

pub async fn save_code_file(
    raw_root: &str,
    raw_path: &str,
    content: &str,
) -> Result<SaveCodeFileResponse> {
    if content.len() > MAX_CODE_FILE_BYTES {
        return Err(GitStudioError::InvalidInput(format!(
            "file exceeds max editable size ({MAX_CODE_FILE_BYTES} bytes)"
        )));
    }
    let dir = resolve_dir_root(raw_root)?;
    let git_root = detect_git_root(&dir).await;
    let effective_root = git_root.unwrap_or(dir);
    let rel = validate_rel_path(raw_path)?;
    let target = ensure_confined_write_path(&effective_root, &rel)?;

    let parent = target
        .parent()
        .ok_or_else(|| GitStudioError::InvalidPath("invalid target parent".into()))?;
    std::fs::create_dir_all(parent)?;

    // Atomic write via sibling temp file + rename.
    let tmp_name = format!(
        ".mateone-tmp-{}-{}",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
    );
    let tmp_path = parent.join(tmp_name);
    std::fs::write(&tmp_path, content.as_bytes())?;
    if let Err(e) = std::fs::rename(&tmp_path, &target) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(GitStudioError::Io(e));
    }

    Ok(SaveCodeFileResponse {
        root_path: effective_root.to_string_lossy().into_owned(),
        path: rel,
        bytes_written: content.len(),
        line_count: if content.is_empty() {
            0
        } else {
            content.lines().count()
        },
    })
}

pub async fn search_project_code(
    raw_root: &str,
    query: &str,
    case_sensitive: bool,
    limit: Option<usize>,
) -> Result<SearchCodeResponse> {
    let q = query.trim();
    if q.is_empty() {
        return Err(GitStudioError::InvalidInput("empty search query".into()));
    }
    let cap = limit.unwrap_or(150).clamp(1, MAX_SEARCH_MATCHES);
    let dir = resolve_dir_root(raw_root)?;
    let git_root = detect_git_root(&dir).await;
    let effective_root = git_root.clone().unwrap_or_else(|| dir.clone());
    let root_str = effective_root.to_string_lossy().into_owned();

    let mut matches = Vec::new();
    let mut truncated = false;

    if let Some(ref g_root) = git_root {
        let mut args = vec![
            "grep".to_string(),
            "-n".to_string(),
            "--column".to_string(),
            "-I".to_string(),
            "-F".to_string(),
        ];
        if !case_sensitive {
            args.push("-i".to_string());
        }
        args.push("-e".to_string());
        args.push(q.to_string());
        args.push("--".to_string());

        if let Ok(out) = run_git_raw(g_root, &args, None, DEFAULT_GIT_TIMEOUT, 2 * 1024 * 1024).await
        {
            if out.exit_code == 0 {
                let text = out.stdout_lossy();
                for line in text.lines() {
                    if matches.len() >= cap {
                        truncated = true;
                        break;
                    }
                    // Format: path:line:col:preview
                    let mut it = line.splitn(4, ':');
                    let (Some(p), Some(ln_s), Some(col_s), Some(prev)) =
                        (it.next(), it.next(), it.next(), it.next())
                    else {
                        continue;
                    };
                    let ln = ln_s.parse::<u32>().unwrap_or(0);
                    let col = col_s.parse::<u32>().unwrap_or(1);
                    if ln > 0 {
                        let preview = if prev.chars().count() > 240 {
                            prev.chars().take(240).collect()
                        } else {
                            prev.to_string()
                        };
                        matches.push(SearchMatchItem {
                            path: p.to_string(),
                            line: ln,
                            column: col,
                            preview,
                        });
                    }
                }
                if out.truncated {
                    truncated = true;
                }
            }
        }
        return Ok(SearchCodeResponse {
            root_path: root_str,
            query: q.to_string(),
            matches,
            truncated,
        });
    }

    // Fallback search for non-git directories.
    let needle = if case_sensitive {
        q.to_string()
    } else {
        q.to_lowercase()
    };
    let mut paths = Vec::new();
    let mut tree_trunc = false;
    collect_dir_fallback(&effective_root, &effective_root, &mut paths, &mut tree_trunc, 0);
    for rel in paths {
        if matches.len() >= cap {
            truncated = true;
            break;
        }
        let full = effective_root.join(&rel);
        let Ok(meta) = std::fs::metadata(&full) else {
            continue;
        };
        if meta.len() > 512 * 1024 {
            continue;
        }
        let Ok(bytes) = std::fs::read(&full) else {
            continue;
        };
        if memchr::memchr(0, &bytes[..bytes.len().min(4096)]).is_some() {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        for (idx, line) in text.lines().enumerate() {
            let hay = if case_sensitive {
                line.to_string()
            } else {
                line.to_lowercase()
            };
            if let Some(pos) = hay.find(&needle) {
                let preview = if line.chars().count() > 240 {
                    line.chars().take(240).collect()
                } else {
                    line.to_string()
                };
                matches.push(SearchMatchItem {
                    path: rel.clone(),
                    line: (idx + 1) as u32,
                    column: (pos + 1) as u32,
                    preview,
                });
                if matches.len() >= cap {
                    truncated = true;
                    break;
                }
            }
        }
    }

    Ok(SearchCodeResponse {
        root_path: root_str,
        query: q.to_string(),
        matches,
        truncated,
    })
}

use std::collections::HashMap;

use crate::runner::{literal_pathspec, require_git_root, run_git_ok, validate_git_ref, validate_oid, validate_rel_path};
use crate::types::{
    CommitChangedFile, CommitDetailResponse, CommitGraphItem, CommitLogQuery, CommitLogResponse,
    FileChangeKind, GitStudioError, GraphEdge, RefBadge, Result, MAX_LOG_LIMIT,
};

const PALETTE_SIZE: u8 = 8;

/// Parses git `%D` decorate string into typed ref badges.
pub fn parse_ref_badges(raw: &str) -> Vec<RefBadge> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for part in trimmed.split(',') {
        let p = part.trim();
        if p.is_empty() {
            continue;
        }
        if let Some(target) = p.strip_prefix("HEAD -> ") {
            out.push(RefBadge {
                name: target.trim().to_string(),
                kind: "head".to_string(),
            });
        } else if p == "HEAD" {
            out.push(RefBadge {
                name: "HEAD".to_string(),
                kind: "head".to_string(),
            });
        } else if let Some(tag) = p.strip_prefix("tag: ") {
            out.push(RefBadge {
                name: tag.trim().to_string(),
                kind: "tag".to_string(),
            });
        } else if p.contains('/') && !p.starts_with("refs/heads/") {
            // Heuristic: remote branches typically have origin/...
            out.push(RefBadge {
                name: p.to_string(),
                kind: "remote".to_string(),
            });
        } else {
            out.push(RefBadge {
                name: p.to_string(),
                kind: "branch".to_string(),
            });
        }
    }
    out
}

#[derive(Debug, Clone)]
pub struct RawCommit {
    pub oid: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    pub author_date: String,
    pub refs: Vec<RefBadge>,
    pub subject: String,
}

/// Pure-Rust colored commit graph lane layout engine (GitKraken / IDEA Log style).
/// Produces per-row `lane`, `color_idx`, and `edges` (`top`, `bottom`, `pass`) for clean SVG rendering.
pub fn compute_graph_lanes(raw_commits: Vec<RawCommit>) -> (Vec<CommitGraphItem>, usize) {
    // Each active lane tracks the commit OID it is currently waiting for and its color index.
    let mut lanes: Vec<Option<(String, u8)>> = Vec::new();
    let mut next_color: u8 = 0;
    let mut max_lanes: usize = 1;
    let mut items: Vec<CommitGraphItem> = Vec::with_capacity(raw_commits.len());

    let alloc_color = |counter: &mut u8| -> u8 {
        let c = *counter % PALETTE_SIZE;
        *counter = counter.wrapping_add(1);
        c
    };

    for commit in raw_commits {
        let mut edges: Vec<GraphEdge> = Vec::new();

        // Snapshot incoming lanes that match this commit OID.
        let matching_lanes: Vec<usize> = lanes
            .iter()
            .enumerate()
            .filter_map(|(idx, slot)| match slot {
                Some((oid, _)) if oid == &commit.oid => Some(idx),
                _ => None,
            })
            .collect();

        // Determine primary lane and color for this commit node.
        let (commit_lane, commit_color) = if let Some(&first_idx) = matching_lanes.first() {
            let color = lanes[first_idx]
                .as_ref()
                .map(|(_, c)| *c)
                .unwrap_or_else(|| alloc_color(&mut next_color));
            (first_idx, color)
        } else {
            let color = alloc_color(&mut next_color);
            if let Some(free_idx) = lanes.iter().position(Option::is_none) {
                lanes[free_idx] = Some((commit.oid.clone(), color));
                (free_idx, color)
            } else {
                let idx = lanes.len();
                lanes.push(Some((commit.oid.clone(), color)));
                (idx, color)
            }
        };

        // Record incoming "top" edges for every lane converging onto this commit.
        for &m_idx in &matching_lanes {
            let color = lanes[m_idx]
                .as_ref()
                .map(|(_, c)| *c)
                .unwrap_or(commit_color);
            edges.push(GraphEdge {
                from_lane: m_idx,
                to_lane: commit_lane,
                color_idx: color,
                kind: "top".to_string(),
            });
            if m_idx != commit_lane {
                lanes[m_idx] = None;
            }
        }

        // Record "pass" edges for all unrelated active lanes continuing straight through this row.
        for (idx, slot) in lanes.iter().enumerate() {
            if let Some((_, color)) = slot {
                if !matching_lanes.contains(&idx) && idx != commit_lane {
                    edges.push(GraphEdge {
                        from_lane: idx,
                        to_lane: idx,
                        color_idx: *color,
                        kind: "pass".to_string(),
                    });
                }
            }
        }

        // Route parents onto lanes for the next row.
        if commit.parents.is_empty() {
            lanes[commit_lane] = None;
        } else {
            let first_parent = &commit.parents[0];
            // Check if another active lane already waits for first_parent; if so, merge into it.
            let existing_first = lanes
                .iter()
                .enumerate()
                .find(|(idx, slot)| {
                    *idx != commit_lane
                        && matches!(slot, Some((oid, _)) if oid == first_parent)
                })
                .map(|(idx, _)| idx);

            if let Some(target_idx) = existing_first {
                edges.push(GraphEdge {
                    from_lane: commit_lane,
                    to_lane: target_idx,
                    color_idx: commit_color,
                    kind: "bottom".to_string(),
                });
                lanes[commit_lane] = None;
            } else {
                lanes[commit_lane] = Some((first_parent.clone(), commit_color));
                edges.push(GraphEdge {
                    from_lane: commit_lane,
                    to_lane: commit_lane,
                    color_idx: commit_color,
                    kind: "bottom".to_string(),
                });
            }

            // Secondary parents (merges)
            for parent_oid in commit.parents.iter().skip(1) {
                let existing = lanes
                    .iter()
                    .enumerate()
                    .find(|(_, slot)| matches!(slot, Some((oid, _)) if oid == parent_oid))
                    .map(|(idx, slot)| (idx, slot.as_ref().map(|(_, c)| *c).unwrap_or(0)));

                if let Some((p_lane, p_color)) = existing {
                    edges.push(GraphEdge {
                        from_lane: commit_lane,
                        to_lane: p_lane,
                        color_idx: p_color,
                        kind: "bottom".to_string(),
                    });
                } else {
                    let branch_color = alloc_color(&mut next_color);
                    let target_lane = if let Some(free_idx) = lanes.iter().position(Option::is_none) {
                        lanes[free_idx] = Some((parent_oid.clone(), branch_color));
                        free_idx
                    } else {
                        let idx = lanes.len();
                        lanes.push(Some((parent_oid.clone(), branch_color)));
                        idx
                    };
                    edges.push(GraphEdge {
                        from_lane: commit_lane,
                        to_lane: target_lane,
                        color_idx: branch_color,
                        kind: "bottom".to_string(),
                    });
                }
            }
        }

        // Track width before trimming trailing empty lanes.
        let active_width = lanes
            .iter()
            .rposition(Option::is_some)
            .map(|i| i + 1)
            .unwrap_or(1)
            .max(commit_lane + 1);
        let edge_max = edges
            .iter()
            .map(|e| e.from_lane.max(e.to_lane) + 1)
            .max()
            .unwrap_or(1);
        max_lanes = max_lanes.max(active_width).max(edge_max);

        // Trim trailing None slots to keep lane indices compact.
        while matches!(lanes.last(), Some(None)) {
            lanes.pop();
        }

        let short_oid = if commit.oid.len() > 8 {
            commit.oid[..8].to_string()
        } else {
            commit.oid.clone()
        };
        let is_merge = commit.parents.len() > 1;
        items.push(CommitGraphItem {
            oid: commit.oid,
            short_oid,
            parents: commit.parents,
            author_name: commit.author_name,
            author_email: commit.author_email,
            author_date: commit.author_date,
            subject: commit.subject,
            refs: commit.refs,
            lane: commit_lane,
            color_idx: commit_color,
            edges,
            is_merge,
        });
    }

    (items, max_lanes)
}

pub async fn read_commit_graph(req: &CommitLogQuery) -> Result<CommitLogResponse> {
    let repo_root = require_git_root(&req.root).await?;
    let limit = req.limit.unwrap_or(120).clamp(1, MAX_LOG_LIMIT);
    let skip = req.skip.unwrap_or(0).min(100_000);
    // Fetch one extra record to accurately report has_more.
    let fetch_n = limit + 1;

    let mut args = vec![
        "log".to_string(),
        "--topo-order".to_string(),
        "--decorate=short".to_string(),
        format!("-n{fetch_n}"),
        format!("--skip={skip}"),
        "--pretty=format:%H%x00%P%x00%an%x00%ae%x00%aI%x00%D%x00%s%x1e".to_string(),
    ];

    if let Some(ref author) = req.author {
        let a = author.trim();
        if !a.is_empty() && !a.starts_with('-') {
            args.push(format!("--author={a}"));
        }
    }
    if let Some(ref q) = req.query {
        let qt = q.trim();
        if !qt.is_empty() {
            args.push("--fixed-strings".to_string());
            args.push("--regexp-ignore-case".to_string());
            args.push(format!("--grep={qt}"));
        }
    }

    if req.all_refs {
        args.push("--all".to_string());
    } else if let Some(ref br) = req.branch {
        let b = br.trim();
        if !b.is_empty() {
            args.push(validate_git_ref(b)?);
        }
    }

    if let Some(ref p) = req.path {
        let pt = p.trim();
        if !pt.is_empty() {
            let rel = validate_rel_path(pt)?;
            args.push("--".to_string());
            args.push(literal_pathspec(&rel));
        }
    }

    let out = match run_git_ok(&repo_root, &args).await {
        Ok(o) => o,
        Err(GitStudioError::GitFailed(msg)) if msg.contains("does not have any commits yet") => {
            return Ok(CommitLogResponse {
                repo_root: repo_root.to_string_lossy().into_owned(),
                commits: Vec::new(),
                max_lanes: 1,
                has_more: false,
            });
        }
        Err(e) => return Err(e),
    };

    let text = out.stdout_lossy();
    let mut raw_commits = Vec::new();
    for rec in text.split('\x1e') {
        let rec = rec.trim_start_matches('\n');
        if rec.is_empty() {
            continue;
        }
        let cols: Vec<&str> = rec.split('\0').collect();
        if cols.len() < 7 {
            continue;
        }
        let oid = cols[0].trim().to_string();
        if oid.is_empty() {
            continue;
        }
        let parents: Vec<String> = cols[1]
            .split_whitespace()
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .collect();
        raw_commits.push(RawCommit {
            oid,
            parents,
            author_name: cols[2].to_string(),
            author_email: cols[3].to_string(),
            author_date: cols[4].to_string(),
            refs: parse_ref_badges(cols[5]),
            subject: cols[6].to_string(),
        });
    }

    let has_more = raw_commits.len() > limit;
    if has_more {
        raw_commits.truncate(limit);
    }

    let (commits, max_lanes) = compute_graph_lanes(raw_commits);
    Ok(CommitLogResponse {
        repo_root: repo_root.to_string_lossy().into_owned(),
        commits,
        max_lanes,
        has_more,
    })
}

pub async fn read_commit_detail(raw_root: &str, raw_oid: &str) -> Result<CommitDetailResponse> {
    let repo_root = require_git_root(raw_root).await?;
    let oid = validate_oid(raw_oid)?;

    let meta_args = vec![
        "show".to_string(),
        "--no-patch".to_string(),
        "--decorate=short".to_string(),
        "--pretty=format:%H%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%cI%x00%D%x00%s%x00%b".to_string(),
        oid.clone(),
        "--".to_string(),
    ];
    let ns_args = vec![
        "show".to_string(),
        "-m".to_string(),
        "--first-parent".to_string(),
        "--name-status".to_string(),
        "--find-renames".to_string(),
        "-z".to_string(),
        "--pretty=format:".to_string(),
        oid.clone(),
        "--".to_string(),
    ];
    let num_args = vec![
        "show".to_string(),
        "-m".to_string(),
        "--first-parent".to_string(),
        "--numstat".to_string(),
        "--find-renames".to_string(),
        "-z".to_string(),
        "--pretty=format:".to_string(),
        oid.clone(),
        "--".to_string(),
    ];

    // Execute metadata, name-status, and numstat concurrently for 2–3x lower latency on large commits.
    let (meta_res, ns_res, num_res) = tokio::join!(
        run_git_ok(&repo_root, &meta_args),
        run_git_ok(&repo_root, &ns_args),
        run_git_ok(&repo_root, &num_args),
    );
    let meta_out = meta_res?;
    let ns_out = ns_res?;
    let num_out = num_res?;

    let meta_text = meta_out.stdout_lossy();
    let cols: Vec<&str> = meta_text.splitn(10, '\0').collect();
    if cols.len() < 10 {
        return Err(GitStudioError::NotFound(format!("commit not found: {oid}")));
    }

    let full_oid = cols[0].trim().to_string();
    let short_oid = if full_oid.len() > 8 {
        full_oid[..8].to_string()
    } else {
        full_oid.clone()
    };
    let parents: Vec<String> = cols[1]
        .split_whitespace()
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .collect();

    let mut status_map: HashMap<String, (FileChangeKind, Option<String>)> = HashMap::new();
    let ns_tokens: Vec<&[u8]> = ns_out
        .stdout
        .split(|&b| b == 0)
        .filter(|s| !s.is_empty())
        .collect();
    let mut idx = 0;
    while idx < ns_tokens.len() {
        let code_str = String::from_utf8_lossy(ns_tokens[idx]);
        let code_ch = code_str.chars().next().unwrap_or('M');
        if (code_ch == 'R' || code_ch == 'C') && idx + 2 < ns_tokens.len() {
            let old_p = String::from_utf8_lossy(ns_tokens[idx + 1]).into_owned();
            let new_p = String::from_utf8_lossy(ns_tokens[idx + 2]).into_owned();
            status_map.insert(new_p, (FileChangeKind::from_xy_char(code_ch), Some(old_p)));
            idx += 3;
        } else if idx + 1 < ns_tokens.len() {
            let p = String::from_utf8_lossy(ns_tokens[idx + 1]).into_owned();
            status_map.insert(p, (FileChangeKind::from_xy_char(code_ch), None));
            idx += 2;
        } else {
            idx += 1;
        }
    }

    let num_tokens: Vec<&[u8]> = num_out.stdout.split(|&b| b == 0).collect();

    let mut files: Vec<CommitChangedFile> = Vec::new();
    let mut total_additions: u32 = 0;
    let mut total_deletions: u32 = 0;
    let mut j = 0;
    while j < num_tokens.len() {
        let tok = num_tokens[j];
        if tok.is_empty() {
            j += 1;
            continue;
        }
        let line = String::from_utf8_lossy(tok);
        let mut parts = line.splitn(3, '\t');
        let add_s = parts.next().unwrap_or("0");
        let del_s = parts.next().unwrap_or("0");
        let path_part = parts.next().unwrap_or("");
        let binary = add_s == "-" || del_s == "-";
        let additions = if binary { 0 } else { add_s.parse::<u32>().unwrap_or(0) };
        let deletions = if binary { 0 } else { del_s.parse::<u32>().unwrap_or(0) };

        let (path, num_old_path) = if path_part.is_empty() && j + 2 < num_tokens.len() {
            // Rename format in -z numstat: "<add>\t<del>\t\0<old>\0<new>\0"
            let old_p = String::from_utf8_lossy(num_tokens[j + 1]).into_owned();
            let new_p = String::from_utf8_lossy(num_tokens[j + 2]).into_owned();
            j += 3;
            (new_p, Some(old_p))
        } else {
            j += 1;
            (path_part.to_string(), None)
        };

        if path.is_empty() {
            continue;
        }

        let (kind, map_old) = status_map
            .remove(&path)
            .unwrap_or((FileChangeKind::Modified, None));
        let old_path = map_old.or(num_old_path);
        total_additions = total_additions.saturating_add(additions);
        total_deletions = total_deletions.saturating_add(deletions);
        files.push(CommitChangedFile {
            path,
            old_path,
            kind,
            additions,
            deletions,
            binary,
        });
    }

    // Add any remaining status-only files (e.g. mode-only changes).
    for (path, (kind, old_path)) in status_map {
        files.push(CommitChangedFile {
            path,
            old_path,
            kind,
            additions: 0,
            deletions: 0,
            binary: false,
        });
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));

    Ok(CommitDetailResponse {
        repo_root: repo_root.to_string_lossy().into_owned(),
        oid: full_oid,
        short_oid,
        parents,
        author_name: cols[2].to_string(),
        author_email: cols[3].to_string(),
        author_date: cols[4].to_string(),
        committer_name: cols[5].to_string(),
        committer_date: cols[6].to_string(),
        refs: parse_ref_badges(cols[7]),
        subject: cols[8].to_string(),
        body: cols[9].trim().to_string(),
        files,
        total_additions,
        total_deletions,
    })
}

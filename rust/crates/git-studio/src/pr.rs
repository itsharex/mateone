use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use parking_lot::RwLock;
use reqwest::Client;
use serde_json::{json, Value};
use tokio::process::Command;

use crate::runner::{
    require_git_root, run_git_ok, run_git_raw, validate_git_ref, DEFAULT_NETWORK_TIMEOUT,
};
use crate::types::{
    CheckoutPrRequest, CommentPrRequest, CreatePrRequest, FileChangeKind, GitOpResult,
    GitStudioError, MergePrRequest, PrApprovalState, PrChangedFile, PrCheckItem, PrCheckState,
    PrChecksSummary, PrCommentItem, PrContextResponse, PrDetailResponse, PrListResponse,
    PrProvider, PrRemoteInfo, PrReviewerVerdict, PrStateKind, PrSummaryItem,
    ResolvePrUrlResponse, Result,
};

const USER_AGENT: &str = "MateOne-GitStudio/0.3";
const HTTP_TIMEOUT: Duration = Duration::from_secs(12);
const TOKEN_TTL: Duration = Duration::from_secs(60);
const LIST_CACHE_TTL: Duration = Duration::from_secs(15);
const RESOLVE_CACHE_TTL: Duration = Duration::from_secs(30);
const MAX_PR_CACHE_ENTRIES: usize = 64;

fn insert_bounded_cache<V>(
    map: &mut HashMap<String, (Instant, V)>,
    key: String,
    val: V,
    ttl: Duration,
    max_entries: usize,
) {
    map.retain(|_, (at, _)| at.elapsed() < ttl);
    if map.len() >= max_entries && !map.contains_key(&key) {
        if let Some(oldest_key) = map
            .iter()
            .min_by_key(|(_, (at, _))| *at)
            .map(|(k, _)| k.clone())
        {
            map.remove(&oldest_key);
        }
    }
    map.insert(key, (Instant::now(), val));
}

static HTTP_CLIENT: OnceLock<Client> = OnceLock::new();
static TOKEN_CACHE: OnceLock<RwLock<HashMap<String, (Instant, Option<String>)>>> = OnceLock::new();
static LIST_CACHE: OnceLock<RwLock<HashMap<String, (Instant, PrListResponse)>>> = OnceLock::new();
static RESOLVE_CACHE: OnceLock<RwLock<HashMap<String, (Instant, ResolvePrUrlResponse)>>> =
    OnceLock::new();

fn http_client() -> Result<&'static Client> {
    if let Some(c) = HTTP_CLIENT.get() {
        return Ok(c);
    }
    let client = Client::builder()
        .user_agent(USER_AGENT)
        .timeout(HTTP_TIMEOUT)
        .build()
        .map_err(|e| GitStudioError::GitFailed(format!("http client init failed: {e}")))?;
    let _ = HTTP_CLIENT.set(client);
    HTTP_CLIENT
        .get()
        .ok_or_else(|| GitStudioError::GitFailed("http client unavailable".into()))
}

fn is_safe_segment(seg: &str) -> bool {
    !seg.is_empty()
        && seg != "."
        && seg != ".."
        && seg.len() <= 128
        && seg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

fn is_safe_host(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && !host.starts_with('.')
        && !host.ends_with('.')
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.' || c == ':')
}

fn provider_for_host(host: &str) -> PrProvider {
    let lower = host.to_ascii_lowercase();
    let hostname = lower.split(':').next().unwrap_or(&lower);
    if hostname == "github.com" || hostname.ends_with(".github.com") {
        PrProvider::Github
    } else if hostname == "gitee.com" || hostname.ends_with(".gitee.com") {
        PrProvider::Gitee
    } else {
        PrProvider::Gitlab
    }
}

/// Parses SSH (`git@host:owner/repo.git`, `ssh://git@host/owner/repo.git`) and HTTPS remote URLs.
pub fn parse_remote_url(raw: &str, name: &str) -> Option<PrRemoteInfo> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let (host, path_part) = if let Some(rest) = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
    {
        let without_creds = rest.split('@').next_back().unwrap_or(rest);
        let slash = without_creds.find('/')?;
        let host = &without_creds[..slash];
        let path = &without_creds[slash + 1..];
        (host, path)
    } else if let Some(rest) = trimmed.strip_prefix("ssh://") {
        let without_creds = rest.split('@').next_back().unwrap_or(rest);
        let slash = without_creds.find('/')?;
        let host = &without_creds[..slash];
        let path = &without_creds[slash + 1..];
        (host, path)
    } else if let Some(colon_idx) = trimmed.find(':') {
        let left = &trimmed[..colon_idx];
        let host = left.split('@').next_back().unwrap_or(left);
        // Reject Windows drive paths like `C:\repo`
        if host.len() <= 1 || host.contains('/') || host.contains('\\') {
            return None;
        }
        let path = &trimmed[colon_idx + 1..];
        (host, path)
    } else {
        return None;
    };

    let host_clean = host.trim().to_ascii_lowercase();
    if !is_safe_host(&host_clean) {
        return None;
    }

    let stripped = path_part
        .trim()
        .trim_start_matches('/')
        .trim_end_matches('/');
    let stripped = stripped.strip_suffix(".git").unwrap_or(stripped);
    let segments: Vec<&str> = stripped.split('/').filter(|s| !s.is_empty()).collect();
    if segments.len() < 2 || segments.iter().any(|s| !is_safe_segment(s)) {
        return None;
    }

    let repo = (*segments.last()?).to_string();
    let owner = segments[..segments.len() - 1].join("/");
    let provider = provider_for_host(&host_clean);
    if (provider == PrProvider::Github || provider == PrProvider::Gitee) && owner.contains('/') {
        return None;
    }
    let web_url = format!("https://{host_clean}/{owner}/{repo}");

    Some(PrRemoteInfo {
        name: name.to_string(),
        provider,
        host: host_clean,
        owner,
        repo,
        web_url,
    })
}

/// Parses GitHub `/owner/repo/pull/123`, GitLab `/owner/repo/-/merge_requests/123`,
/// and Gitee `/owner/repo/pulls/123` URLs.
pub fn parse_pr_url(raw: &str) -> Option<(PrProvider, String, String, String, u64)> {
    let trimmed = raw.trim();
    let rest = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))?;
    let clean = rest
        .split(['?', '#'])
        .next()
        .unwrap_or(rest)
        .trim_end_matches('/');
    let slash = clean.find('/')?;
    let raw_host = clean[..slash].to_ascii_lowercase();
    let host = raw_host
        .strip_prefix("www.")
        .unwrap_or(&raw_host)
        .to_string();
    if !is_safe_host(&host) {
        return None;
    }
    let path = &clean[slash + 1..];
    let segs: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    if segs.len() < 4 {
        return None;
    }

    // GitLab: /owner(/subgroup...)/repo/-/merge_requests/123
    if let Some(dash_pos) = segs.iter().position(|s| *s == "-") {
        if dash_pos >= 2
            && segs.len() > dash_pos + 2
            && segs[dash_pos + 1] == "merge_requests"
        {
            let number = segs[dash_pos + 2].parse::<u64>().ok()?;
            if number == 0 {
                return None;
            }
            let repo_segs = &segs[..dash_pos];
            if repo_segs.iter().any(|s| !is_safe_segment(s)) {
                return None;
            }
            let repo = (*repo_segs.last()?).to_string();
            let owner = repo_segs[..repo_segs.len() - 1].join("/");
            return Some((PrProvider::Gitlab, host, owner, repo, number));
        }
        return None;
    }

    // GitHub: /owner/repo/pull/123
    if segs.len() >= 4 && segs[2] == "pull" && is_safe_segment(segs[0]) && is_safe_segment(segs[1])
    {
        let number = segs[3].parse::<u64>().ok()?;
        if number == 0 {
            return None;
        }
        return Some((
            PrProvider::Github,
            host,
            segs[0].to_string(),
            segs[1].to_string(),
            number,
        ));
    }

    // Gitee: /owner/repo/pulls/123
    if segs.len() >= 4 && segs[2] == "pulls" && is_safe_segment(segs[0]) && is_safe_segment(segs[1])
    {
        let number = segs[3].parse::<u64>().ok()?;
        if number == 0 {
            return None;
        }
        return Some((
            PrProvider::Gitee,
            host,
            segs[0].to_string(),
            segs[1].to_string(),
            number,
        ));
    }

    None
}

fn cache_key_for_token(provider: PrProvider, host: &str) -> String {
    format!("{provider:?}:{host}").to_ascii_lowercase()
}

async fn run_token_cli(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let output = tokio::time::timeout(Duration::from_secs(3), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let token = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if token.is_empty() {
        None
    } else {
        Some(token)
    }
}

async fn resolve_token(provider: PrProvider, host: &str) -> Option<String> {
    let key = cache_key_for_token(provider, host);
    let cache = TOKEN_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Some((at, tok)) = cache.read().get(&key) {
        if at.elapsed() < TOKEN_TTL {
            return tok.clone();
        }
    }

    let resolved = match provider {
        PrProvider::Github => {
            std::env::var("GITHUB_TOKEN")
                .ok()
                .or_else(|| std::env::var("GH_TOKEN").ok())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or(run_token_cli("gh", &["auth", "token"]).await)
        }
        PrProvider::Gitlab => {
            std::env::var("GITLAB_TOKEN")
                .ok()
                .or_else(|| std::env::var("GL_TOKEN").ok())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or(run_token_cli("glab", &["config", "get", "token", "--host", host]).await)
        }
        PrProvider::Gitee => std::env::var("GITEE_TOKEN")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
    };

    insert_bounded_cache(
        &mut cache.write(),
        key,
        resolved.clone(),
        TOKEN_TTL,
        MAX_PR_CACHE_ENTRIES,
    );
    resolved
}

fn auth_hint_for(provider: PrProvider, host: &str) -> String {
    match provider {
        PrProvider::Github => {
            "Configure GITHUB_TOKEN / GH_TOKEN or sign in with `gh auth login`".to_string()
        }
        PrProvider::Gitlab => {
            format!("Configure GITLAB_TOKEN / GL_TOKEN or sign in with `glab auth login --hostname {host}`")
        }
        PrProvider::Gitee => "Configure GITEE_TOKEN environment variable".to_string(),
    }
}

async fn read_git_remotes(repo_root: &Path) -> Vec<PrRemoteInfo> {
    let out = run_git_ok(repo_root, &["remote".to_string(), "-v".to_string()]).await;
    let Ok(out) = out else {
        return Vec::new();
    };
    let mut seen: HashMap<String, PrRemoteInfo> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    for line in out.stdout_lossy().lines() {
        let mut parts = line.split_whitespace();
        let Some(name) = parts.next() else {
            continue;
        };
        let Some(url) = parts.next() else {
            continue;
        };
        let kind = parts.next().unwrap_or("");
        if kind != "(fetch)" && seen.contains_key(name) {
            continue;
        }
        if let Some(info) = parse_remote_url(url, name) {
            if !seen.contains_key(name) {
                order.push(name.to_string());
            }
            seen.insert(name.to_string(), info);
        }
    }

    let mut remotes: Vec<PrRemoteInfo> = order
        .into_iter()
        .filter_map(|k| seen.remove(&k))
        .collect();

    // Sort priority: explicit `github` remote > `origin` (if github/gitee/gitlab) > others.
    remotes.sort_by_key(|r| {
        if r.name == "github" {
            0
        } else if r.name == "origin" && r.provider == PrProvider::Github {
            1
        } else if r.provider == PrProvider::Github {
            2
        } else if r.name == "origin" {
            3
        } else if r.name == "gitee" {
            4
        } else {
            5
        }
    });
    remotes
}

fn select_primary_remote<'a>(
    remotes: &'a [PrRemoteInfo],
    requested_name: Option<&str>,
) -> Option<&'a PrRemoteInfo> {
    if let Some(name) = requested_name.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(found) = remotes.iter().find(|r| r.name == name) {
            return Some(found);
        }
    }
    remotes.first()
}

async fn current_branch_name(repo_root: &Path) -> Option<String> {
    let out = run_git_ok(
        repo_root,
        &["symbolic-ref".to_string(), "--short".to_string(), "HEAD".to_string()],
    )
    .await
    .ok()?;
    let name = out.stdout_lossy().trim().to_string();
    if name.is_empty() {
        None
    } else {
        Some(name)
    }
}

async fn default_base_branch(repo_root: &Path, remote_name: Option<&str>) -> Option<String> {
    if let Some(rn) = remote_name {
        if let Ok(out) = run_git_ok(
            repo_root,
            &[
                "symbolic-ref".to_string(),
                "--short".to_string(),
                format!("refs/remotes/{rn}/HEAD"),
            ],
        )
        .await
        {
            let trimmed = out.stdout_lossy().trim().to_string();
            let stripped = trimmed
                .strip_prefix(&format!("{rn}/"))
                .unwrap_or(&trimmed)
                .to_string();
            if !stripped.is_empty() {
                return Some(stripped);
            }
        }
    }

    for candidate in ["main", "master", "develop"] {
        if run_git_ok(
            repo_root,
            &[
                "show-ref".to_string(),
                "--verify".to_string(),
                "--quiet".to_string(),
                format!("refs/heads/{candidate}"),
            ],
        )
        .await
        .is_ok()
        {
            return Some(candidate.to_string());
        }
    }
    None
}

async fn ahead_behind_base(repo_root: &Path, base: &str) -> (u32, u32) {
    let range = format!("{base}...HEAD");
    let Ok(out) = run_git_ok(
        repo_root,
        &[
            "rev-list".to_string(),
            "--left-right".to_string(),
            "--count".to_string(),
            range,
        ],
    )
    .await
    else {
        return (0, 0);
    };
    let text = out.stdout_lossy();
    let mut parts = text.split_whitespace();
    let behind = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
    let ahead = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
    (ahead, behind)
}

fn build_compare_url(remote: &PrRemoteInfo, base: &str, head: &str) -> String {
    match remote.provider {
        PrProvider::Github => {
            format!("{}/compare/{base}...{head}?expand=1", remote.web_url)
        }
        PrProvider::Gitlab => {
            format!(
                "{}/-/merge_requests/new?merge_request[source_branch]={head}&merge_request[target_branch]={base}",
                remote.web_url
            )
        }
        PrProvider::Gitee => {
            format!("{}/compare/{base}...{head}", remote.web_url)
        }
    }
}

pub async fn detect_pr_context(raw_root: &str) -> Result<PrContextResponse> {
    let repo_root = require_git_root(raw_root).await?;
    let remotes = read_git_remotes(&repo_root).await;
    let primary = remotes.first().cloned();
    let current_branch = current_branch_name(&repo_root).await;
    let default_base = default_base_branch(&repo_root, primary.as_ref().map(|r| r.name.as_str())).await;

    let (ahead_of_base, behind_base) = match (&default_base, &current_branch) {
        (Some(base), Some(head)) if base != head => ahead_behind_base(&repo_root, base).await,
        _ => (0, 0),
    };

    let compare_url = match (&primary, &default_base, &current_branch) {
        (Some(r), Some(base), Some(head)) if base != head => Some(build_compare_url(r, base, head)),
        _ => None,
    };

    let (authenticated, auth_provider, auth_hint) = match &primary {
        Some(r) => {
            let tok = resolve_token(r.provider, &r.host).await;
            let auth = tok.is_some();
            let provider_label = Some(format!("{:?}", r.provider).to_ascii_lowercase());
            let hint = if auth {
                None
            } else {
                Some(auth_hint_for(r.provider, &r.host))
            };
            (auth, provider_label, hint)
        }
        None => (false, None, Some("No supported git remote found".to_string())),
    };

    Ok(PrContextResponse {
        repo_root: repo_root.to_string_lossy().to_string(),
        current_branch,
        default_base,
        ahead_of_base,
        behind_base,
        remotes,
        primary_remote: primary,
        compare_url,
        authenticated,
        auth_provider,
        auth_hint,
    })
}

fn github_api_base(host: &str) -> String {
    if host.eq_ignore_ascii_case("github.com") {
        "https://api.github.com".to_string()
    } else {
        format!("https://{host}/api/v3")
    }
}

fn encode_gitlab_project(owner: &str, repo: &str) -> String {
    let full = format!("{owner}/{repo}");
    let mut out = String::with_capacity(full.len() + 8);
    for ch in full.chars() {
        if ch == '/' {
            out.push_str("%2F");
        } else {
            out.push(ch);
        }
    }
    out
}

async fn api_get_json(
    provider: PrProvider,
    url: &str,
    token: Option<&str>,
) -> std::result::Result<(u16, Value), String> {
    let client = http_client().map_err(|e| e.to_string())?;
    let mut req = client.get(url);
    match provider {
        PrProvider::Github => {
            req = req.header("Accept", "application/vnd.github+json");
            if let Some(t) = token {
                req = req.bearer_auth(t);
            }
        }
        PrProvider::Gitlab => {
            if let Some(t) = token {
                req = req.header("PRIVATE-TOKEN", t);
            }
        }
        PrProvider::Gitee => {
            if let Some(t) = token {
                req = req.header("Authorization", format!("token {t}"));
            }
        }
    }
    let resp = req.send().await.map_err(|e| format!("request failed: {e}"))?;
    let status = resp.status().as_u16();
    let json_val = resp.json::<Value>().await.unwrap_or(Value::Null);
    Ok((status, json_val))
}

async fn api_send_json(
    provider: PrProvider,
    method: reqwest::Method,
    url: &str,
    token: &str,
    body: &Value,
) -> std::result::Result<(u16, Value), String> {
    let client = http_client().map_err(|e| e.to_string())?;
    let mut req = client.request(method, url).json(body);
    match provider {
        PrProvider::Github => {
            req = req
                .header("Accept", "application/vnd.github+json")
                .bearer_auth(token);
        }
        PrProvider::Gitlab => {
            req = req.header("PRIVATE-TOKEN", token);
        }
        PrProvider::Gitee => {
            req = req.header("Authorization", format!("token {token}"));
        }
    }
    let resp = req.send().await.map_err(|e| format!("request failed: {e}"))?;
    let status = resp.status().as_u16();
    let json_val = resp.json::<Value>().await.unwrap_or(Value::Null);
    Ok((status, json_val))
}

fn str_field(val: &Value, key: &str) -> String {
    val.get(key)
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn parse_github_pr_summary(v: &Value, current_branch: Option<&str>) -> Option<PrSummaryItem> {
    let number = v.get("number")?.as_u64()?;
    let draft = v.get("draft").and_then(Value::as_bool).unwrap_or(false);
    let raw_state = str_field(v, "state");
    let merged = v.get("merged").and_then(Value::as_bool).unwrap_or(false)
        || v.get("merged_at").is_some_and(|m| !m.is_null());
    let state = if merged {
        PrStateKind::Merged
    } else if raw_state.eq_ignore_ascii_case("closed") {
        PrStateKind::Closed
    } else if draft {
        PrStateKind::Draft
    } else {
        PrStateKind::Open
    };
    let head_branch = v
        .pointer("/head/ref")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let base_branch = v
        .pointer("/base/ref")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let author = v
        .pointer("/user/login")
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let mergeable = v.get("mergeable").and_then(Value::as_bool);
    let mergeable_state = v
        .get("mergeable_state")
        .and_then(Value::as_str)
        .unwrap_or("");
    let conflicts = mergeable == Some(false) || mergeable_state.eq_ignore_ascii_case("dirty");
    let comments = v.get("comments").and_then(Value::as_u64).unwrap_or(0) as u32
        + v.get("review_comments").and_then(Value::as_u64).unwrap_or(0) as u32;
    let is_current_branch = current_branch.is_some_and(|cb| !head_branch.is_empty() && cb == head_branch);

    Some(PrSummaryItem {
        number,
        title: str_field(v, "title"),
        state,
        author,
        head_branch,
        base_branch,
        url: str_field(v, "html_url"),
        created_at: str_field(v, "created_at"),
        updated_at: str_field(v, "updated_at"),
        draft,
        mergeable,
        conflicts,
        additions: v.get("additions").and_then(Value::as_u64).map(|n| n as u32),
        deletions: v.get("deletions").and_then(Value::as_u64).map(|n| n as u32),
        changed_files: v.get("changed_files").and_then(Value::as_u64).map(|n| n as u32),
        comments_count: comments,
        checks: None,
        is_current_branch,
    })
}

fn parse_gitlab_mr_summary(v: &Value, current_branch: Option<&str>) -> Option<PrSummaryItem> {
    let number = v.get("iid")?.as_u64()?;
    let draft = v.get("draft").and_then(Value::as_bool).unwrap_or(false)
        || v.get("work_in_progress").and_then(Value::as_bool).unwrap_or(false);
    let raw_state = str_field(v, "state");
    let state = if raw_state.eq_ignore_ascii_case("merged") {
        PrStateKind::Merged
    } else if raw_state.eq_ignore_ascii_case("closed") {
        PrStateKind::Closed
    } else if draft {
        PrStateKind::Draft
    } else {
        PrStateKind::Open
    };
    let head_branch = str_field(v, "source_branch");
    let base_branch = str_field(v, "target_branch");
    let author = v
        .pointer("/author/username")
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let conflicts = v.get("has_conflicts").and_then(Value::as_bool).unwrap_or(false);
    let mergeable = Some(!conflicts);
    let comments_count = v.get("user_notes_count").and_then(Value::as_u64).unwrap_or(0) as u32;
    let is_current_branch = current_branch.is_some_and(|cb| !head_branch.is_empty() && cb == head_branch);

    Some(PrSummaryItem {
        number,
        title: str_field(v, "title"),
        state,
        author,
        head_branch,
        base_branch,
        url: str_field(v, "web_url"),
        created_at: str_field(v, "created_at"),
        updated_at: str_field(v, "updated_at"),
        draft,
        mergeable,
        conflicts,
        additions: None,
        deletions: None,
        changed_files: None,
        comments_count,
        checks: None,
        is_current_branch,
    })
}

fn parse_gitee_pr_summary(v: &Value, current_branch: Option<&str>) -> Option<PrSummaryItem> {
    let number = v.get("number")?.as_u64()?;
    let raw_state = str_field(v, "state");
    let merged = v.get("merged").and_then(Value::as_bool).unwrap_or(false)
        || raw_state.eq_ignore_ascii_case("merged");
    let draft = v.get("draft").and_then(Value::as_bool).unwrap_or(false);
    let state = if merged {
        PrStateKind::Merged
    } else if raw_state.eq_ignore_ascii_case("closed") {
        PrStateKind::Closed
    } else if draft {
        PrStateKind::Draft
    } else {
        PrStateKind::Open
    };
    let head_branch = v
        .pointer("/head/ref")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let base_branch = v
        .pointer("/base/ref")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let author = v
        .pointer("/user/login")
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let mergeable = v.get("mergeable").and_then(Value::as_bool);
    let conflicts = mergeable == Some(false);
    let comments_count = v.get("comments").and_then(Value::as_u64).unwrap_or(0) as u32;
    let is_current_branch = current_branch.is_some_and(|cb| !head_branch.is_empty() && cb == head_branch);

    Some(PrSummaryItem {
        number,
        title: str_field(v, "title"),
        state,
        author,
        head_branch,
        base_branch,
        url: str_field(v, "html_url"),
        created_at: str_field(v, "created_at"),
        updated_at: str_field(v, "updated_at"),
        draft,
        mergeable,
        conflicts,
        additions: None,
        deletions: None,
        changed_files: None,
        comments_count,
        checks: None,
        is_current_branch,
    })
}

fn summarize_checks(checks: &[PrCheckItem]) -> PrChecksSummary {
    let mut sum = PrChecksSummary::default();
    sum.total = checks.len() as u32;
    for c in checks {
        match c.state {
            PrCheckState::Passed => sum.passed += 1,
            PrCheckState::Failed | PrCheckState::TimedOut | PrCheckState::Cancelled => sum.failed += 1,
            PrCheckState::Running | PrCheckState::Queued => sum.pending += 1,
            PrCheckState::Skipped => sum.skipped += 1,
        }
    }
    sum
}

pub async fn list_pull_requests(
    raw_root: &str,
    state: Option<&str>,
    remote_name: Option<&str>,
    refresh: bool,
) -> Result<PrListResponse> {
    let repo_root = require_git_root(raw_root).await?;
    let remotes = read_git_remotes(&repo_root).await;
    let current_branch = current_branch_name(&repo_root).await;
    let Some(remote) = select_primary_remote(&remotes, remote_name).cloned() else {
        return Ok(PrListResponse {
            repo_root: repo_root.to_string_lossy().to_string(),
            remote: None,
            authenticated: false,
            auth_hint: Some("No supported git remote found".to_string()),
            current_branch,
            current_branch_pr: None,
            prs: Vec::new(),
        });
    };

    let state_norm = match state.unwrap_or("open").trim().to_ascii_lowercase().as_str() {
        "closed" => "closed",
        "all" => "all",
        _ => "open",
    };

    let cache_key = format!(
        "{}:{}:{}:{state_norm}",
        repo_root.to_string_lossy(),
        remote.name,
        remote.web_url
    );
    let cache = LIST_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if !refresh {
        if let Some((at, cached)) = cache.read().get(&cache_key) {
            if at.elapsed() < LIST_CACHE_TTL {
                return Ok(cached.clone());
            }
        }
    }

    let token = resolve_token(remote.provider, &remote.host).await;
    let url = match remote.provider {
        PrProvider::Github => format!(
            "{}/repos/{}/{}/pulls?state={state_norm}&sort=updated&direction=desc&per_page=30",
            github_api_base(&remote.host),
            remote.owner,
            remote.repo
        ),
        PrProvider::Gitlab => {
            let gl_state = match state_norm {
                "open" => "opened",
                other => other,
            };
            format!(
                "https://{}/api/v4/projects/{}/merge_requests?state={gl_state}&order_by=updated_at&sort=desc&per_page=30",
                remote.host,
                encode_gitlab_project(&remote.owner, &remote.repo)
            )
        }
        PrProvider::Gitee => format!(
            "https://gitee.com/api/v5/repos/{}/{}/pulls?state={state_norm}&sort=updated&direction=desc&per_page=30",
            remote.owner, remote.repo
        ),
    };

    let res = api_get_json(remote.provider, &url, token.as_deref()).await;
    let (authenticated, auth_hint, prs) = match res {
        Ok((200..=299, Value::Array(arr))) => {
            let parsed: Vec<PrSummaryItem> = arr
                .iter()
                .filter_map(|v| match remote.provider {
                    PrProvider::Github => parse_github_pr_summary(v, current_branch.as_deref()),
                    PrProvider::Gitlab => parse_gitlab_mr_summary(v, current_branch.as_deref()),
                    PrProvider::Gitee => parse_gitee_pr_summary(v, current_branch.as_deref()),
                })
                .collect();
            (
                token.is_some(),
                if token.is_some() {
                    None
                } else {
                    Some(auth_hint_for(remote.provider, &remote.host))
                },
                parsed,
            )
        }
        Ok((401 | 403 | 404, _)) => (
            false,
            Some(auth_hint_for(remote.provider, &remote.host)),
            Vec::new(),
        ),
        Ok((code, payload)) => {
            let msg = payload
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("API error");
            (
                token.is_some(),
                Some(format!("HTTP {code}: {msg}")),
                Vec::new(),
            )
        }
        Err(err) => (
            token.is_some(),
            Some(err),
            Vec::new(),
        ),
    };

    let current_branch_pr = prs.iter().find(|p| p.is_current_branch).cloned();
    let resp = PrListResponse {
        repo_root: repo_root.to_string_lossy().to_string(),
        remote: Some(remote),
        authenticated,
        auth_hint,
        current_branch,
        current_branch_pr,
        prs,
    };
    insert_bounded_cache(
        &mut cache.write(),
        cache_key,
        resp.clone(),
        LIST_CACHE_TTL,
        MAX_PR_CACHE_ENTRIES,
    );
    Ok(resp)
}

fn parse_github_check_state(status: &str, conclusion: Option<&str>) -> PrCheckState {
    match status.to_ascii_lowercase().as_str() {
        "queued" | "waiting" | "pending" => PrCheckState::Queued,
        "in_progress" => PrCheckState::Running,
        _ => match conclusion.unwrap_or("").to_ascii_lowercase().as_str() {
            "success" => PrCheckState::Passed,
            "neutral" | "skipped" => PrCheckState::Skipped,
            "cancelled" => PrCheckState::Cancelled,
            "timed_out" => PrCheckState::TimedOut,
            "failure" | "action_required" | "startup_failure" => PrCheckState::Failed,
            _ => PrCheckState::Queued,
        },
    }
}

fn map_gh_file_kind(status: &str) -> FileChangeKind {
    match status.to_ascii_lowercase().as_str() {
        "added" => FileChangeKind::Added,
        "removed" | "deleted" => FileChangeKind::Deleted,
        "renamed" => FileChangeKind::Renamed,
        "copied" => FileChangeKind::Copied,
        _ => FileChangeKind::Modified,
    }
}

async fn read_github_pr_detail(
    host: &str,
    owner: &str,
    repo: &str,
    number: u64,
    token: Option<&str>,
    current_branch: Option<&str>,
) -> Result<PrDetailResponse> {
    let base = github_api_base(host);
    let pr_url = format!("{base}/repos/{owner}/{repo}/pulls/{number}");
    let reviews_url = format!("{base}/repos/{owner}/{repo}/pulls/{number}/reviews?per_page=50");
    let issue_comments_url = format!("{base}/repos/{owner}/{repo}/issues/{number}/comments?per_page=50");
    let review_comments_url = format!("{base}/repos/{owner}/{repo}/pulls/{number}/comments?per_page=50");
    let files_url = format!("{base}/repos/{owner}/{repo}/pulls/{number}/files?per_page=100");

    let (pr_res, rev_res, ic_res, rc_res, files_res) = tokio::join!(
        api_get_json(PrProvider::Github, &pr_url, token),
        api_get_json(PrProvider::Github, &reviews_url, token),
        api_get_json(PrProvider::Github, &issue_comments_url, token),
        api_get_json(PrProvider::Github, &review_comments_url, token),
        api_get_json(PrProvider::Github, &files_url, token),
    );

    let (status, pr_json) = pr_res.map_err(GitStudioError::GitFailed)?;
    if !(200..=299).contains(&status) {
        let msg = pr_json
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("PR fetch failed");
        return Err(GitStudioError::GitFailed(format!("HTTP {status}: {msg}")));
    }
    let mut pr = parse_github_pr_summary(&pr_json, current_branch)
        .ok_or_else(|| GitStudioError::GitFailed("invalid PR response".into()))?;
    let body = str_field(&pr_json, "body");
    let head_sha = pr_json
        .pointer("/head/sha")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    // Checks for head commit
    let mut checks = Vec::new();
    if !head_sha.is_empty() {
        let checks_url = format!("{base}/repos/{owner}/{repo}/commits/{head_sha}/check-runs?per_page=50");
        if let Ok((200..=299, val)) = api_get_json(PrProvider::Github, &checks_url, token).await {
            if let Some(arr) = val.get("check_runs").and_then(Value::as_array) {
                for c in arr {
                    checks.push(PrCheckItem {
                        id: c.get("id").map(|x| x.to_string()).unwrap_or_default(),
                        name: str_field(c, "name"),
                        state: parse_github_check_state(
                            c.get("status").and_then(Value::as_str).unwrap_or(""),
                            c.get("conclusion").and_then(Value::as_str),
                        ),
                        url: c.get("html_url").and_then(Value::as_str).map(ToString::to_string),
                        started_at: c.get("started_at").and_then(Value::as_str).map(ToString::to_string),
                        completed_at: c.get("completed_at").and_then(Value::as_str).map(ToString::to_string),
                    });
                }
            }
        }
    }
    let checks_summary = summarize_checks(&checks);
    if checks_summary.total > 0 {
        pr.checks = Some(checks_summary.clone());
    }

    // Latest review verdict per reviewer
    let mut latest_by_user: HashMap<String, PrReviewerVerdict> = HashMap::new();
    if let Ok((200..=299, Value::Array(arr))) = rev_res {
        for r in arr {
            let state = str_field(&r, "state").to_ascii_uppercase();
            let verdict = match state.as_str() {
                "APPROVED" => "approved",
                "CHANGES_REQUESTED" => "changesRequested",
                "COMMENTED" => "commented",
                _ => continue,
            };
            let login = r
                .pointer("/user/login")
                .and_then(Value::as_str)
                .unwrap_or("unknown")
                .to_string();
            latest_by_user.insert(
                login.clone(),
                PrReviewerVerdict {
                    login,
                    verdict: verdict.to_string(),
                    submitted_at: r
                        .get("submitted_at")
                        .and_then(Value::as_str)
                        .map(ToString::to_string),
                },
            );
        }
    }
    let reviewers: Vec<PrReviewerVerdict> = latest_by_user.into_values().collect();
    let approval_state = if reviewers.iter().any(|r| r.verdict == "changesRequested") {
        Some(PrApprovalState::ChangesRequested)
    } else if reviewers.iter().any(|r| r.verdict == "approved") {
        Some(PrApprovalState::Approved)
    } else if pr.state == PrStateKind::Open {
        Some(PrApprovalState::ReviewRequired)
    } else {
        None
    };

    // Comments
    let mut comments = Vec::new();
    if let Ok((200..=299, Value::Array(arr))) = ic_res {
        for c in arr {
            comments.push(PrCommentItem {
                id: format!("i-{}", c.get("id").map(|x| x.to_string()).unwrap_or_default()),
                author: c
                    .pointer("/user/login")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown")
                    .to_string(),
                body: str_field(&c, "body"),
                path: None,
                line: None,
                created_at: str_field(&c, "created_at"),
                is_review_comment: false,
                resolved: false,
            });
        }
    }
    if let Ok((200..=299, Value::Array(arr))) = rc_res {
        for c in arr {
            comments.push(PrCommentItem {
                id: format!("r-{}", c.get("id").map(|x| x.to_string()).unwrap_or_default()),
                author: c
                    .pointer("/user/login")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown")
                    .to_string(),
                body: str_field(&c, "body"),
                path: c.get("path").and_then(Value::as_str).map(ToString::to_string),
                line: c
                    .get("line")
                    .or_else(|| c.get("original_line"))
                    .and_then(Value::as_u64)
                    .map(|n| n as u32),
                created_at: str_field(&c, "created_at"),
                is_review_comment: true,
                resolved: false,
            });
        }
    }
    comments.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    let unresolved_comments = comments.iter().filter(|c| c.is_review_comment && !c.resolved).count() as u32;

    // Changed files
    let mut files = Vec::new();
    if let Ok((200..=299, Value::Array(arr))) = files_res {
        for f in arr {
            files.push(PrChangedFile {
                path: str_field(&f, "filename"),
                old_path: f
                    .get("previous_filename")
                    .and_then(Value::as_str)
                    .map(ToString::to_string),
                kind: map_gh_file_kind(f.get("status").and_then(Value::as_str).unwrap_or("modified")),
                additions: f.get("additions").and_then(Value::as_u64).unwrap_or(0) as u32,
                deletions: f.get("deletions").and_then(Value::as_u64).unwrap_or(0) as u32,
                binary: f.get("patch").is_none(),
            });
        }
    }

    Ok(PrDetailResponse {
        pr,
        body,
        checks,
        checks_summary,
        approval_state,
        reviewers,
        comments,
        unresolved_comments,
        files,
    })
}

async fn read_gitlab_mr_detail(
    host: &str,
    owner: &str,
    repo: &str,
    number: u64,
    token: Option<&str>,
    current_branch: Option<&str>,
) -> Result<PrDetailResponse> {
    let proj = encode_gitlab_project(owner, repo);
    let mr_url = format!("https://{host}/api/v4/projects/{proj}/merge_requests/{number}");
    let notes_url = format!("https://{host}/api/v4/projects/{proj}/merge_requests/{number}/notes?per_page=50&sort=asc");
    let changes_url = format!("https://{host}/api/v4/projects/{proj}/merge_requests/{number}/changes");

    let (mr_res, notes_res, changes_res) = tokio::join!(
        api_get_json(PrProvider::Gitlab, &mr_url, token),
        api_get_json(PrProvider::Gitlab, &notes_url, token),
        api_get_json(PrProvider::Gitlab, &changes_url, token),
    );
    let (status, mr_json) = mr_res.map_err(GitStudioError::GitFailed)?;
    if !(200..=299).contains(&status) {
        return Err(GitStudioError::GitFailed(format!("HTTP {status}: MR fetch failed")));
    }
    let mut pr = parse_gitlab_mr_summary(&mr_json, current_branch)
        .ok_or_else(|| GitStudioError::GitFailed("invalid MR response".into()))?;
    let body = str_field(&mr_json, "description");

    let mut checks = Vec::new();
    if let Some(pipe) = mr_json.get("head_pipeline").filter(|p| !p.is_null()) {
        let p_status = str_field(pipe, "status").to_ascii_lowercase();
        let state = match p_status.as_str() {
            "success" => PrCheckState::Passed,
            "failed" => PrCheckState::Failed,
            "running" => PrCheckState::Running,
            "pending" | "created" => PrCheckState::Queued,
            "canceled" => PrCheckState::Cancelled,
            "skipped" => PrCheckState::Skipped,
            _ => PrCheckState::Queued,
        };
        checks.push(PrCheckItem {
            id: pipe.get("id").map(|x| x.to_string()).unwrap_or_default(),
            name: "pipeline".to_string(),
            state,
            url: pipe.get("web_url").and_then(Value::as_str).map(ToString::to_string),
            started_at: pipe.get("created_at").and_then(Value::as_str).map(ToString::to_string),
            completed_at: pipe.get("updated_at").and_then(Value::as_str).map(ToString::to_string),
        });
    }
    let checks_summary = summarize_checks(&checks);
    if checks_summary.total > 0 {
        pr.checks = Some(checks_summary.clone());
    }

    let mut comments = Vec::new();
    if let Ok((200..=299, Value::Array(arr))) = notes_res {
        for n in arr {
            if n.get("system").and_then(Value::as_bool).unwrap_or(false) {
                continue;
            }
            let resolved = n.get("resolved").and_then(Value::as_bool).unwrap_or(false);
            comments.push(PrCommentItem {
                id: n.get("id").map(|x| x.to_string()).unwrap_or_default(),
                author: n
                    .pointer("/author/username")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown")
                    .to_string(),
                body: str_field(&n, "body"),
                path: n
                    .pointer("/position/new_path")
                    .and_then(Value::as_str)
                    .map(ToString::to_string),
                line: n
                    .pointer("/position/new_line")
                    .and_then(Value::as_u64)
                    .map(|x| x as u32),
                created_at: str_field(&n, "created_at"),
                is_review_comment: n.get("resolvable").and_then(Value::as_bool).unwrap_or(false),
                resolved,
            });
        }
    }
    let unresolved_comments = comments
        .iter()
        .filter(|c| c.is_review_comment && !c.resolved)
        .count() as u32;

    let mut files = Vec::new();
    if let Ok((200..=299, val)) = changes_res {
        if let Some(arr) = val.get("changes").and_then(Value::as_array) {
            for f in arr {
                let is_new = f.get("new_file").and_then(Value::as_bool).unwrap_or(false);
                let is_del = f.get("deleted_file").and_then(Value::as_bool).unwrap_or(false);
                let is_ren = f.get("renamed_file").and_then(Value::as_bool).unwrap_or(false);
                let kind = if is_new {
                    FileChangeKind::Added
                } else if is_del {
                    FileChangeKind::Deleted
                } else if is_ren {
                    FileChangeKind::Renamed
                } else {
                    FileChangeKind::Modified
                };
                files.push(PrChangedFile {
                    path: str_field(f, "new_path"),
                    old_path: if is_ren {
                        f.get("old_path").and_then(Value::as_str).map(ToString::to_string)
                    } else {
                        None
                    },
                    kind,
                    additions: 0,
                    deletions: 0,
                    binary: false,
                });
            }
        }
    }

    Ok(PrDetailResponse {
        pr,
        body,
        checks,
        checks_summary,
        approval_state: None,
        reviewers: Vec::new(),
        comments,
        unresolved_comments,
        files,
    })
}

pub async fn read_pr_detail(
    raw_root: &str,
    number: u64,
    remote_name: Option<&str>,
    url_override: Option<&str>,
) -> Result<PrDetailResponse> {
    if let Some(raw_url) = url_override.map(str::trim).filter(|s| !s.is_empty()) {
        let (provider, host, owner, repo, num) = parse_pr_url(raw_url)
            .ok_or_else(|| GitStudioError::InvalidInput("invalid PR URL".into()))?;
        let token = resolve_token(provider, &host).await;
        return match provider {
            PrProvider::Github => {
                read_github_pr_detail(&host, &owner, &repo, num, token.as_deref(), None).await
            }
            PrProvider::Gitlab => {
                read_gitlab_mr_detail(&host, &owner, &repo, num, token.as_deref(), None).await
            }
            PrProvider::Gitee => {
                let api = format!("https://gitee.com/api/v5/repos/{owner}/{repo}/pulls/{num}");
                let (st, val) = api_get_json(PrProvider::Gitee, &api, token.as_deref())
                    .await
                    .map_err(GitStudioError::GitFailed)?;
                if !(200..=299).contains(&st) {
                    return Err(GitStudioError::GitFailed(format!("HTTP {st}: PR fetch failed")));
                }
                let pr = parse_gitee_pr_summary(&val, None)
                    .ok_or_else(|| GitStudioError::GitFailed("invalid PR response".into()))?;
                Ok(PrDetailResponse {
                    pr,
                    body: str_field(&val, "body"),
                    checks: Vec::new(),
                    checks_summary: PrChecksSummary::default(),
                    approval_state: None,
                    reviewers: Vec::new(),
                    comments: Vec::new(),
                    unresolved_comments: 0,
                    files: Vec::new(),
                })
            }
        };
    }

    let repo_root = require_git_root(raw_root).await?;
    let remotes = read_git_remotes(&repo_root).await;
    let current_branch = current_branch_name(&repo_root).await;
    let remote = select_primary_remote(&remotes, remote_name)
        .ok_or_else(|| GitStudioError::InvalidInput("no supported git remote found".into()))?;
    let token = resolve_token(remote.provider, &remote.host).await;

    match remote.provider {
        PrProvider::Github => {
            read_github_pr_detail(
                &remote.host,
                &remote.owner,
                &remote.repo,
                number,
                token.as_deref(),
                current_branch.as_deref(),
            )
            .await
        }
        PrProvider::Gitlab => {
            read_gitlab_mr_detail(
                &remote.host,
                &remote.owner,
                &remote.repo,
                number,
                token.as_deref(),
                current_branch.as_deref(),
            )
            .await
        }
        PrProvider::Gitee => {
            let api = format!(
                "https://gitee.com/api/v5/repos/{}/{}/pulls/{number}",
                remote.owner, remote.repo
            );
            let (st, val) = api_get_json(PrProvider::Gitee, &api, token.as_deref())
                .await
                .map_err(GitStudioError::GitFailed)?;
            if !(200..=299).contains(&st) {
                return Err(GitStudioError::GitFailed(format!("HTTP {st}: PR fetch failed")));
            }
            let pr = parse_gitee_pr_summary(&val, current_branch.as_deref())
                .ok_or_else(|| GitStudioError::GitFailed("invalid PR response".into()))?;
            Ok(PrDetailResponse {
                pr,
                body: str_field(&val, "body"),
                checks: Vec::new(),
                checks_summary: PrChecksSummary::default(),
                approval_state: None,
                reviewers: Vec::new(),
                comments: Vec::new(),
                unresolved_comments: 0,
                files: Vec::new(),
            })
        }
    }
}

pub async fn resolve_pr_by_url(raw_url: &str) -> Result<ResolvePrUrlResponse> {
    let (provider, host, owner, repo, number) = parse_pr_url(raw_url)
        .ok_or_else(|| GitStudioError::InvalidInput("invalid PR URL".into()))?;
    let normalized = raw_url.trim().to_string();
    let cache = RESOLVE_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Some((at, cached)) = cache.read().get(&normalized) {
        if at.elapsed() < RESOLVE_CACHE_TTL {
            return Ok(cached.clone());
        }
    }

    let token = resolve_token(provider, &host).await;
    let api_url = match provider {
        PrProvider::Github => format!(
            "{}/repos/{owner}/{repo}/pulls/{number}",
            github_api_base(&host)
        ),
        PrProvider::Gitlab => format!(
            "https://{host}/api/v4/projects/{}/merge_requests/{number}",
            encode_gitlab_project(&owner, &repo)
        ),
        PrProvider::Gitee => format!("https://gitee.com/api/v5/repos/{owner}/{repo}/pulls/{number}"),
    };

    let resp = match api_get_json(provider, &api_url, token.as_deref()).await {
        Ok((200..=299, val)) => {
            let summary = match provider {
                PrProvider::Github => parse_github_pr_summary(&val, None),
                PrProvider::Gitlab => parse_gitlab_mr_summary(&val, None),
                PrProvider::Gitee => parse_gitee_pr_summary(&val, None),
            };
            ResolvePrUrlResponse {
                ok: summary.is_some(),
                provider,
                host,
                owner,
                repo,
                number,
                url: normalized.clone(),
                error: if summary.is_some() {
                    None
                } else {
                    Some("unable to parse PR payload".to_string())
                },
                summary,
            }
        }
        Ok((code, val)) => ResolvePrUrlResponse {
            ok: false,
            provider,
            host,
            owner,
            repo,
            number,
            url: normalized.clone(),
            summary: None,
            error: Some(
                val.get("message")
                    .and_then(Value::as_str)
                    .map(|m| format!("HTTP {code}: {m}"))
                    .unwrap_or_else(|| format!("HTTP {code}")),
            ),
        },
        Err(err) => ResolvePrUrlResponse {
            ok: false,
            provider,
            host,
            owner,
            repo,
            number,
            url: normalized.clone(),
            summary: None,
            error: Some(err),
        },
    };
    insert_bounded_cache(
        &mut cache.write(),
        normalized,
        resp.clone(),
        RESOLVE_CACHE_TTL,
        MAX_PR_CACHE_ENTRIES,
    );
    Ok(resp)
}

pub async fn create_pull_request(req: &CreatePrRequest) -> Result<PrSummaryItem> {
    let repo_root = require_git_root(&req.root).await?;
    let title = req.title.trim();
    if title.is_empty() {
        return Err(GitStudioError::InvalidInput("PR title cannot be empty".into()));
    }
    let remotes = read_git_remotes(&repo_root).await;
    let remote = select_primary_remote(&remotes, req.remote.as_deref())
        .ok_or_else(|| GitStudioError::InvalidInput("no supported git remote found".into()))?
        .clone();

    let token = resolve_token(remote.provider, &remote.host)
        .await
        .ok_or_else(|| GitStudioError::Forbidden(auth_hint_for(remote.provider, &remote.host)))?;

    let head = match req.head.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(h) => validate_git_ref(h)?,
        None => current_branch_name(&repo_root)
            .await
            .ok_or_else(|| GitStudioError::InvalidInput("detached HEAD; specify head branch".into()))?,
    };
    let base = match req.base.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(b) => validate_git_ref(b)?,
        None => default_base_branch(&repo_root, Some(&remote.name))
            .await
            .unwrap_or_else(|| "main".to_string()),
    };

    if req.push_first {
        let out = run_git_raw(
            &repo_root,
            &["push".to_string(), "-u".to_string(), remote.name.clone(), head.clone()],
            None,
            DEFAULT_NETWORK_TIMEOUT,
            256 * 1024,
        )
        .await?;
        if out.exit_code != 0 {
            return Err(GitStudioError::GitFailed(if out.stderr.is_empty() {
                out.stdout_lossy()
            } else {
                out.stderr
            }));
        }
    }

    let (api_url, payload) = match remote.provider {
        PrProvider::Github => (
            format!("{}/repos/{}/{}/pulls", github_api_base(&remote.host), remote.owner, remote.repo),
            json!({
                "title": title,
                "body": req.body,
                "head": head,
                "base": base,
                "draft": req.draft,
            }),
        ),
        PrProvider::Gitlab => (
            format!(
                "https://{}/api/v4/projects/{}/merge_requests",
                remote.host,
                encode_gitlab_project(&remote.owner, &remote.repo)
            ),
            json!({
                "title": if req.draft { format!("Draft: {title}") } else { title.to_string() },
                "description": req.body,
                "source_branch": head,
                "target_branch": base,
            }),
        ),
        PrProvider::Gitee => (
            format!("https://gitee.com/api/v5/repos/{}/{}/pulls", remote.owner, remote.repo),
            json!({
                "title": title,
                "body": req.body,
                "head": head,
                "base": base,
            }),
        ),
    };

    let (st, val) = api_send_json(remote.provider, reqwest::Method::POST, &api_url, &token, &payload)
        .await
        .map_err(GitStudioError::GitFailed)?;
    if !(200..=299).contains(&st) {
        let msg = val
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("PR creation failed");
        return Err(GitStudioError::GitFailed(format!("HTTP {st}: {msg}")));
    }

    // Invalidate list cache
    if let Some(cache) = LIST_CACHE.get() {
        cache.write().clear();
    }

    match remote.provider {
        PrProvider::Github => parse_github_pr_summary(&val, Some(&head)),
        PrProvider::Gitlab => parse_gitlab_mr_summary(&val, Some(&head)),
        PrProvider::Gitee => parse_gitee_pr_summary(&val, Some(&head)),
    }
    .ok_or_else(|| GitStudioError::GitFailed("invalid created PR response".into()))
}

pub async fn merge_pull_request(req: &MergePrRequest) -> Result<GitOpResult> {
    let repo_root = require_git_root(&req.root).await?;
    let remotes = read_git_remotes(&repo_root).await;
    let remote = select_primary_remote(&remotes, req.remote.as_deref())
        .ok_or_else(|| GitStudioError::InvalidInput("no supported git remote found".into()))?;
    let token = resolve_token(remote.provider, &remote.host)
        .await
        .ok_or_else(|| GitStudioError::Forbidden(auth_hint_for(remote.provider, &remote.host)))?;

    let method = match req.method.as_deref().unwrap_or("merge").trim().to_ascii_lowercase().as_str() {
        "squash" => "squash",
        "rebase" => "rebase",
        _ => "merge",
    };

    let (api_url, body) = match remote.provider {
        PrProvider::Github => (
            format!(
                "{}/repos/{}/{}/pulls/{}/merge",
                github_api_base(&remote.host),
                remote.owner,
                remote.repo,
                req.number
            ),
            json!({ "merge_method": method }),
        ),
        PrProvider::Gitlab => (
            format!(
                "https://{}/api/v4/projects/{}/merge_requests/{}/merge",
                remote.host,
                encode_gitlab_project(&remote.owner, &remote.repo),
                req.number
            ),
            json!({ "squash": method == "squash" }),
        ),
        PrProvider::Gitee => (
            format!(
                "https://gitee.com/api/v5/repos/{}/{}/pulls/{}/merge",
                remote.owner, remote.repo, req.number
            ),
            json!({ "merge_method": method }),
        ),
    };

    let (st, val) = api_send_json(remote.provider, reqwest::Method::PUT, &api_url, &token, &body)
        .await
        .map_err(GitStudioError::GitFailed)?;
    if !(200..=299).contains(&st) {
        let msg = val
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("PR merge failed");
        return Err(GitStudioError::GitFailed(format!("HTTP {st}: {msg}")));
    }

    if let Some(cache) = LIST_CACHE.get() {
        cache.write().clear();
    }

    Ok(GitOpResult {
        ok: true,
        message: format!("merged #{} ({method})", req.number),
        oid: val.get("sha").and_then(Value::as_str).map(ToString::to_string),
        output: val
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
    })
}

pub async fn comment_pull_request(req: &CommentPrRequest) -> Result<GitOpResult> {
    let body_text = req.body.trim();
    if body_text.is_empty() {
        return Err(GitStudioError::InvalidInput("comment body cannot be empty".into()));
    }
    let repo_root = require_git_root(&req.root).await?;
    let remotes = read_git_remotes(&repo_root).await;
    let remote = select_primary_remote(&remotes, req.remote.as_deref())
        .ok_or_else(|| GitStudioError::InvalidInput("no supported git remote found".into()))?;
    let token = resolve_token(remote.provider, &remote.host)
        .await
        .ok_or_else(|| GitStudioError::Forbidden(auth_hint_for(remote.provider, &remote.host)))?;

    let (api_url, body) = match remote.provider {
        PrProvider::Github => (
            format!(
                "{}/repos/{}/{}/issues/{}/comments",
                github_api_base(&remote.host),
                remote.owner,
                remote.repo,
                req.number
            ),
            json!({ "body": body_text }),
        ),
        PrProvider::Gitlab => (
            format!(
                "https://{}/api/v4/projects/{}/merge_requests/{}/notes",
                remote.host,
                encode_gitlab_project(&remote.owner, &remote.repo),
                req.number
            ),
            json!({ "body": body_text }),
        ),
        PrProvider::Gitee => (
            format!(
                "https://gitee.com/api/v5/repos/{}/{}/pulls/{}/comments",
                remote.owner, remote.repo, req.number
            ),
            json!({ "body": body_text }),
        ),
    };

    let (st, val) = api_send_json(remote.provider, reqwest::Method::POST, &api_url, &token, &body)
        .await
        .map_err(GitStudioError::GitFailed)?;
    if !(200..=299).contains(&st) {
        let msg = val
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("comment failed");
        return Err(GitStudioError::GitFailed(format!("HTTP {st}: {msg}")));
    }

    Ok(GitOpResult {
        ok: true,
        message: format!("commented on #{}", req.number),
        oid: None,
        output: String::new(),
    })
}

pub async fn checkout_pr_branch(req: &CheckoutPrRequest) -> Result<GitOpResult> {
    let repo_root = require_git_root(&req.root).await?;
    let remotes = read_git_remotes(&repo_root).await;
    let remote = select_primary_remote(&remotes, req.remote.as_deref())
        .ok_or_else(|| GitStudioError::InvalidInput("no supported git remote found".into()))?;
    let remote_name = validate_git_ref(&remote.name)?;
    let local_branch = format!("pr/{}", req.number);
    let refspec = match remote.provider {
        PrProvider::Gitlab => format!("merge-requests/{}/head:{local_branch}", req.number),
        PrProvider::Github | PrProvider::Gitee => format!("pull/{}/head:{local_branch}", req.number),
    };

    let fetch_out = run_git_raw(
        &repo_root,
        &["fetch".to_string(), remote_name, refspec],
        None,
        DEFAULT_NETWORK_TIMEOUT,
        256 * 1024,
    )
    .await?;
    if fetch_out.exit_code != 0 {
        return Err(GitStudioError::GitFailed(if fetch_out.stderr.is_empty() {
            fetch_out.stdout_lossy()
        } else {
            fetch_out.stderr
        }));
    }

    let co_out = run_git_ok(
        &repo_root,
        &["checkout".to_string(), local_branch.clone()],
    )
    .await?;
    Ok(GitOpResult {
        ok: true,
        message: format!("checked out {local_branch}"),
        oid: None,
        output: format!("{}{}", co_out.stdout_lossy(), co_out.stderr),
    })
}

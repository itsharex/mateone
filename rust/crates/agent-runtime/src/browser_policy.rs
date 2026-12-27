//! Security policy, URL validation, redaction, truncation, and upload guards
//! shared across all MateOne browser automation backends (extension & isolated CDP).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub use crate::browser_upload::{
    prepare_upload_files, MAX_UPLOAD_BATCH_BYTES, MAX_UPLOAD_FILES, MAX_UPLOAD_FILE_BYTES,
};

pub const MAX_TEXT_RESULT_CHARS: usize = 30_000;
pub const MAX_TABS_ENTRIES: usize = 100;
pub const MAX_LINKS_OR_ELEMENTS_ENTRIES: usize = 200;
pub const MAX_OBSERVABILITY_ENTRIES: usize = 200;

pub const READ_ACTIONS: &[&str] = &[
    "tabs",
    "open",
    "navigate",
    "snapshot",
    "extract",
    "screenshot",
    "pdf",
    "wait",
    "console",
    "requests",
];

pub const INTERACT_ACTIONS: &[&str] = &[
    "act",
    "click",
    "clickCoords",
    "drag",
    "resize",
    "type",
    "press",
    "select",
    "hover",
    "scroll",
    "focus",
    "close",
    "upload",
    "dialog",
    "evaluate",
];

const CREDENTIAL_PARAM_NAMES: &[&str] = &[
    "token",
    "code",
    "secret",
    "key",
    "apikey",
    "api_key",
    "password",
    "passwd",
    "pwd",
    "auth",
    "authorization",
    "session",
    "sessionid",
    "sid",
    "sig",
    "signature",
    "bearer",
    "access_token",
    "refresh_token",
    "id_token",
    "otp",
    "ticket",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum BrowserAutomationTarget {
    Sidebar,
    #[default]
    Isolated,
    MyBrowser,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserExtPolicy {
    #[serde(default)]
    pub read_block: Vec<String>,
    #[serde(default = "default_interact_allow")]
    pub interact_allow: Vec<String>,
    #[serde(default)]
    pub interact_block: Vec<String>,
}

pub fn default_interact_allow() -> Vec<String> {
    vec!["*".to_string()]
}

impl Default for BrowserExtPolicy {
    fn default() -> Self {
        Self {
            read_block: Vec::new(),
            interact_allow: default_interact_allow(),
            interact_block: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserExtConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub target: BrowserAutomationTarget,
    #[serde(default)]
    pub policy: BrowserExtPolicy,
}

fn default_true() -> bool {
    true
}

impl Default for BrowserExtConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            target: BrowserAutomationTarget::Isolated,
            policy: BrowserExtPolicy::default(),
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserExtConfigPatch {
    pub enabled: Option<bool>,
    pub target: Option<BrowserAutomationTarget>,
    pub policy: Option<BrowserExtPolicy>,
}

/// Strictly validates Chrome/Edge extension origin: `chrome-extension://<32 chars a-p>`.
pub fn is_valid_extension_origin(origin: &str) -> bool {
    let trimmed = origin.trim();
    let Some(id) = trimmed.strip_prefix("chrome-extension://") else {
        return false;
    };
    is_valid_extension_id(id)
}

pub fn is_valid_extension_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b))
}

pub fn normalize_host_pattern(raw: &str) -> Option<String> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed == "*" {
        return Some("*".to_string());
    }
    let exact = trimmed.starts_with('=');
    let body = if exact {
        trimmed.trim_start_matches('=')
    } else if let Some(stripped) = trimmed.strip_prefix("*.") {
        stripped
    } else {
        trimmed.as_str()
    };
    let clean = body.trim().trim_end_matches('.');
    if clean.is_empty()
        || clean.contains('/')
        || clean.contains('?')
        || clean.contains('#')
        || clean.contains('@')
        || clean.contains(' ')
    {
        return None;
    }
    Some(if exact {
        format!("={clean}")
    } else {
        clean.to_string()
    })
}

pub fn sanitize_policy(mut policy: BrowserExtPolicy) -> BrowserExtPolicy {
    policy.read_block = policy
        .read_block
        .into_iter()
        .filter_map(|p| normalize_host_pattern(&p))
        .collect();
    policy.interact_block = policy
        .interact_block
        .into_iter()
        .filter_map(|p| normalize_host_pattern(&p))
        .collect();
    policy.interact_allow = policy
        .interact_allow
        .into_iter()
        .filter_map(|p| normalize_host_pattern(&p))
        .collect();
    if policy.interact_allow.is_empty() {
        policy.interact_allow = default_interact_allow();
    }
    policy
}

fn host_matches_pattern(host: &str, pattern: &str) -> bool {
    let h = host.trim().to_ascii_lowercase().trim_end_matches('.').to_string();
    let p = pattern.trim().to_ascii_lowercase();
    if p == "*" {
        return true;
    }
    if let Some(exact) = p.strip_prefix('=') {
        return h == exact.trim_end_matches('.');
    }
    let domain = p.strip_prefix("*.").unwrap_or(p.as_str()).trim_end_matches('.');
    h == domain || h.ends_with(&format!(".{domain}"))
}

pub fn parse_http_host(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    let lower = trimmed.to_ascii_lowercase();
    let rest = if lower.starts_with("https://") {
        &trimmed[8..]
    } else if lower.starts_with("http://") {
        &trimmed[7..]
    } else {
        return Err(
            "URL_NOT_ALLOWED: Only http:// and https:// URLs are permitted (blocked chrome://, edge://, file://, javascript:, data:, chrome-extension://)."
                .to_string(),
        );
    };
    let authority_end = rest
        .find(|c| ['/', '?', '#'].contains(&c))
        .unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty() {
        return Err("INVALID_URL: Missing host in URL.".to_string());
    }
    if authority.contains('@') {
        return Err("URL_NOT_ALLOWED: Embedded credentials in URLs are forbidden.".to_string());
    }
    let host_part = if authority.starts_with('[') {
        match authority.find(']') {
            Some(end) => &authority[..=end],
            None => return Err("INVALID_URL: Malformed IPv6 host.".to_string()),
        }
    } else {
        authority.split(':').next().unwrap_or(authority)
    };
    let host = host_part.trim().to_ascii_lowercase().trim_end_matches('.').to_string();
    if host.is_empty() {
        return Err("INVALID_URL: Empty host in URL.".to_string());
    }
    Ok(host)
}

pub fn is_read_action(action: &str) -> bool {
    READ_ACTIONS.contains(&action)
}

pub fn is_interact_action(action: &str) -> bool {
    INTERACT_ACTIONS.contains(&action)
}

pub fn validate_action_and_url(
    action: &str,
    url: Option<&str>,
    policy: &BrowserExtPolicy,
) -> Result<Option<String>, String> {
    let read = is_read_action(action);
    let interact = is_interact_action(action);
    if !read && !interact {
        return Err(format!("INVALID_ACTION: Unsupported browser action '{action}'."));
    }

    let needs_url = matches!(action, "open" | "navigate");
    let raw_url = url.map(str::trim).filter(|s| !s.is_empty());
    if needs_url && raw_url.is_none() {
        return Err(format!("INVALID_URL: Action '{action}' requires an http:// or https:// url."));
    }

    let Some(u) = raw_url else {
        return Ok(None);
    };
    let host = parse_http_host(u)?;

    if read && policy.read_block.iter().any(|p| host_matches_pattern(&host, p)) {
        return Err(format!("POLICY_DENIED: Reading from host '{host}' is blocked by policy."));
    }
    if interact {
        if policy.interact_block.iter().any(|p| host_matches_pattern(&host, p)) {
            return Err(format!(
                "POLICY_DENIED: Interacting with host '{host}' is blocked by policy."
            ));
        }
        if !policy.interact_allow.is_empty()
            && !policy.interact_allow.iter().any(|p| host_matches_pattern(&host, p))
        {
            return Err(format!(
                "POLICY_DENIED: Host '{host}' is not in the interaction allowlist."
            ));
        }
    }

    Ok(Some(host))
}

fn is_credential_key(key: &str) -> bool {
    let norm = key.trim().to_ascii_lowercase();
    CREDENTIAL_PARAM_NAMES.contains(&norm.as_str())
}

/// Redacts credential-bearing query parameters and fragment pairs in URLs.
pub fn redact_sensitive_url(raw: &str) -> String {
    let (without_frag, frag_opt) = match raw.split_once('#') {
        Some((l, r)) => (l, Some(r)),
        None => (raw, None),
    };
    let (base, query_opt) = match without_frag.split_once('?') {
        Some((l, r)) => (l, Some(r)),
        None => (without_frag, None),
    };

    let redact_pairs = |segment: &str| -> String {
        segment
            .split('&')
            .map(|pair| {
                if let Some((k, v)) = pair.split_once('=') {
                    if is_credential_key(k) && !v.is_empty() {
                        format!("{k}=[REDACTED]")
                    } else {
                        pair.to_string()
                    }
                } else {
                    pair.to_string()
                }
            })
            .collect::<Vec<_>>()
            .join("&")
    };

    let mut out = base.to_string();
    if let Some(q) = query_opt {
        out.push('?');
        out.push_str(&redact_pairs(q));
    }
    if let Some(f) = frag_opt {
        out.push('#');
        if f.contains('=') {
            out.push_str(&redact_pairs(f));
        } else {
            out.push_str(f);
        }
    }
    out
}

pub fn truncate_chars(s: &str, max_chars: usize) -> (String, bool) {
    let mut count = 0usize;
    for (idx, _) in s.char_indices() {
        if count == max_chars {
            return (s[..idx].to_string(), true);
        }
        count += 1;
    }
    (s.to_string(), false)
}

pub fn sanitize_job_result(action: &str, mut result: Value) -> Value {
    let mut truncated = false;
    if let Some(obj) = result.as_object_mut() {
        if let Some(u) = obj.get("url").and_then(|v| v.as_str()).map(redact_sensitive_url) {
            obj.insert("url".to_string(), Value::String(u));
        }
        for key in ["text", "html", "markdown"] {
            if let Some(raw) = obj.get(key).and_then(|v| v.as_str()) {
                let (capped, was_capped) = truncate_chars(raw, MAX_TEXT_RESULT_CHARS);
                if was_capped {
                    truncated = true;
                    obj.insert(key.to_string(), Value::String(capped));
                }
            }
        }
        if let Some(tabs) = obj.get_mut("tabs").and_then(|v| v.as_array_mut()) {
            if tabs.len() > MAX_TABS_ENTRIES {
                tabs.truncate(MAX_TABS_ENTRIES);
                truncated = true;
            }
            for tab in tabs.iter_mut() {
                if let Some(tobj) = tab.as_object_mut() {
                    if let Some(u) = tobj.get("url").and_then(|v| v.as_str()).map(redact_sensitive_url) {
                        tobj.insert("url".to_string(), Value::String(u));
                    }
                }
            }
        }
        for key in ["links", "elements"] {
            if let Some(arr) = obj.get_mut(key).and_then(|v| v.as_array_mut()) {
                if arr.len() > MAX_LINKS_OR_ELEMENTS_ENTRIES {
                    arr.truncate(MAX_LINKS_OR_ELEMENTS_ENTRIES);
                    truncated = true;
                }
                for item in arr.iter_mut() {
                    if let Some(iobj) = item.as_object_mut() {
                        for url_key in ["url", "href"] {
                            if let Some(u) = iobj.get(url_key).and_then(|v| v.as_str()).map(redact_sensitive_url) {
                                iobj.insert(url_key.to_string(), Value::String(u));
                            }
                        }
                    }
                }
            }
        }
        for key in ["messages", "requests", "dialogs"] {
            if let Some(arr) = obj.get_mut(key).and_then(|v| v.as_array_mut()) {
                if arr.len() > MAX_OBSERVABILITY_ENTRIES {
                    arr.truncate(MAX_OBSERVABILITY_ENTRIES);
                    truncated = true;
                }
                if key == "requests" {
                    for item in arr.iter_mut() {
                        if let Some(iobj) = item.as_object_mut() {
                            if let Some(u) = iobj.get("url").and_then(|v| v.as_str()).map(redact_sensitive_url) {
                                iobj.insert("url".to_string(), Value::String(u));
                            }
                        }
                    }
                }
            }
        }
        if truncated {
            obj.insert("truncated".to_string(), Value::Bool(true));
        }
        if matches!(
            action,
            "snapshot" | "extract" | "evaluate" | "screenshot" | "console" | "requests" | "dialog"
        ) {
            obj.insert("untrustedContent".to_string(), Value::Bool(true));
        }
    }
    result
}

/// Validates returned URLs against policy AFTER execution (blocks redirects into
/// disallowed schemes/hosts) and redacts non-HTTP or policy-blocked tab entries.
pub fn enforce_post_exec_policy(
    action: &str,
    mut raw_result: Value,
    policy: &BrowserExtPolicy,
) -> Value {
    if action == "tabs" {
        if let Some(tabs) = raw_result.get_mut("tabs").and_then(|v| v.as_array_mut()) {
            for tab in tabs.iter_mut() {
                let url_opt = tab.get("url").and_then(|v| v.as_str()).map(str::to_string);
                let allowed = match url_opt.as_deref() {
                    Some(u) if !u.trim().is_empty() => {
                        validate_action_and_url("tabs", Some(u), policy).is_ok()
                    }
                    _ => false,
                };
                if !allowed {
                    let id = tab.get("id").cloned().unwrap_or(Value::Null);
                    let window_id = tab.get("windowId").cloned().unwrap_or(Value::Null);
                    let active = tab.get("active").cloned().unwrap_or(Value::Bool(false));
                    let owner = tab
                        .get("owner")
                        .cloned()
                        .unwrap_or_else(|| Value::String("user".to_string()));
                    *tab = json!({
                        "id": id,
                        "windowId": window_id,
                        "active": active,
                        "owner": owner,
                        "redacted": true,
                    });
                }
            }
        }
        return sanitize_job_result(action, raw_result);
    }

    if raw_result.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        if let Some(final_url) = raw_result
            .get("url")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
        {
            if let Err(reason) = validate_action_and_url(action, Some(final_url), policy) {
                return json!({
                    "ok": false,
                    "error": "REDIRECT_BLOCKED",
                    "message": format!("Destination URL is blocked by MateOne domain/scheme policy ({reason})."),
                });
            }
        }
    }

    sanitize_job_result(action, raw_result)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_EXT_ID: &str = "abcdefghijklmnopabcdefghijklmnop";

    #[test]
    fn validates_extension_origin_strictly() {
        let valid = format!("chrome-extension://{SAMPLE_EXT_ID}");
        assert!(is_valid_extension_origin(&valid));
        assert!(!is_valid_extension_origin("https://evil.example.com"));
        assert!(!is_valid_extension_origin("chrome-extension://short"));
        assert!(!is_valid_extension_origin("chrome-extension://ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP"));
        assert!(!is_valid_extension_origin("chrome-extension://abcdefghijklmnopabcdefghijklmnop/"));
        assert!(!is_valid_extension_origin("chrome-extension://qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq"));
    }

    #[test]
    fn enforces_url_scheme_credentials_and_domain_policy() {
        let policy = BrowserExtPolicy {
            read_block: vec!["bank.internal".to_string()],
            interact_allow: vec!["*".to_string()],
            interact_block: vec!["=admin.example.com".to_string(), "pay.example.com".to_string()],
        };

        assert!(validate_action_and_url("open", Some("https://github.com/mateaix"), &policy).is_ok());
        assert!(validate_action_and_url("tabs", None, &policy).is_ok());

        for bad in [
            "chrome://extensions",
            "edge://settings",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,<script>",
            "https://user:pass@example.com/login",
            "chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html",
        ] {
            assert!(
                validate_action_and_url("open", Some(bad), &policy).is_err(),
                "expected URL to be rejected: {bad}"
            );
        }

        assert!(validate_action_and_url("snapshot", Some("https://sub.bank.internal/x"), &policy).is_err());
        assert!(validate_action_and_url("click", Some("https://admin.example.com/users"), &policy).is_err());
        assert!(validate_action_and_url("click", Some("https://sub.admin.example.com/ok"), &policy).is_ok());
        assert!(validate_action_and_url("type", Some("https://checkout.pay.example.com"), &policy).is_err());
    }

    #[test]
    fn redacts_sensitive_url_params_and_truncates_results() {
        let redacted = redact_sensitive_url(
            "https://app.example.com/callback?code=abc123&page=2&token=secret#access_token=xyz",
        );
        assert_eq!(
            redacted,
            "https://app.example.com/callback?code=[REDACTED]&page=2&token=[REDACTED]#access_token=[REDACTED]"
        );

        let long_text = "a".repeat(MAX_TEXT_RESULT_CHARS + 500);
        let sanitized = sanitize_job_result(
            "snapshot",
            json!({
                "ok": true,
                "url": "https://example.com?api_key=supersecret",
                "text": long_text,
                "tabs": [{ "id": 1, "url": "https://example.com?password=123" }]
            }),
        );
        assert_eq!(sanitized["untrustedContent"], true);
        assert_eq!(sanitized["truncated"], true);
        assert_eq!(sanitized["text"].as_str().unwrap().chars().count(), MAX_TEXT_RESULT_CHARS);
        assert_eq!(sanitized["url"], "https://example.com?api_key=[REDACTED]");
        assert_eq!(sanitized["tabs"][0]["url"], "https://example.com?password=[REDACTED]");
    }

    #[test]
    fn enforces_redirect_blocked_and_redacts_disallowed_tabs() {
        let policy = BrowserExtPolicy {
            read_block: vec!["secret.internal".to_string()],
            interact_allow: vec!["*".to_string()],
            interact_block: vec!["admin.example.com".to_string()],
        };

        let blocked = enforce_post_exec_policy(
            "snapshot",
            json!({
                "ok": true,
                "url": "https://secret.internal/vault",
                "text": "TOP SECRET"
            }),
            &policy,
        );
        assert_eq!(blocked["ok"], false);
        assert_eq!(blocked["error"], "REDIRECT_BLOCKED");
        assert!(blocked.get("text").is_none());

        let chrome_blocked = enforce_post_exec_policy(
            "open",
            json!({ "ok": true, "url": "chrome://settings/passwords" }),
            &policy,
        );
        assert_eq!(chrome_blocked["error"], "REDIRECT_BLOCKED");

        let tabs = enforce_post_exec_policy(
            "tabs",
            json!({
                "ok": true,
                "tabs": [
                    { "id": 1, "windowId": 10, "active": true, "owner": "user", "title": "Passwords", "url": "chrome://settings" },
                    { "id": 2, "windowId": 10, "active": false, "owner": "user", "title": "Secret", "url": "https://sub.secret.internal/app" },
                    { "id": 3, "windowId": 11, "active": false, "owner": "mateone", "title": "Docs", "url": "https://docs.example.com?token=abc" }
                ]
            }),
            &policy,
        );
        assert_eq!(tabs["tabs"][0]["redacted"], true);
        assert!(tabs["tabs"][0].get("url").is_none());
        assert!(tabs["tabs"][0].get("title").is_none());
        assert_eq!(tabs["tabs"][1]["redacted"], true);
        assert!(tabs["tabs"][1].get("url").is_none());
        assert_eq!(tabs["tabs"][2]["url"], "https://docs.example.com?token=[REDACTED]");
    }

    #[test]
    fn observability_sanitization_caps_and_redacts_urls() {
        let many: Vec<Value> = (0..250)
            .map(|i| json!({ "url": format!("https://api.example.com/{i}?token=sec{i}"), "status": 200 }))
            .collect();
        let san = sanitize_job_result("requests", json!({ "ok": true, "requests": many }));
        assert_eq!(san["untrustedContent"], true);
        assert_eq!(san["truncated"], true);
        assert_eq!(san["requests"].as_array().unwrap().len(), 200);
        assert_eq!(san["requests"][0]["url"], "https://api.example.com/0?token=[REDACTED]");
    }
}

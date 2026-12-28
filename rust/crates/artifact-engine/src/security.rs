use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use rand::Rng;
use regex::Regex;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::types::{ArtifactCapabilities, SHARED_CAPS_ALLOWLIST};
use crate::{ArtifactEngineError, Result};

const BASE32_ALPHABET: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";

/// Generates a 26-character lowercase base32 identifier (130 random bits).
pub fn new_artifact_id() -> String {
    let mut bytes = [0u8; 16];
    rand::rng().fill_bytes(&mut bytes);
    encode_base32_fixed(&bytes, 26)
}

/// Generates a 32-character lowercase base32 secret token (160 random bits).
pub fn new_random_token() -> String {
    let mut bytes = [0u8; 20];
    rand::rng().fill_bytes(&mut bytes);
    encode_base32_fixed(&bytes, 32)
}

/// Generates a short random hex suffix for temp staging directories or comment IDs.
pub fn new_short_hex(bytes_len: usize) -> String {
    let mut buf = vec![0u8; bytes_len.clamp(4, 32)];
    rand::rng().fill_bytes(&mut buf);
    hex::encode(buf)
}

fn encode_base32_fixed(data: &[u8], out_len: usize) -> String {
    let mut out = String::with_capacity(out_len);
    let mut acc: u32 = 0;
    let mut bits: u32 = 0;
    for &b in data {
        acc = (acc << 8) | u32::from(b);
        bits += 8;
        while bits >= 5 && out.len() < out_len {
            bits -= 5;
            let idx = ((acc >> bits) & 0x1f) as usize;
            out.push(BASE32_ALPHABET[idx] as char);
        }
    }
    if bits > 0 && out.len() < out_len {
        let idx = ((acc << (5 - bits)) & 0x1f) as usize;
        out.push(BASE32_ALPHABET[idx] as char);
    }
    while out.len() < out_len {
        out.push('a');
    }
    out
}

pub fn is_valid_id(id: &str) -> bool {
    id.len() == 26
        && id
            .bytes()
            .all(|b| matches!(b, b'a'..=b'z' | b'2'..=b'7'))
}

pub fn is_valid_token(tok: &str) -> bool {
    tok.len() >= 16
        && tok.len() <= 64
        && tok
            .bytes()
            .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_'))
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Pure-Rust RFC 2104 HMAC-SHA256.
pub fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    const BLOCK_SIZE: usize = 64;
    let mut k = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let digest = Sha256::digest(key);
        k[..32].copy_from_slice(&digest);
    } else {
        k[..key.len()].copy_from_slice(key);
    }

    let mut ipad = [0x36u8; BLOCK_SIZE];
    let mut opad = [0x5cu8; BLOCK_SIZE];
    for i in 0..BLOCK_SIZE {
        ipad[i] ^= k[i];
        opad[i] ^= k[i];
    }

    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(message);
    let inner_digest = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_digest);
    let out = outer.finalize();
    let mut arr = [0u8; 32];
    arr.copy_from_slice(&out);
    arr
}

pub fn constant_time_eq(a: &str, b: &str) -> bool {
    a.as_bytes().ct_eq(b.as_bytes()).into()
}

/// Loads or initializes the store's HMAC secret at `<root>/.secret` (0600 on Unix).
pub fn load_or_create_secret(root: &Path) -> Result<[u8; 32]> {
    fs::create_dir_all(root)?;
    let secret_path = root.join(".secret");
    if let Ok(raw) = fs::read_to_string(&secret_path) {
        let trimmed = raw.trim();
        if let Ok(bytes) = hex::decode(trimmed) {
            if bytes.len() == 32 {
                let mut arr = [0u8; 32];
                arr.copy_from_slice(&bytes);
                return Ok(arr);
            }
        }
    }
    let mut secret = [0u8; 32];
    rand::rng().fill_bytes(&mut secret);
    let encoded = hex::encode(secret);
    write_secret_file(&secret_path, encoded.as_bytes())?;
    Ok(secret)
}

fn write_secret_file(path: &Path, content: &[u8]) -> Result<()> {
    let tmp = path.with_extension(format!("tmp-{}", new_short_hex(6)));
    fs::write(&tmp, content)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path)?;
    Ok(())
}

/// Derives the opaque-origin iframe runtime token for an artifact.
pub fn derive_page_token(secret: &[u8; 32], artifact_id: &str) -> String {
    let mut msg = Vec::with_capacity(artifact_id.len() + 6);
    msg.extend_from_slice(b"page\0");
    msg.extend_from_slice(artifact_id.as_bytes());
    hex::encode(&hmac_sha256(secret, &msg)[..20])
}

/// Derives the privileged Studio shell token for an artifact (domain-separated from page token).
pub fn derive_shell_token(secret: &[u8; 32], artifact_id: &str) -> String {
    let mut msg = Vec::with_capacity(artifact_id.len() + 7);
    msg.extend_from_slice(b"shell\0");
    msg.extend_from_slice(artifact_id.as_bytes());
    hex::encode(&hmac_sha256(secret, &msg)[..20])
}

/// Validates and normalizes a relative supporting file path within an artifact version.
/// Rejects path traversal, backslashes, Windows drive letters, NUL bytes, reserved prefixes
/// (`_api/`, `_blob/`), and `index.html` when `allow_index` is false.
pub fn clean_rel_path(raw: &str, allow_index: bool) -> Result<String> {
    if raw.is_empty() {
        return Err(ArtifactEngineError::Invalid("empty file path".into()));
    }
    if raw.contains('\0') {
        return Err(ArtifactEngineError::Invalid("file path contains NUL byte".into()));
    }
    if raw.contains('\\') {
        return Err(ArtifactEngineError::Invalid(format!(
            "backslash not allowed in artifact path: {raw}"
        )));
    }
    if raw.starts_with('/') {
        return Err(ArtifactEngineError::Invalid(format!(
            "absolute path not allowed: {raw}"
        )));
    }
    // Reject Windows drive letter prefix like C:foo
    let bytes = raw.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(ArtifactEngineError::Invalid(format!(
            "drive letter not allowed in artifact path: {raw}"
        )));
    }

    let mut parts = Vec::new();
    for seg in raw.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err(ArtifactEngineError::Invalid(format!(
                "path traversal not allowed: {raw}"
            )));
        }
        parts.push(seg);
    }
    if parts.is_empty() {
        return Err(ArtifactEngineError::Invalid(format!(
            "invalid empty normalized path: {raw}"
        )));
    }
    let normalized = parts.join("/");
    let lower = normalized.to_ascii_lowercase();
    if lower == "_api" || lower.starts_with("_api/") || lower == "_blob" || lower.starts_with("_blob/") {
        return Err(ArtifactEngineError::Invalid(format!(
            "reserved path prefix not allowed: {normalized}"
        )));
    }
    if !allow_index && lower == "index.html" {
        return Err(ArtifactEngineError::Invalid(
            "index.html must be published via the html field, not supporting files".into(),
        ));
    }
    Ok(normalized)
}

/// Ensures no two paths collide case-insensitively (critical for macOS APFS & Windows NTFS
/// hard-link carry-forward safety).
pub fn check_case_collisions<'a>(paths: impl IntoIterator<Item = &'a str>) -> Result<()> {
    let mut seen = BTreeSet::new();
    for p in paths {
        let lower = p.to_ascii_lowercase();
        if !seen.insert(lower) {
            return Err(ArtifactEngineError::Invalid(format!(
                "case-insensitive filename collision detected: {p}"
            )));
        }
    }
    Ok(())
}

/// Strips capabilities that must never be granted to externally imported or publicly shared artifacts.
pub fn strip_to_shared_caps(caps: &ArtifactCapabilities) -> ArtifactCapabilities {
    let mut out = std::collections::BTreeMap::new();
    for (k, v) in &caps.0 {
        let lower = k.to_ascii_lowercase();
        if SHARED_CAPS_ALLOWLIST.iter().any(|allowed| *allowed == lower) {
            out.insert(k.clone(), v.clone());
        }
    }
    ArtifactCapabilities(out)
}

/// Detects MIME type from file extension.
pub fn guess_content_type(path: &str) -> &'static str {
    let lower = path.to_ascii_lowercase();
    if let Some((_, ext)) = lower.rsplit_once('.') {
        match ext {
            "html" | "htm" => "text/html; charset=utf-8",
            "css" => "text/css; charset=utf-8",
            "js" | "mjs" | "cjs" => "application/javascript; charset=utf-8",
            "ts" => "text/typescript; charset=utf-8",
            "jsx" => "text/jsx; charset=utf-8",
            "tsx" => "text/tsx; charset=utf-8",
            "json" => "application/json; charset=utf-8",
            "svg" => "image/svg+xml",
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "gif" => "image/gif",
            "ico" => "image/x-icon",
            "wasm" => "application/wasm",
            "glb" => "model/gltf-binary",
            "gltf" => "model/gltf+json",
            "obj" => "text/plain; charset=utf-8",
            "mtl" => "text/plain; charset=utf-8",
            "blend" => "application/x-blender",
            "hdr" => "application/octet-stream",
            "py" => "text/x-python; charset=utf-8",
            "md" | "markdown" => "text/markdown; charset=utf-8",
            "txt" => "text/plain; charset=utf-8",
            "csv" => "text/csv; charset=utf-8",
            "xml" => "application/xml; charset=utf-8",
            "pdf" => "application/pdf",
            "mp3" => "audio/mpeg",
            "wav" => "audio/wav",
            "ogg" => "audio/ogg",
            "mp4" => "video/mp4",
            "webm" => "video/webm",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "ttf" => "font/ttf",
            _ => "application/octet-stream",
        }
    } else {
        "application/octet-stream"
    }
}

pub fn is_text_content_type(ct: &str) -> bool {
    let lower = ct.to_ascii_lowercase();
    lower.starts_with("text/")
        || lower.contains("json")
        || lower.contains("javascript")
        || lower.contains("xml")
        || lower.contains("svg")
        || lower.contains("x-python")
}

/// Validates uploaded asset MIME type and blocks HTML/script smuggling inside binary/image/style uploads.
pub fn validate_asset_upload(filename: &str, declared_ct: Option<&str>, data: &[u8]) -> Result<String> {
    let ct = declared_ct
        .map(|s| s.split(';').next().unwrap_or(s).trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            guess_content_type(filename)
                .split(';')
                .next()
                .unwrap_or("application/octet-stream")
                .trim()
                .to_ascii_lowercase()
        });

    let allowed = matches!(
        ct.as_str(),
        "image/png"
            | "image/jpeg"
            | "image/webp"
            | "image/gif"
            | "image/svg+xml"
            | "audio/mpeg"
            | "audio/wav"
            | "audio/ogg"
            | "video/mp4"
            | "video/webm"
            | "application/pdf"
            | "application/json"
            | "text/csv"
            | "text/plain"
            | "text/css"
            | "application/javascript"
            | "text/javascript"
            | "text/markdown"
            | "model/gltf-binary"
            | "model/gltf+json"
            | "application/x-blender"
            | "application/octet-stream"
    );
    if !allowed {
        return Err(ArtifactEngineError::UnsupportedMediaType(format!(
            "asset type not allowed: {ct}"
        )));
    }

    // Block HTML smuggling disguised as image, css, js, or generic binary.
    if ct != "text/plain" && ct != "text/markdown" {
        let head_len = data.len().min(256);
        let head = String::from_utf8_lossy(&data[..head_len])
            .trim_start()
            .to_ascii_lowercase();
        let looks_like_html = head.starts_with("<!doctype html")
            || head.starts_with("<html")
            || head.starts_with("<script")
            || head.starts_with("<iframe")
            || head.starts_with("<object")
            || head.starts_with("<embed");
        if looks_like_html {
            return Err(ArtifactEngineError::Invalid(format!(
                "HTML/script markup rejected for asset MIME type {ct}"
            )));
        }
    }

    if ct == "model/gltf-binary" && data.len() >= 4 && &data[..4] != b"glTF" {
        return Err(ArtifactEngineError::Invalid(
            "invalid GLB binary: missing glTF magic header".into(),
        ));
    }

    Ok(ct)
}

pub fn is_model_asset(filename: &str, ct: &str) -> bool {
    let lower = filename.to_ascii_lowercase();
    lower.ends_with(".glb")
        || lower.ends_with(".gltf")
        || lower.ends_with(".blend")
        || lower.ends_with(".obj")
        || ct == "model/gltf-binary"
        || ct == "model/gltf+json"
        || ct == "application/x-blender"
}

/// Sanitizes SVG markup against active XSS vectors: removes `<script>`, `<style>`, `<foreignObject>`,
/// `<animate*>`, `<set>`, inline `on*` handlers, `javascript:`/`vbscript:`/`data:text/html` URLs,
/// and external `<use href="...">` references.
pub fn sanitize_svg(input: &str) -> Result<String> {
    let lower = input.to_ascii_lowercase();
    if !lower.contains("<svg") {
        return Err(ArtifactEngineError::Invalid(
            "SVG asset must contain an <svg> root element".into(),
        ));
    }

    let mut out = input.to_string();
    for tag in ["script", "style", "foreignobject", "iframe", "object", "embed", "animate", "animatetransform", "animatemotion", "set"] {
        if let Ok(re_block) = Regex::new(&format!(r"(?is)<\s*{tag}\b[^>]*>.*?<\s*/\s*{tag}\s*>")) {
            out = re_block.replace_all(&out, "").into_owned();
        }
        if let Ok(re_self) = Regex::new(&format!(r"(?is)<\s*{tag}\b[^>]*/?\s*>")) {
            out = re_self.replace_all(&out, "").into_owned();
        }
    }

    // Strip inline event handlers: onload=..., onclick=..., etc.
    if let Ok(re_evt) = Regex::new(r#"(?is)\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)"#) {
        out = re_evt.replace_all(&out, "").into_owned();
    }

    // Strip javascript:/vbscript:/data: URIs in href/xlink:href/src/action/formaction (quoted or unquoted).
    if let Ok(re_uri) = Regex::new(
        r#"(?is)(\b(?:xlink:href|href|src|action|formaction)\s*=\s*)(?:"\s*(?:javascript|vbscript|data)\s*:[^"]*"|'\s*(?:javascript|vbscript|data)\s*:[^']*'|(?:javascript|vbscript|data)\s*:[^\s>]+)"#,
    ) {
        out = re_uri.replace_all(&out, r#"$1"""#).into_owned();
    }

    // Restrict <use href="..."> to local fragment references (#id).
    if let Ok(re_use) = Regex::new(
        r##"(?is)(<use\b[^>]*?\b(?:xlink:href|href)\s*=\s*)(?:"([^"#][^"]*)"|'([^'#][^']*)')"##,
    ) {
        out = re_use.replace_all(&out, r#"$1"""#).into_owned();
    }

    Ok(out)
}

/// Extracts `<title>...</title>` text from HTML, unescaping common HTML entities.
pub fn extract_html_title(html: &str) -> Option<String> {
    let re = Regex::new(r"(?is)<title\b[^>]*>(.*?)</title>").ok()?;
    let caps = re.captures(html)?;
    let raw = caps.get(1)?.as_str();
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let decoded = collapsed
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    let trimmed = decoded.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.chars().take(120).collect())
    }
}

/// Strips control/bidi override characters from user-supplied display strings.
pub fn sanitize_display_text(input: &str, max_chars: usize) -> String {
    input
        .chars()
        .filter(|&c| {
            !c.is_control()
                || c == '\n'
                || c == '\t'
        })
        .filter(|&c| {
            !matches!(
                c,
                '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{200E}' | '\u{200F}'
            )
        })
        .take(max_chars)
        .collect()
}

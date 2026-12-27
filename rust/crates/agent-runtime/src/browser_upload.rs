//! Safe host file upload validation and base64 encoding for browser automation backends.

use std::path::Path;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde_json::{json, Value};

pub const MAX_UPLOAD_FILES: usize = 10;
pub const MAX_UPLOAD_FILE_BYTES: u64 = 20 * 1024 * 1024;
pub const MAX_UPLOAD_BATCH_BYTES: u64 = 30 * 1024 * 1024;

fn infer_mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("pdf") => "application/pdf",
        Some("txt") | Some("log") | Some("md") => "text/plain",
        Some("csv") => "text/csv",
        Some("json") => "application/json",
        Some("html") | Some("htm") => "text/html",
        Some("zip") => "application/zip",
        Some("mp4") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("mp3") => "audio/mpeg",
        Some("doc") => "application/msword",
        Some("docx") => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        Some("xls") => "application/vnd.ms-excel",
        Some("xlsx") => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        Some("ppt") => "application/vnd.ms-powerpoint",
        Some("pptx") => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

fn is_sensitive_upload_path(path: &Path) -> bool {
    let lower = path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    let name = lower.rsplit('/').next().unwrap_or_default().to_string();

    let blocked_segments = [
        "/.ssh/",
        "/.aws/",
        "/.gnupg/",
        "/.kube/",
        "/etc/shadow",
        "/etc/passwd",
        "/etc/sudoers",
        "/library/keychains/",
        "/appdata/local/google/chrome/user data/",
        "/appdata/local/microsoft/edge/user data/",
        "/appdata/roaming/microsoft/credentials/",
        "/windows/system32/config/sam",
    ];
    if blocked_segments.iter().any(|seg| lower.contains(seg)) {
        return true;
    }

    let blocked_names = [
        "id_rsa",
        "id_dsa",
        "id_ecdsa",
        "id_ed25519",
        "authorized_keys",
        "known_hosts",
        ".env",
        ".npmrc",
        ".netrc",
        ".git-credentials",
        "credentials",
        "ntuser.dat",
        "browser-ext-state.json",
        "ssh-secrets.vault.json",
        ".ssh-vault.key",
    ];
    if blocked_names.contains(&name.as_str()) {
        return true;
    }
    if name.starts_with(".env.") && name != ".env.example" {
        return true;
    }
    name.ends_with(".pem") || name.ends_with(".p12") || name.ends_with(".pfx") || name.ends_with(".key")
}

/// Validates host files for browser upload, blocks sensitive credential paths, enforces size limits,
/// and base64-encodes file contents so browser backends never receive raw host filesystem paths.
pub fn prepare_upload_files(paths: &[String]) -> Result<Vec<Value>, String> {
    if paths.is_empty() {
        return Err("UPLOAD_INVALID: Provide at least one file path.".to_string());
    }
    if paths.len() > MAX_UPLOAD_FILES {
        return Err(format!(
            "UPLOAD_INVALID: At most {MAX_UPLOAD_FILES} files may be uploaded per call."
        ));
    }
    let mut total_bytes: u64 = 0;
    let mut out = Vec::with_capacity(paths.len());

    for raw in paths {
        let p = Path::new(raw.trim());
        if !p.is_absolute() {
            return Err(format!(
                "UPLOAD_INVALID: Upload path must be absolute: '{}'.",
                raw.trim()
            ));
        }
        if is_sensitive_upload_path(p) {
            return Err(format!(
                "UPLOAD_BLOCKED: Refusing to upload sensitive file path '{}'.",
                p.display()
            ));
        }
        let canonical = std::fs::canonicalize(p)
            .map_err(|e| format!("UPLOAD_NOT_FOUND: Cannot access '{}': {e}", p.display()))?;
        if is_sensitive_upload_path(&canonical) {
            return Err(format!(
                "UPLOAD_BLOCKED: Symlink resolves to sensitive file path '{}'.",
                canonical.display()
            ));
        }
        let meta = std::fs::metadata(&canonical)
            .map_err(|e| format!("UPLOAD_NOT_FOUND: Cannot stat '{}': {e}", canonical.display()))?;
        if !meta.is_file() {
            return Err(format!(
                "UPLOAD_INVALID: '{}' is not a regular file.",
                canonical.display()
            ));
        }
        let size = meta.len();
        if size > MAX_UPLOAD_FILE_BYTES {
            return Err(format!(
                "UPLOAD_TOO_LARGE: File '{}' exceeds 20 MiB limit.",
                canonical.display()
            ));
        }
        total_bytes = total_bytes.saturating_add(size);
        if total_bytes > MAX_UPLOAD_BATCH_BYTES {
            return Err("UPLOAD_TOO_LARGE: Combined upload batch exceeds 30 MiB limit.".to_string());
        }
        let bytes = std::fs::read(&canonical)
            .map_err(|e| format!("UPLOAD_READ_FAILED: Cannot read '{}': {e}", canonical.display()))?;
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("upload.bin")
            .to_string();
        out.push(json!({
            "name": name,
            "mimeType": infer_mime_type(&canonical),
            "size": bytes.len(),
            "data": B64.encode(bytes),
        }));
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn upload_guard_blocks_sensitive_files_and_encodes_safe_files() {
        let dir = std::env::temp_dir().join(format!("mateone-upload-test-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(dir.join(".ssh")).unwrap();
        let safe_file = dir.join("report.txt");
        let env_file = dir.join(".env");
        let env_prod = dir.join(".env.production");
        let key_file = dir.join(".ssh/id_ed25519");
        std::fs::write(&safe_file, b"hello upload").unwrap();
        std::fs::write(&env_file, b"SECRET=1").unwrap();
        std::fs::write(&env_prod, b"SECRET=2").unwrap();
        std::fs::write(&key_file, b"PRIVATE KEY").unwrap();

        let ok = prepare_upload_files(&[safe_file.to_string_lossy().to_string()]).expect("safe ok");
        assert_eq!(ok.len(), 1);
        assert_eq!(ok[0]["name"], "report.txt");
        assert_eq!(ok[0]["mimeType"], "text/plain");
        assert_eq!(ok[0]["data"], B64.encode(b"hello upload"));

        for blocked in [&env_file, &env_prod, &key_file] {
            let err = prepare_upload_files(&[blocked.to_string_lossy().to_string()]).unwrap_err();
            assert!(err.starts_with("UPLOAD_BLOCKED"), "expected blocked for {blocked:?}, got {err}");
        }
        assert!(is_sensitive_upload_path(Path::new(r"C:\Users\demo\AppData\Local\Google\Chrome\User Data\Default\Cookies")));
        assert!(is_sensitive_upload_path(Path::new(r"C:\Users\demo\AppData\Roaming\Microsoft\Credentials\DFBE70")));
        assert!(is_sensitive_upload_path(Path::new(r"C:\Users\demo\NTUSER.DAT")));
        assert!(is_sensitive_upload_path(Path::new("/Users/demo/Library/Keychains/login.keychain-db")));
        assert!(prepare_upload_files(&["relative.txt".to_string()]).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }
}

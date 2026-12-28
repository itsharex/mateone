//! Chrome/Edge MV3 extension directory discovery, pure-Rust ZIP packaging, and OS reveal.

use std::path::{Path, PathBuf};
use std::process::Command;

pub fn resolve_chrome_extension_dir() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(explicit) = std::env::var("MATEONE_CHROME_EXTENSION_DIR") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("apps").join("chrome-extension"));
        let mut cursor = cwd.as_path();
        for _ in 0..4 {
            if let Some(parent) = cursor.parent() {
                candidates.push(parent.join("apps").join("chrome-extension"));
                cursor = parent;
            } else {
                break;
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join("chrome-extension"));
            candidates.push(exe_dir.join("resources").join("chrome-extension"));
            if let Some(contents) = exe_dir.parent() {
                candidates.push(contents.join("Resources").join("chrome-extension"));
                candidates.push(contents.join("lib").join("mateone").join("chrome-extension"));
                candidates.push(contents.join("lib").join("MateOne").join("chrome-extension"));
                candidates.push(contents.join("share").join("mateone").join("chrome-extension"));
            }
        }
    }
    if cfg!(target_os = "linux") {
        candidates.push(PathBuf::from("/usr/lib/mateone/chrome-extension"));
        candidates.push(PathBuf::from("/usr/lib/MateOne/chrome-extension"));
    }
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        let h = PathBuf::from(home);
        candidates.push(h.join(".local").join("share").join("mateone").join("chrome-extension"));
        if cfg!(target_os = "macos") {
            candidates.push(
                h.join("Library")
                    .join("Application Support")
                    .join("MateOne")
                    .join("chrome-extension"),
            );
        }
    }
    if cfg!(target_os = "windows") {
        for var in ["LOCALAPPDATA", "APPDATA"] {
            if let Ok(base) = std::env::var(var) {
                candidates.push(PathBuf::from(base).join("MateOne").join("chrome-extension"));
            }
        }
    } else if cfg!(not(target_os = "macos")) {
        candidates.push(PathBuf::from("/usr/share/mateone/chrome-extension"));
    }

    candidates
        .into_iter()
        .find(|p| p.join("manifest.json").is_file())
}

pub fn open_extension_folder(dir: &Path) -> Result<(), String> {
    let res = if cfg!(target_os = "macos") {
        Command::new("open").arg(dir).spawn()
    } else if cfg!(target_os = "windows") {
        Command::new("explorer").arg(dir).spawn()
    } else {
        Command::new("xdg-open").arg(dir).spawn()
    };
    res.map(|_| ()).map_err(|e| e.to_string())
}

fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

fn collect_extension_files(
    root: &Path,
    dir: &Path,
    out: &mut Vec<(String, Vec<u8>)>,
) -> Result<(), String> {
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "tests" || name == "node_modules" {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            collect_extension_files(root, &path, out)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .replace('\\', "/");
            let data = std::fs::read(&path).map_err(|e| e.to_string())?;
            out.push((rel, data));
        }
    }
    Ok(())
}

/// Minimal pure-Rust ZIP builder (Store method 0 + IEEE CRC-32) with zero extra dependencies.
pub fn build_zip_from_dir(dir: &Path) -> Result<Vec<u8>, String> {
    let mut files = Vec::new();
    collect_extension_files(dir, dir, &mut files)?;

    let mut archive: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();
    let file_count = files.len() as u16;

    for (rel_path, data) in &files {
        let name_bytes = format!("mateone-chrome-extension/{rel_path}").into_bytes();
        let name_len = name_bytes.len() as u16;
        let crc = crc32_ieee(data);
        let size = data.len() as u32;
        let local_offset = archive.len() as u32;

        // Local file header
        archive.extend_from_slice(&0x0403_4B50u32.to_le_bytes());
        archive.extend_from_slice(&20u16.to_le_bytes());
        archive.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 flag
        archive.extend_from_slice(&0u16.to_le_bytes()); // store
        archive.extend_from_slice(&0u16.to_le_bytes());
        archive.extend_from_slice(&0x0021u16.to_le_bytes());
        archive.extend_from_slice(&crc.to_le_bytes());
        archive.extend_from_slice(&size.to_le_bytes());
        archive.extend_from_slice(&size.to_le_bytes());
        archive.extend_from_slice(&name_len.to_le_bytes());
        archive.extend_from_slice(&0u16.to_le_bytes());
        archive.extend_from_slice(&name_bytes);
        archive.extend_from_slice(data);

        // Central directory entry
        central.extend_from_slice(&0x0201_4B50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&0x0800u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0x0021u16.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&name_len.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u32.to_le_bytes());
        central.extend_from_slice(&local_offset.to_le_bytes());
        central.extend_from_slice(&name_bytes);
    }

    let cd_offset = archive.len() as u32;
    let cd_size = central.len() as u32;
    archive.extend_from_slice(&central);

    // End of central directory record
    archive.extend_from_slice(&0x0605_4B50u32.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());
    archive.extend_from_slice(&file_count.to_le_bytes());
    archive.extend_from_slice(&file_count.to_le_bytes());
    archive.extend_from_slice(&cd_size.to_le_bytes());
    archive.extend_from_slice(&cd_offset.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());

    Ok(archive)
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn build_zip_from_dir_produces_valid_archive_excluding_tests() {
        let dir = std::env::temp_dir().join(format!("mateone-zip-test-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(dir.join("tests")).unwrap();
        std::fs::write(dir.join("manifest.json"), b"{\"manifest_version\":3}").unwrap();
        std::fs::write(dir.join("tests/ignore.mjs"), b"secret").unwrap();
        std::fs::write(dir.join(".hidden"), b"hidden").unwrap();

        let bytes = build_zip_from_dir(&dir).expect("zip ok");
        assert!(bytes.starts_with(b"PK\x03\x04"));
        let as_lossy = String::from_utf8_lossy(&bytes);
        assert!(as_lossy.contains("mateone-chrome-extension/manifest.json"));
        assert!(!as_lossy.contains("ignore.mjs"));
        assert!(!as_lossy.contains(".hidden"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}

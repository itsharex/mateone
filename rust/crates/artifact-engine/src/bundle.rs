use std::collections::BTreeMap;

use regex::Regex;

use crate::security::is_text_content_type;

/// Builds a self-contained standalone HTML document by inlining local CSS stylesheets
/// and JS scripts referenced via relative paths.
pub fn build_standalone_html(
    index_html: &str,
    files: &BTreeMap<String, (String, Vec<u8>)>,
) -> String {
    let mut out = index_html.to_string();

    if let Ok(re_css) = Regex::new(
        r#"(?is)<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*href\s*=\s*["']([^"']+)["'][^>]*>"#,
    ) {
        out = re_css
            .replace_all(&out, |caps: &regex::Captures<'_>| {
                let raw_href = caps.get(1).map(|m| m.as_str()).unwrap_or("");
                let key = normalize_inline_ref(raw_href);
                if let Some((ct, bytes)) = files.get(&key) {
                    if is_text_content_type(ct) {
                        let css = String::from_utf8_lossy(bytes);
                        return format!("<style data-inlined=\"{raw_href}\">\n{css}\n</style>");
                    }
                }
                caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string()
            })
            .into_owned();
    }

    if let Ok(re_js) = Regex::new(r#"(?is)<script\b[^>]*src\s*=\s*["']([^"']+)["'][^>]*>\s*</script>"#)
    {
        out = re_js
            .replace_all(&out, |caps: &regex::Captures<'_>| {
                let raw_src = caps.get(1).map(|m| m.as_str()).unwrap_or("");
                let key = normalize_inline_ref(raw_src);
                if let Some((ct, bytes)) = files.get(&key) {
                    if is_text_content_type(ct) {
                        let js = String::from_utf8_lossy(bytes)
                            .replace("</script", "<\\/script");
                        return format!("<script data-inlined=\"{raw_src}\">\n{js}\n</script>");
                    }
                }
                caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string()
            })
            .into_owned();
    }

    out
}

fn normalize_inline_ref(raw: &str) -> String {
    raw.split(['?', '#'])
        .next()
        .unwrap_or(raw)
        .trim_start_matches("./")
        .trim_start_matches('/')
        .to_string()
}

/// Pure-Rust zero-dependency STORE ZIP archive builder (CRC-32 + local/central directory records).
pub fn build_zip_archive(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();

    for (name, data) in entries {
        let name_bytes = name.as_bytes();
        let offset = out.len() as u32;
        let crc = crc32_ieee(data);
        let size = data.len() as u32;

        // Local file header (30 bytes + name)
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes()); // version needed
        out.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 flag
        out.extend_from_slice(&0u16.to_le_bytes()); // method: STORE
        out.extend_from_slice(&0u16.to_le_bytes()); // mod time
        out.extend_from_slice(&0x5421u16.to_le_bytes()); // mod date
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // extra len
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(data);

        // Central directory header (46 bytes + name)
        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes()); // version made by
        central.extend_from_slice(&20u16.to_le_bytes()); // version needed
        central.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 flag
        central.extend_from_slice(&0u16.to_le_bytes()); // method: STORE
        central.extend_from_slice(&0u16.to_le_bytes()); // mod time
        central.extend_from_slice(&0x5421u16.to_le_bytes()); // mod date
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes()); // extra len
        central.extend_from_slice(&0u16.to_le_bytes()); // comment len
        central.extend_from_slice(&0u16.to_le_bytes()); // disk number
        central.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        central.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name_bytes);
    }

    let cd_offset = out.len() as u32;
    let cd_size = central.len() as u32;
    let count = entries.len() as u16;
    out.extend_from_slice(&central);

    // End of central directory record (22 bytes)
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // disk no
    out.extend_from_slice(&0u16.to_le_bytes()); // cd disk
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // comment len
    out
}

fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xedb8_8320u32;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

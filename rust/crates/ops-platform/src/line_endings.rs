use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LineEnding {
    Lf,
    Crlf,
    Mixed,
}

pub fn local_line_ending() -> LineEnding {
    if cfg!(windows) {
        LineEnding::Crlf
    } else {
        LineEnding::Lf
    }
}

pub fn detect_line_ending(text: &str) -> LineEnding {
    let mut crlf = 0usize;
    let mut lf_only = 0usize;
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\r' && i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
            crlf += 1;
            i += 2;
            continue;
        }
        if bytes[i] == b'\n' {
            lf_only += 1;
        }
        i += 1;
    }
    match (crlf > 0, lf_only > 0) {
        (true, true) => LineEnding::Mixed,
        (true, false) => LineEnding::Crlf,
        _ => LineEnding::Lf,
    }
}

/// Converts CRLF and lone CR to LF for POSIX remote files and shell scripts.
pub fn normalize_for_remote_posix(text: &str) -> String {
    let stripped = text.strip_prefix('\u{feff}').unwrap_or(text);
    stripped.replace("\r\n", "\n").replace('\r', "\n")
}

/// Converts line endings to the host OS convention (CRLF on Windows, LF on Unix).
pub fn normalize_for_local_platform(text: &str) -> String {
    let lf = normalize_for_remote_posix(text);
    if cfg!(windows) {
        lf.replace('\n', "\r\n")
    } else {
        lf
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_and_normalizes_line_endings() {
        assert_eq!(detect_line_ending("a\nb\nc\n"), LineEnding::Lf);
        assert_eq!(detect_line_ending("a\r\nb\r\n"), LineEnding::Crlf);
        assert_eq!(detect_line_ending("a\r\nb\nc\n"), LineEnding::Mixed);
        assert_eq!(normalize_for_remote_posix("\u{feff}#!/bin/sh\r\necho hi\r"), "#!/bin/sh\necho hi\n");
    }
}

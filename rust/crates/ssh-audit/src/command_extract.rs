use regex::Regex;
use std::sync::OnceLock;

fn ansi_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\x1b[@-Z\\-_]").ok()
    })
    .as_ref()
}

fn secret_regexes() -> &'static Vec<(Regex, &'static str)> {
    static RES: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    RES.get_or_init(|| {
        let defs = [
            (r#"(?i)(password|passwd|passphrase|secret|token|api[_-]?key)\s*[:=]\s*([^\s'"&;]+)"#, "$1=[REDACTED]"),
            (r#"(?i)(authorization:\s*bearer\s+)[^\s"']+"#, "$1[REDACTED]"),
            (r#"(--password(?:=|\s+))([^\s"']+)"#, "$1[REDACTED]"),
            (r"\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,})\b", "[REDACTED_TOKEN]"),
        ];
        defs.iter()
            .filter_map(|(pat, rep)| Regex::new(pat).ok().map(|r| (r, *rep)))
            .collect()
    })
}

pub fn strip_ansi(input: &str) -> String {
    match ansi_regex() {
        Some(re) => re.replace_all(input, "").into_owned(),
        None => input.to_string(),
    }
}

pub fn redact_secrets(input: &str) -> String {
    let mut out = input.to_string();
    for (re, rep) in secret_regexes() {
        out = re.replace_all(&out, *rep).into_owned();
    }
    out
}

pub fn is_password_prompt(recent_output: &str) -> bool {
    let clean = strip_ansi(recent_output).to_ascii_lowercase();
    let tail = clean.trim_end();
    tail.ends_with("password:")
        || tail.ends_with("password for")
        || tail.ends_with("passphrase:")
        || tail.contains("[sudo] password")
        || tail.ends_with("enter passphrase")
}

/// Accumulates interactive PTY input keystrokes and yields sanitized command lines on Enter.
#[derive(Default)]
pub struct InteractiveCommandDetector {
    line_buf: String,
    suppress_next_line: bool,
}

impl InteractiveCommandDetector {
    pub fn observe_output(&mut self, output: &str) {
        if is_password_prompt(output) {
            self.suppress_next_line = true;
        }
    }

    pub fn feed_input(&mut self, input: &str) -> Vec<String> {
        let clean = strip_ansi(input);
        let mut commands = Vec::new();
        for ch in clean.chars() {
            match ch {
                '\r' | '\n' => {
                    let trimmed = self.line_buf.trim().to_string();
                    self.line_buf.clear();
                    if self.suppress_next_line {
                        self.suppress_next_line = false;
                        if !trimmed.is_empty() {
                            commands.push("[REDACTED_SECRET_INPUT]".to_string());
                        }
                    } else if !trimmed.is_empty() {
                        commands.push(redact_secrets(&trimmed));
                    }
                }
                '\u{0008}' | '\u{007f}' => {
                    self.line_buf.pop();
                }
                '\u{0003}' | '\u{0015}' => {
                    // Ctrl+C / Ctrl+U discards current input buffer.
                    self.line_buf.clear();
                }
                c if !c.is_control() && self.line_buf.len() < 4096 => {
                    self.line_buf.push(c);
                }
                _ => {}
            }
        }
        commands
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_ansi_and_redacts_secrets() {
        assert_eq!(strip_ansi("\x1b[32mOK\x1b[0m\r\n"), "OK\r\n");
        let redacted = redact_secrets("curl -H 'Authorization: Bearer mysecrettoken123' --password=hunter2");
        assert!(!redacted.contains("mysecrettoken123"));
        assert!(!redacted.contains("hunter2"));
    }

    #[test]
    fn extracts_commands_and_masks_sudo_password() {
        let mut det = InteractiveCommandDetector::default();
        assert_eq!(det.feed_input("ls -la\x08\x08la\r"), vec!["ls -la"]);
        det.observe_output("[sudo] password for ops: ");
        assert_eq!(det.feed_input("super-secret\r"), vec!["[REDACTED_SECRET_INPUT]"]);
        assert_eq!(det.feed_input("whoami\n"), vec!["whoami"]);
    }
}

#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

pub mod command_extract;
pub mod ledger;
pub mod recorder;

pub use command_extract::{is_password_prompt, redact_secrets, strip_ansi, InteractiveCommandDetector};
pub use ledger::{AuditError, AuditLedger, AuditQueryFilter, CommandAuditEntry};
pub use recorder::{
    export_asciicast_v2, list_recordings, load_recording, AsyncRecordingSink, RecordingEvent,
    RecordingIndexEntry, RecordingPlayback, SessionRecordingMeta, TerminalRecorder,
};

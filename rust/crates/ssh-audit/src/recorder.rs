use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::ledger::AuditError;

const MAX_KEYFRAME_INTERVAL_SECS: f64 = 10.0;
const MAX_KEYFRAME_INTERVAL_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRecordingMeta {
    pub id: String,
    pub session_id: String,
    pub host_id: String,
    pub host_name: String,
    pub cols: u16,
    pub rows: u16,
    pub started_at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at_ms: Option<i64>,
    #[serde(default)]
    pub duration_secs: f64,
    #[serde(default)]
    pub frame_count: u64,
    #[serde(default)]
    pub bytes_total: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RecordingEvent {
    Data {
        time: f64,
        stream: String,
        data: String,
    },
    Resize {
        time: f64,
        cols: u16,
        rows: u16,
    },
    Snapshot {
        time: f64,
        cols: u16,
        rows: u16,
        data: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RecordingIndexEntry {
    Keyframe {
        time: f64,
        offset: usize,
        cols: u16,
        rows: u16,
    },
    Resize {
        time: f64,
        cols: u16,
        rows: u16,
    },
    End {
        time: f64,
        frames: u64,
        bytes: u64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingPlayback {
    pub meta: SessionRecordingMeta,
    pub events: Vec<RecordingEvent>,
    pub index: Vec<RecordingIndexEntry>,
}

struct RecorderInner {
    meta: SessionRecordingMeta,
    data_file: File,
    index_file: File,
    offset: usize,
    bytes_since_keyframe: usize,
    last_keyframe_time: f64,
    started_instant: Instant,
    recent_output_tail: Vec<u8>,
}

pub struct TerminalRecorder {
    dir: PathBuf,
    inner: Mutex<RecorderInner>,
}

impl TerminalRecorder {
    pub fn start(
        base_dir: &Path,
        session_id: &str,
        host_id: &str,
        host_name: &str,
        cols: u16,
        rows: u16,
    ) -> Result<Self, AuditError> {
        let id = format!("rec_{}", &Uuid::new_v4().simple().to_string()[..12]);
        let dir = base_dir.join(&id);
        fs::create_dir_all(&dir)?;

        let data_file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("data.ndjson"))?;
        let index_file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("index.ndjson"))?;

        let meta = SessionRecordingMeta {
            id,
            session_id: session_id.to_string(),
            host_id: host_id.to_string(),
            host_name: host_name.to_string(),
            cols,
            rows,
            started_at_ms: Utc::now().timestamp_millis(),
            ended_at_ms: None,
            duration_secs: 0.0,
            frame_count: 0,
            bytes_total: 0,
        };
        let meta_bytes = serde_json::to_vec_pretty(&meta)?;
        fs::write(dir.join("meta.json"), meta_bytes)?;

        Ok(Self {
            dir,
            inner: Mutex::new(RecorderInner {
                meta,
                data_file,
                index_file,
                offset: 0,
                bytes_since_keyframe: 0,
                last_keyframe_time: 0.0,
                started_instant: Instant::now(),
                recent_output_tail: Vec::new(),
            }),
        })
    }

    pub fn recording_id(&self) -> String {
        self.inner
            .lock()
            .map(|g| g.meta.id.clone())
            .unwrap_or_default()
    }

    pub fn record_data(&self, stream: &str, raw_bytes: &[u8]) -> Result<(), AuditError> {
        let mut g = self.inner.lock().map_err(|_| AuditError::LockPoisoned)?;
        let time = g.started_instant.elapsed().as_secs_f64();
        g.meta.duration_secs = g.meta.duration_secs.max(time);
        g.meta.frame_count = g.meta.frame_count.saturating_add(1);
        g.meta.bytes_total = g.meta.bytes_total.saturating_add(raw_bytes.len() as u64);

        if stream == "output" || stream == "stdout" {
            g.recent_output_tail.extend_from_slice(raw_bytes);
            if g.recent_output_tail.len() > 8192 {
                let excess = g.recent_output_tail.len() - 8192;
                g.recent_output_tail.drain(..excess);
            }
        }

        let ev = RecordingEvent::Data {
            time,
            stream: stream.to_string(),
            data: B64.encode(raw_bytes),
        };
        let line = format!("{}\n", serde_json::to_string(&ev)?);
        g.data_file.write_all(line.as_bytes())?;
        g.offset += line.len();
        g.bytes_since_keyframe += line.len();

        if g.bytes_since_keyframe >= MAX_KEYFRAME_INTERVAL_BYTES
            || (time - g.last_keyframe_time) >= MAX_KEYFRAME_INTERVAL_SECS
        {
            Self::write_keyframe_locked(&mut g, time)?;
        }
        Ok(())
    }

    pub fn record_resize(&self, cols: u16, rows: u16) -> Result<(), AuditError> {
        let mut g = self.inner.lock().map_err(|_| AuditError::LockPoisoned)?;
        let time = g.started_instant.elapsed().as_secs_f64();
        g.meta.cols = cols;
        g.meta.rows = rows;
        g.meta.duration_secs = g.meta.duration_secs.max(time);

        let ev = RecordingEvent::Resize { time, cols, rows };
        let line = format!("{}\n", serde_json::to_string(&ev)?);
        g.data_file.write_all(line.as_bytes())?;
        g.offset += line.len();

        let idx = RecordingIndexEntry::Resize { time, cols, rows };
        let idx_line = format!("{}\n", serde_json::to_string(&idx)?);
        g.index_file.write_all(idx_line.as_bytes())?;
        Self::write_keyframe_locked(&mut g, time)
    }

    fn write_keyframe_locked(g: &mut RecorderInner, time: f64) -> Result<(), AuditError> {
        let offset = g.offset;
        let snap = RecordingEvent::Snapshot {
            time,
            cols: g.meta.cols,
            rows: g.meta.rows,
            data: B64.encode(&g.recent_output_tail),
        };
        let line = format!("{}\n", serde_json::to_string(&snap)?);
        g.data_file.write_all(line.as_bytes())?;
        g.offset += line.len();
        g.bytes_since_keyframe = 0;
        g.last_keyframe_time = time;

        let idx = RecordingIndexEntry::Keyframe {
            time,
            offset,
            cols: g.meta.cols,
            rows: g.meta.rows,
        };
        let idx_line = format!("{}\n", serde_json::to_string(&idx)?);
        g.index_file.write_all(idx_line.as_bytes())?;
        Ok(())
    }

    pub fn finalize(&self) -> Result<SessionRecordingMeta, AuditError> {
        let mut g = self.inner.lock().map_err(|_| AuditError::LockPoisoned)?;
        let time = g.started_instant.elapsed().as_secs_f64();
        g.meta.duration_secs = g.meta.duration_secs.max(time);
        g.meta.ended_at_ms = Some(Utc::now().timestamp_millis());

        let end = RecordingIndexEntry::End {
            time: g.meta.duration_secs,
            frames: g.meta.frame_count,
            bytes: g.meta.bytes_total,
        };
        let end_line = format!("{}\n", serde_json::to_string(&end)?);
        g.index_file.write_all(end_line.as_bytes())?;
        let _ = g.data_file.flush();
        let _ = g.index_file.flush();

        let meta_bytes = serde_json::to_vec_pretty(&g.meta)?;
        fs::write(self.dir.join("meta.json"), meta_bytes)?;
        Ok(g.meta.clone())
    }
}

pub fn list_recordings(base_dir: &Path) -> Vec<SessionRecordingMeta> {
    let Ok(entries) = fs::read_dir(base_dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let meta_path = entry.path().join("meta.json");
        if let Ok(raw) = fs::read_to_string(meta_path) {
            if let Ok(meta) = serde_json::from_str::<SessionRecordingMeta>(&raw) {
                out.push(meta);
            }
        }
    }
    out.sort_by_key(|b| std::cmp::Reverse(b.started_at_ms));
    out
}

pub fn load_recording(base_dir: &Path, recording_id: &str) -> Result<RecordingPlayback, AuditError> {
    let safe_id = recording_id.trim();
    if safe_id.contains('/') || safe_id.contains('\\') || safe_id.contains("..") {
        return Err(AuditError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "invalid recording id",
        )));
    }
    let dir = base_dir.join(safe_id);
    let meta: SessionRecordingMeta = serde_json::from_str(&fs::read_to_string(dir.join("meta.json"))?)?;
    let mut events = Vec::new();
    let data_reader = BufReader::new(File::open(dir.join("data.ndjson"))?);
    for line in data_reader.lines().map_while(Result::ok) {
        if !line.trim().is_empty() {
            if let Ok(ev) = serde_json::from_str::<RecordingEvent>(&line) {
                events.push(ev);
            }
        }
    }
    let mut index = Vec::new();
    if let Ok(idx_file) = File::open(dir.join("index.ndjson")) {
        for line in BufReader::new(idx_file).lines().map_while(Result::ok) {
            if !line.trim().is_empty() {
                if let Ok(entry) = serde_json::from_str::<RecordingIndexEntry>(&line) {
                    index.push(entry);
                }
            }
        }
    }
    Ok(RecordingPlayback { meta, events, index })
}

pub fn export_asciicast_v2(playback: &RecordingPlayback) -> Result<String, AuditError> {
    let header = serde_json::json!({
        "version": 2,
        "width": playback.meta.cols,
        "height": playback.meta.rows,
        "timestamp": playback.meta.started_at_ms / 1000,
        "title": format!("{} ({})", playback.meta.host_name, playback.meta.session_id),
    });
    let mut out = format!("{}\n", serde_json::to_string(&header)?);
    for ev in &playback.events {
        match ev {
            RecordingEvent::Data { time, stream, data } => {
                let code = if stream == "input" { "i" } else { "o" };
                let bytes = B64.decode(data.as_bytes()).unwrap_or_default();
                let text = String::from_utf8_lossy(&bytes).into_owned();
                let row = serde_json::json!([time, code, text]);
                out.push_str(&serde_json::to_string(&row)?);
                out.push('\n');
            }
            RecordingEvent::Resize { time, cols, rows } => {
                let row = serde_json::json!([time, "r", format!("{cols}x{rows}")]);
                out.push_str(&serde_json::to_string(&row)?);
                out.push('\n');
            }
            RecordingEvent::Snapshot { .. } => {}
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_replays_indexes_and_exports_asciicast_v2() {
        let dir = std::env::temp_dir().join(format!("mateone_rec_{}", Uuid::new_v4().simple()));
        let rec = TerminalRecorder::start(&dir, "pty_9", "host_9", "db-node", 100, 30).unwrap();
        let rec_id = rec.recording_id();
        rec.record_data("output", b"hello ").unwrap();
        rec.record_data("output", b"world\r\n").unwrap();
        rec.record_resize(120, 40).unwrap();
        let meta = rec.finalize().unwrap();
        assert_eq!(meta.frame_count, 2);

        let listed = list_recordings(&dir);
        assert_eq!(listed.len(), 1);
        let playback = load_recording(&dir, &rec_id).unwrap();
        assert!(playback.events.len() >= 3);
        assert!(playback.index.len() >= 2);
        let cast = export_asciicast_v2(&playback).unwrap();
        assert!(cast.contains("\"version\":2"));
        assert!(cast.contains("hello "));
        let _ = fs::remove_dir_all(&dir);
    }
}

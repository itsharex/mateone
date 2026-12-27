use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::ledger::AuditError;

const MAX_KEYFRAME_INTERVAL_SECS: f64 = 10.0;
const MAX_KEYFRAME_INTERVAL_BYTES: usize = 256 * 1024;
const RECORDER_BUF_CAPACITY: usize = 16 * 1024;
const RECENT_TAIL_CAP: usize = 8192;
const ASYNC_SINK_QUEUE_CAP: usize = 256;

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
    data_file: BufWriter<File>,
    index_file: BufWriter<File>,
    offset: usize,
    bytes_since_keyframe: usize,
    last_keyframe_time: f64,
    started_instant: Instant,
    recent_output_tail: VecDeque<u8>,
    finalized: bool,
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

        let data_file = BufWriter::with_capacity(
            RECORDER_BUF_CAPACITY,
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(dir.join("data.ndjson"))?,
        );
        let index_file = BufWriter::with_capacity(
            RECORDER_BUF_CAPACITY,
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(dir.join("index.ndjson"))?,
        );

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
                recent_output_tail: VecDeque::with_capacity(RECENT_TAIL_CAP),
                finalized: false,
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
            if raw_bytes.len() >= RECENT_TAIL_CAP {
                g.recent_output_tail.clear();
                g.recent_output_tail
                    .extend(&raw_bytes[raw_bytes.len() - RECENT_TAIL_CAP..]);
            } else {
                let overflow = (g.recent_output_tail.len() + raw_bytes.len())
                    .saturating_sub(RECENT_TAIL_CAP);
                for _ in 0..overflow {
                    g.recent_output_tail.pop_front();
                }
                g.recent_output_tail.extend(raw_bytes);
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
        let (a, b) = g.recent_output_tail.as_slices();
        let mut tail = Vec::with_capacity(a.len() + b.len());
        tail.extend_from_slice(a);
        tail.extend_from_slice(b);
        let snap = RecordingEvent::Snapshot {
            time,
            cols: g.meta.cols,
            rows: g.meta.rows,
            data: B64.encode(&tail),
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
        let _ = g.data_file.flush();
        let _ = g.index_file.flush();
        Ok(())
    }

    pub fn finalize(&self) -> Result<SessionRecordingMeta, AuditError> {
        let mut g = self.inner.lock().map_err(|_| AuditError::LockPoisoned)?;
        if g.finalized {
            return Ok(g.meta.clone());
        }
        g.finalized = true;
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

enum RecorderOp {
    Data { stream: String, bytes: Vec<u8> },
    Resize { cols: u16, rows: u16 },
    Finalize(SyncSender<()>),
}

/// Non-blocking recording handle that moves all NDJSON/JSON disk I/O off the PTY async hot path.
/// Dropping the sink automatically sends a finalize signal to the dedicated writer thread.
#[derive(Clone)]
pub struct AsyncRecordingSink {
    tx: SyncSender<RecorderOp>,
    dropped: Arc<AtomicU64>,
    finalized: Arc<AtomicBool>,
    recording_id: String,
    worker: Arc<Mutex<Option<JoinHandle<()>>>>,
}

impl AsyncRecordingSink {
    pub fn start(
        base_dir: &Path,
        session_id: &str,
        host_id: &str,
        host_name: &str,
        cols: u16,
        rows: u16,
    ) -> Result<Self, AuditError> {
        let recorder = TerminalRecorder::start(base_dir, session_id, host_id, host_name, cols, rows)?;
        Ok(Self::from_recorder(recorder))
    }

    pub fn from_recorder(recorder: TerminalRecorder) -> Self {
        let recording_id = recorder.recording_id();
        let (tx, rx) = mpsc::sync_channel::<RecorderOp>(ASYNC_SINK_QUEUE_CAP);
        let dropped = Arc::new(AtomicU64::new(0));
        let finalized = Arc::new(AtomicBool::new(false));
        let worker = std::thread::Builder::new()
            .name("ssh-rec-io".to_string())
            .spawn(move || {
                while let Ok(op) = rx.recv() {
                    match op {
                        RecorderOp::Data { stream, bytes } => {
                            let _ = recorder.record_data(&stream, &bytes);
                        }
                        RecorderOp::Resize { cols, rows } => {
                            let _ = recorder.record_resize(cols, rows);
                        }
                        RecorderOp::Finalize(done_tx) => {
                            let _ = recorder.finalize();
                            let _ = done_tx.send(());
                            return;
                        }
                    }
                }
                let _ = recorder.finalize();
            })
            .ok();
        Self {
            tx,
            dropped,
            finalized,
            recording_id,
            worker: Arc::new(Mutex::new(worker)),
        }
    }

    pub fn recording_id(&self) -> &str {
        &self.recording_id
    }

    pub fn dropped_ops(&self) -> u64 {
        self.dropped.load(Ordering::Relaxed)
    }

    pub fn try_record_data(&self, stream: &str, bytes: Vec<u8>) {
        if self.finalized.load(Ordering::Relaxed) {
            return;
        }
        if self
            .tx
            .try_send(RecorderOp::Data {
                stream: stream.to_string(),
                bytes,
            })
            .is_err()
        {
            self.dropped.fetch_add(1, Ordering::Relaxed);
        }
    }

    pub fn try_record_resize(&self, cols: u16, rows: u16) {
        if self.finalized.load(Ordering::Relaxed) {
            return;
        }
        if self.tx.try_send(RecorderOp::Resize { cols, rows }).is_err() {
            self.dropped.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Signals finalize and waits up to `timeout` for trailing frames to flush.
    pub fn finalize_wait(&self, timeout: Duration) {
        if self.finalized.swap(true, Ordering::AcqRel) {
            return;
        }
        let (done_tx, done_rx) = mpsc::sync_channel::<()>(1);
        let deadline = Instant::now() + timeout;
        let mut pending = Some(RecorderOp::Finalize(done_tx));
        while let Some(op) = pending.take() {
            match self.tx.try_send(op) {
                Ok(()) => break,
                Err(mpsc::TrySendError::Disconnected(_)) => break,
                Err(mpsc::TrySendError::Full(returned)) => {
                    if Instant::now() >= deadline {
                        break;
                    }
                    pending = Some(returned);
                    std::thread::sleep(Duration::from_millis(5));
                }
            }
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if !remaining.is_zero() {
            let _ = done_rx.recv_timeout(remaining);
        }
        if let Ok(mut guard) = self.worker.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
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

    #[test]
    fn async_recording_sink_handles_2000_frame_burst_and_finalizes() {
        let dir = std::env::temp_dir().join(format!("mateone_arec_{}", Uuid::new_v4().simple()));
        let sink = AsyncRecordingSink::start(&dir, "pty_burst", "host_b", "burst-node", 100, 30)
            .unwrap();
        let rec_id = sink.recording_id().to_string();
        for i in 0..2000 {
            sink.try_record_data("stdout", format!("line-{i}\r\n").into_bytes());
        }
        sink.try_record_resize(120, 40);
        sink.finalize_wait(Duration::from_secs(5));

        let pb = load_recording(&dir, &rec_id).unwrap();
        assert!(pb.meta.ended_at_ms.is_some());
        assert!(pb.meta.frame_count > 0);
        let _ = fs::remove_dir_all(&dir);
    }
}

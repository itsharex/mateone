use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use russh::ChannelMsg;
use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, watch, RwLock};
use uuid::Uuid;

use crate::error::SshError;
use crate::pool::SshConnectionPool;

pub const DEFAULT_MICRO_BATCH_MS: u64 = 12;
pub const MIN_MICRO_BATCH_MS: u64 = 8;
pub const MAX_MICRO_BATCH_MS: u64 = 16;
pub const MAX_BATCH_BYTES: usize = 16 * 1024;
const PTY_CONTROL_QUEUE_CAP: usize = 256;
const PTY_OUTPUT_QUEUE_CAP: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyStreamBatch {
    pub session_id: String,
    pub seq: u64,
    pub stream: String,
    pub data_base64: String,
    pub timestamp_ms: i64,
    #[serde(default)]
    pub dropped_chunks: u64,
}

#[derive(Debug, Clone)]
pub enum PtyInput {
    Data(Vec<u8>),
    Resize { cols: u16, rows: u16 },
    Close,
}

/// Coalesces high-frequency PTY byte chunks within an 8..=16ms window (or up to `max_bytes`).
pub struct MicroBatcher {
    session_id: String,
    stream: String,
    window: Duration,
    max_bytes: usize,
    buf: Vec<u8>,
    first_push_at: Option<Instant>,
    seq: u64,
}

impl MicroBatcher {
    pub fn new(session_id: String, stream: &str, window_ms: u64, max_bytes: usize) -> Self {
        let clamped_ms = window_ms.clamp(MIN_MICRO_BATCH_MS, MAX_MICRO_BATCH_MS);
        Self {
            session_id,
            stream: stream.to_string(),
            window: Duration::from_millis(clamped_ms),
            max_bytes: max_bytes.max(1024),
            buf: Vec::with_capacity(4096),
            first_push_at: None,
            seq: 0,
        }
    }

    /// Pushes bytes and returns completed batches immediately when `max_bytes` is reached.
    pub fn push(&mut self, data: &[u8], dropped_chunks: u64) -> Vec<PtyStreamBatch> {
        let mut out = Vec::new();
        let mut offset = 0usize;
        while offset < data.len() {
            if self.first_push_at.is_none() {
                self.first_push_at = Some(Instant::now());
            }
            let space = self.max_bytes.saturating_sub(self.buf.len());
            let take = space.min(data.len() - offset);
            self.buf.extend_from_slice(&data[offset..offset + take]);
            offset += take;
            if self.buf.len() >= self.max_bytes {
                if let Some(batch) = self.flush(dropped_chunks) {
                    out.push(batch);
                }
            }
        }
        out
    }

    pub fn flush_if_due(&mut self, dropped_chunks: u64) -> Option<PtyStreamBatch> {
        let started = self.first_push_at?;
        if started.elapsed() >= self.window {
            self.flush(dropped_chunks)
        } else {
            None
        }
    }

    pub fn flush(&mut self, dropped_chunks: u64) -> Option<PtyStreamBatch> {
        if self.buf.is_empty() {
            self.first_push_at = None;
            return None;
        }
        self.seq = self.seq.saturating_add(1);
        let data_base64 = B64.encode(&self.buf);
        self.buf.clear();
        if self.buf.capacity() > MAX_BATCH_BYTES.saturating_mul(4) {
            self.buf.shrink_to(MAX_BATCH_BYTES);
        }
        self.first_push_at = None;
        Some(PtyStreamBatch {
            session_id: self.session_id.clone(),
            seq: self.seq,
            stream: self.stream.clone(),
            data_base64,
            timestamp_ms: Utc::now().timestamp_millis(),
            dropped_chunks,
        })
    }

    pub fn pending_len(&self) -> usize {
        self.buf.len()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySessionMeta {
    pub session_id: String,
    pub host_id: String,
    pub cols: u16,
    pub rows: u16,
    pub term_type: String,
    pub created_at_ms: i64,
}

struct ActivePtySession {
    meta: PtySessionMeta,
    tx_in: mpsc::Sender<PtyInput>,
    tx_stop: watch::Sender<bool>,
}

fn emit_batch(
    tx: &mpsc::Sender<PtyStreamBatch>,
    batch: PtyStreamBatch,
    dropped: &AtomicU64,
) {
    if tx.try_send(batch).is_err() {
        dropped.fetch_add(1, Ordering::Relaxed);
    }
}

pub struct PtySessionManager {
    sessions: Arc<RwLock<HashMap<String, ActivePtySession>>>,
    batch_window_ms: u64,
}

impl Default for PtySessionManager {
    fn default() -> Self {
        Self::new(DEFAULT_MICRO_BATCH_MS)
    }
}

impl PtySessionManager {
    pub fn new(batch_window_ms: u64) -> Self {
        Self {
            sessions: Arc::new(RwLock::new(HashMap::new())),
            batch_window_ms: batch_window_ms.clamp(MIN_MICRO_BATCH_MS, MAX_MICRO_BATCH_MS),
        }
    }

    pub async fn list_sessions(&self) -> Vec<PtySessionMeta> {
        self.sessions
            .read()
            .await
            .values()
            .map(|s| s.meta.clone())
            .collect()
    }

    pub async fn open_ssh_pty(
        &self,
        pool: &SshConnectionPool,
        host_id: &str,
        cols: u16,
        rows: u16,
        term_type: &str,
    ) -> Result<(PtySessionMeta, mpsc::Receiver<PtyStreamBatch>), SshError> {
        let conn = pool
            .get(host_id)
            .await
            .ok_or_else(|| SshError::ConnectionFailed(format!("host {host_id} is not connected")))?;
        let mut channel = conn.open_session_channel().await?;
        let term = if term_type.trim().is_empty() {
            "xterm-256color"
        } else {
            term_type.trim()
        };
        let safe_cols = cols.clamp(20, 500);
        let safe_rows = rows.clamp(5, 200);
        channel
            .request_pty(true, term, safe_cols as u32, safe_rows as u32, 0, 0, &[])
            .await
            .map_err(|e| SshError::ConnectionFailed(format!("request_pty failed: {e}")))?;
        channel
            .request_shell(true)
            .await
            .map_err(|e| SshError::ConnectionFailed(format!("request_shell failed: {e}")))?;

        let session_id = format!("pty_{}", &Uuid::new_v4().simple().to_string()[..12]);
        let meta = PtySessionMeta {
            session_id: session_id.clone(),
            host_id: host_id.to_string(),
            cols: safe_cols,
            rows: safe_rows,
            term_type: term.to_string(),
            created_at_ms: Utc::now().timestamp_millis(),
        };

        let (tx_in, mut rx_in) = mpsc::channel::<PtyInput>(PTY_CONTROL_QUEUE_CAP);
        let (tx_out, rx_out) = mpsc::channel::<PtyStreamBatch>(PTY_OUTPUT_QUEUE_CAP);
        let (tx_stop, mut rx_stop) = watch::channel(false);
        let batch_ms = self.batch_window_ms;
        let sid = session_id.clone();
        let cleanup_sid = session_id.clone();
        let sessions_ref = Arc::clone(&self.sessions);

        self.sessions.write().await.insert(
            session_id,
            ActivePtySession {
                meta: meta.clone(),
                tx_in,
                tx_stop,
            },
        );

        tokio::spawn(async move {
            let mut batcher = MicroBatcher::new(sid, "stdout", batch_ms, MAX_BATCH_BYTES);
            let dropped = AtomicU64::new(0);
            let mut ticker = tokio::time::interval(Duration::from_millis(batch_ms));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

            loop {
                if tx_out.is_closed() {
                    break;
                }
                tokio::select! {
                    msg = channel.wait() => {
                        match msg {
                            Some(ChannelMsg::Data { data }) => {
                                let d = dropped.load(Ordering::Relaxed);
                                for b in batcher.push(data.as_ref(), d) {
                                    emit_batch(&tx_out, b, &dropped);
                                }
                            }
                            Some(ChannelMsg::ExtendedData { data, ext: 1 }) => {
                                let d = dropped.load(Ordering::Relaxed);
                                for b in batcher.push(data.as_ref(), d) {
                                    emit_batch(&tx_out, b, &dropped);
                                }
                            }
                            Some(ChannelMsg::Eof) | None => break,
                            _ => {}
                        }
                    }
                    inp = rx_in.recv() => {
                        match inp {
                            Some(PtyInput::Data(bytes)) => {
                                let _ = channel.data(&bytes[..]).await;
                            }
                            Some(PtyInput::Resize { cols, rows }) => {
                                let _ = channel.window_change(cols as u32, rows as u32, 0, 0).await;
                            }
                            Some(PtyInput::Close) | None => break,
                        }
                    }
                    _ = ticker.tick() => {
                        let d = dropped.load(Ordering::Relaxed);
                        if let Some(b) = batcher.flush_if_due(d) {
                            emit_batch(&tx_out, b, &dropped);
                        }
                    }
                    _ = rx_stop.changed() => break,
                }
            }

            let d = dropped.load(Ordering::Relaxed);
            if let Some(last) = batcher.flush(d) {
                emit_batch(&tx_out, last, &dropped);
            }
            let _ = channel.close().await;
            sessions_ref.write().await.remove(&cleanup_sid);
        });

        Ok((meta, rx_out))
    }

    /// Registers a synthetic echo/loopback session for deterministic UI and load testing
    /// when no remote SSH server is attached.
    pub async fn open_loopback_session(
        &self,
        host_id: &str,
        cols: u16,
        rows: u16,
    ) -> (PtySessionMeta, mpsc::Receiver<PtyStreamBatch>) {
        let session_id = format!("pty_{}", &Uuid::new_v4().simple().to_string()[..12]);
        let meta = PtySessionMeta {
            session_id: session_id.clone(),
            host_id: host_id.to_string(),
            cols: cols.clamp(20, 500),
            rows: rows.clamp(5, 200),
            term_type: "xterm-256color".to_string(),
            created_at_ms: Utc::now().timestamp_millis(),
        };
        let (tx_in, mut rx_in) = mpsc::channel::<PtyInput>(PTY_CONTROL_QUEUE_CAP);
        let (tx_out, rx_out) = mpsc::channel::<PtyStreamBatch>(PTY_OUTPUT_QUEUE_CAP);
        let (tx_stop, mut rx_stop) = watch::channel(false);
        let batch_ms = self.batch_window_ms;
        let sid = session_id.clone();
        let cleanup_sid = session_id.clone();
        let sessions_ref = Arc::clone(&self.sessions);

        self.sessions.write().await.insert(
            session_id,
            ActivePtySession {
                meta: meta.clone(),
                tx_in,
                tx_stop,
            },
        );

        tokio::spawn(async move {
            let mut batcher = MicroBatcher::new(sid, "stdout", batch_ms, MAX_BATCH_BYTES);
            let dropped = AtomicU64::new(0);
            let banner = b"MateOne SSH Workbench (local loopback preview ready)\r\n$ ";
            for b in batcher.push(banner, 0) {
                emit_batch(&tx_out, b, &dropped);
            }
            if let Some(first) = batcher.flush(0) {
                emit_batch(&tx_out, first, &dropped);
            }
            let mut ticker = tokio::time::interval(Duration::from_millis(batch_ms));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                if tx_out.is_closed() {
                    break;
                }
                tokio::select! {
                    inp = rx_in.recv() => {
                        match inp {
                            Some(PtyInput::Data(bytes)) => {
                                for b in batcher.push(&bytes, dropped.load(Ordering::Relaxed)) {
                                    emit_batch(&tx_out, b, &dropped);
                                }
                            }
                            Some(PtyInput::Resize { cols, rows }) => {
                                let msg = format!("\r\n[resized {cols}x{rows}]\r\n$ ");
                                for b in batcher.push(msg.as_bytes(), dropped.load(Ordering::Relaxed)) {
                                    emit_batch(&tx_out, b, &dropped);
                                }
                            }
                            Some(PtyInput::Close) | None => break,
                        }
                    }
                    _ = ticker.tick() => {
                        if let Some(b) = batcher.flush_if_due(dropped.load(Ordering::Relaxed)) {
                            emit_batch(&tx_out, b, &dropped);
                        }
                    }
                    _ = rx_stop.changed() => break,
                }
            }
            if let Some(last) = batcher.flush(dropped.load(Ordering::Relaxed)) {
                emit_batch(&tx_out, last, &dropped);
            }
            sessions_ref.write().await.remove(&cleanup_sid);
        });

        (meta, rx_out)
    }

    pub async fn write(&self, session_id: &str, data: Vec<u8>) -> Result<(), SshError> {
        let tx = self
            .sessions
            .read()
            .await
            .get(session_id)
            .map(|s| s.tx_in.clone())
            .ok_or_else(|| SshError::SessionNotFound(session_id.to_string()))?;
        match tokio::time::timeout(Duration::from_millis(250), tx.send(PtyInput::Data(data))).await {
            Ok(Ok(())) => Ok(()),
            Ok(Err(_)) => Err(SshError::SessionNotFound(session_id.to_string())),
            Err(_) => Err(SshError::ConnectionFailed(
                "PTY input queue backpressure timeout".to_string(),
            )),
        }
    }

    pub async fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), SshError> {
        let (tx, safe_cols, safe_rows) = {
            let mut guard = self.sessions.write().await;
            let sess = guard
                .get_mut(session_id)
                .ok_or_else(|| SshError::SessionNotFound(session_id.to_string()))?;
            sess.meta.cols = cols.clamp(20, 500);
            sess.meta.rows = rows.clamp(5, 200);
            (sess.tx_in.clone(), sess.meta.cols, sess.meta.rows)
        };
        let ev = PtyInput::Resize {
            cols: safe_cols,
            rows: safe_rows,
        };
        match tx.try_send(ev) {
            Ok(()) => Ok(()),
            Err(mpsc::error::TrySendError::Closed(_)) => {
                Err(SshError::SessionNotFound(session_id.to_string()))
            }
            Err(mpsc::error::TrySendError::Full(ev)) => {
                match tokio::time::timeout(Duration::from_millis(100), tx.send(ev)).await {
                    Ok(Ok(())) => Ok(()),
                    Ok(Err(_)) => Err(SshError::SessionNotFound(session_id.to_string())),
                    Err(_) => Ok(()),
                }
            }
        }
    }

    pub async fn close(&self, session_id: &str) -> bool {
        let removed = self.sessions.write().await.remove(session_id);
        if let Some(sess) = removed {
            let _ = sess.tx_in.try_send(PtyInput::Close);
            let _ = sess.tx_stop.send(true);
            return true;
        }
        false
    }

    pub async fn close_all(&self) {
        let all: Vec<ActivePtySession> = {
            let mut guard = self.sessions.write().await;
            guard.drain().map(|(_, v)| v).collect()
        };
        for sess in all {
            let _ = sess.tx_in.try_send(PtyInput::Close);
            let _ = sess.tx_stop.send(true);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn micro_batcher_coalesces_and_caps_chunks() {
        let mut batcher = MicroBatcher::new("pty_1".into(), "stdout", 12, 1024);
        assert!(batcher.push(b"hello ", 0).is_empty());
        assert!(batcher.push(b"world", 0).is_empty());
        assert_eq!(batcher.pending_len(), 11);

        let flushed = batcher.flush(0).unwrap();
        assert_eq!(flushed.seq, 1);
        let decoded = B64.decode(flushed.data_base64.as_bytes()).unwrap();
        assert_eq!(decoded, b"hello world");

        // Burst > max_bytes emits bounded batches immediately.
        let big = vec![b'A'; 2500];
        let batches = batcher.push(&big, 3);
        assert_eq!(batches.len(), 2);
        assert_eq!(batches[0].dropped_chunks, 3);
        assert_eq!(batcher.pending_len(), 452);
    }

    #[tokio::test]
    async fn loopback_pty_streams_resizes_and_closes_cleanly() {
        let mgr = PtySessionManager::new(10);
        let (meta, mut rx) = mgr.open_loopback_session("host_1", 80, 24).await;
        let first = rx.recv().await.unwrap();
        assert!(B64.decode(first.data_base64).unwrap().starts_with(b"MateOne"));

        mgr.write(&meta.session_id, b"ls\r\n".to_vec()).await.unwrap();
        mgr.resize(&meta.session_id, 120, 40).await.unwrap();
        let next = tokio::time::timeout(Duration::from_millis(200), rx.recv())
            .await
            .unwrap()
            .unwrap();
        let txt = String::from_utf8_lossy(&B64.decode(next.data_base64).unwrap()).into_owned();
        assert!(txt.contains("ls") || txt.contains("120x40"));

        assert!(mgr.close(&meta.session_id).await);
        assert!(mgr.list_sessions().await.is_empty());
    }
}

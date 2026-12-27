import type { RecordingEvent } from './sshTypes';

export const MAX_PENDING_RENDER_BYTES = 512 * 1024;
export const MAX_BYTES_PER_FRAME = 64 * 1024;
export const MAX_RECONNECT_ATTEMPTS = 5;
export const LARGE_SFTP_FILE_BYTES = 512 * 1024;

/** Converts Uint8Array to base64 using 8 KiB chunks to avoid O(N^2) string concat churn. */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 8192;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

/** Normalizes Windows CRLF and bare LF pasted into POSIX terminals to CR so lines do not double-submit. */
export function normalizePasteText(text: string): string {
  return text.replace(/\r\n/g, '\r').replace(/\n/g, '\r');
}

/** Exponential backoff delay in ms for PTY reconnect attempts (1-indexed). */
export function computeReconnectDelayMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(8000, 1000 * 2 ** (safeAttempt - 1));
}

/**
 * Finds the latest snapshot event at or before `targetSec` so backward/jump seeks
 * restore from a keyframe instead of replaying from event 0.
 * Returns -1 when no snapshot precedes `targetSec`.
 */
export function findLatestSnapshotIndex(events: RecordingEvent[], targetSec: number): number {
  let latest = -1;
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    if (ev.time > targetSec) break;
    if (ev.type === 'snapshot') {
      latest = i;
    }
  }
  return latest;
}

/**
 * Determines whether seeking from `lastTime` to `targetTime` can proceed incrementally
 * or should jump via keyframe snapshot reset.
 */
export function shouldResetReplay(lastTime: number, targetTime: number): boolean {
  if (lastTime < 0) return true;
  if (targetTime < lastTime) return true;
  return targetTime - lastTime > 2.0;
}

/**
 * Enforces a bounded UTF-8/byte render queue for high-frequency PTY output.
 * Drops oldest chunks when total queued bytes exceed `maxBytes` and reports dropped count.
 */
export function trimPendingByteQueue(
  queue: Uint8Array[],
  totalBytes: number,
  maxBytes = MAX_PENDING_RENDER_BYTES,
): { totalBytes: number; droppedChunks: number } {
  let total = totalBytes;
  let droppedChunks = 0;
  while (total > maxBytes && queue.length > 1) {
    const removed = queue.shift();
    if (!removed) break;
    total -= removed.byteLength;
    droppedChunks += 1;
  }
  return { totalBytes: total, droppedChunks };
}

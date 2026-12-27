import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bytesToBase64,
  computeReconnectDelayMs,
  findLatestSnapshotIndex,
  normalizePasteText,
  shouldResetReplay,
  trimPendingByteQueue,
} from '../features/ssh/sshPerfUtils';
import { base64ToBytes, base64ToUtf8, sshTransport, utf8ToBase64 } from '../features/ssh/sshTransport';
import { detectClientShortcuts } from '../features/ssh/sshTypes';

describe('SSH Ops Workbench utilities & transport', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('roundtrips UTF-8 base64 across ASCII, Chinese, emoji, and ANSI escapes', () => {
    const samples = [
      'uname -a && uptime',
      '运维巡检：系统负载正常',
      'Deploy done ✅🚀',
      '\x1b[31mERROR:\x1b[0m permission denied\r\n',
    ];
    for (const s of samples) {
      expect(base64ToUtf8(utf8ToBase64(s))).toBe(s);
    }
  });

  it('detects platform shortcuts accurately for macOS vs Windows/Linux', () => {
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' },
    });
    const mac = detectClientShortcuts();
    expect(mac.copy).toBe('⌘C');
    expect(mac.paste).toBe('⌘V');
    expect(mac.search).toBe('⌘F');
    expect(mac.saveFile).toBe('⌘S');

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    });
    const win = detectClientShortcuts();
    expect(win.copy).toBe('Ctrl+Shift+C');
    expect(win.paste).toBe('Ctrl+Shift+V');
    expect(win.search).toBe('Ctrl+Shift+F');
    expect(win.saveFile).toBe('Ctrl+S');

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: origNav,
    });
  });

  it('routes sshTransport HTTP requests cleanly and propagates errors', async () => {
    const mockFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith('/v1/ssh/hosts') && !init?.method) {
        return new Response(JSON.stringify([{ id: 'h1', name: 'Prod' }]), { status: 200 });
      }
      if (target.endsWith('/v1/ssh/reviews') && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'r1', status: 'pending_review' }), { status: 201 });
      }
      if (target.endsWith('/v1/ssh/reviews/r1/decide') && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'r1', status: 'rejected' }), { status: 200 });
      }
      if (target.includes('/v1/ssh/audit?hostId=h1&riskLevel=high&search=sshd')) {
        return new Response(JSON.stringify([{ id: 'a1' }]), { status: 200 });
      }
      if (target.endsWith('/v1/ssh/recordings')) {
        return new Response(JSON.stringify([{ sessionId: 's1' }]), { status: 200 });
      }
      return new Response('boom', { status: 500 });
    });
    vi.stubGlobal('fetch', mockFetch);

    const hosts = await sshTransport.listHosts();
    expect(hosts[0].id).toBe('h1');

    const proposed = await sshTransport.proposeReview(['h1'], 'Stop sshd', 'systemctl stop sshd');
    expect(proposed.id).toBe('r1');
    const proposeCall = mockFetch.mock.calls.find((c) => String(c[0]).endsWith('/v1/ssh/reviews'));
    expect(proposeCall?.[1]?.method).toBe('POST');
    expect(JSON.parse(String(proposeCall?.[1]?.body))).toMatchObject({
      hostIds: ['h1'],
      title: 'Stop sshd',
      command: 'systemctl stop sshd',
    });

    const decided = await sshTransport.decideReview('r1', { action: 'reject', note: 'no' });
    expect(decided.status).toBe('rejected');

    const audits = await sshTransport.queryAudit({ hostId: 'h1', riskLevel: 'high', search: 'sshd' });
    expect(audits).toHaveLength(1);

    const recs = await sshTransport.listRecordings();
    expect(recs[0].sessionId).toBe('s1');

    await expect(sshTransport.deleteHost('missing')).rejects.toThrow(/boom/);
  });

  it('decodes split multi-byte UTF-8 sequences cleanly across batches', () => {
    const original = '运维监控正常✓';
    const raw = new TextEncoder().encode(original);
    // Split right inside a 3-byte Chinese character
    const partA = raw.subarray(0, 4);
    const partB = raw.subarray(4);
    const dec = new TextDecoder('utf-8', { fatal: false });
    const out =
      dec.decode(base64ToBytes(bytesToBase64(partA)), { stream: true }) +
      dec.decode(base64ToBytes(bytesToBase64(partB)), { stream: false });
    expect(out).toBe(original);
    expect(out).not.toContain('\uFFFD');
  });

  it('normalizes pasted CRLF/LF newlines and caps reconnect backoff', () => {
    expect(normalizePasteText('ls -la\r\npwd\nwhoami')).toBe('ls -la\rpwd\rwhoami');
    expect(computeReconnectDelayMs(1)).toBe(1000);
    expect(computeReconnectDelayMs(2)).toBe(2000);
    expect(computeReconnectDelayMs(4)).toBe(8000);
    expect(computeReconnectDelayMs(9)).toBe(8000);
  });

  it('supports O(1) incremental replay cursor checks and bounded render queues', () => {
    const events = [
      { type: 'data' as const, time: 0.1, data: 'a' },
      { type: 'snapshot' as const, time: 1.0, cols: 80, rows: 24, data: 's1' },
      { type: 'data' as const, time: 1.5, data: 'b' },
      { type: 'snapshot' as const, time: 3.0, cols: 100, rows: 30, data: 's2' },
    ];
    expect(findLatestSnapshotIndex(events, 0.5)).toBe(-1);
    expect(findLatestSnapshotIndex(events, 2.2)).toBe(1);
    expect(findLatestSnapshotIndex(events, 3.0)).toBe(3);

    expect(shouldResetReplay(-1, 0.1)).toBe(true);
    expect(shouldResetReplay(1.0, 1.2)).toBe(false);
    expect(shouldResetReplay(2.0, 1.0)).toBe(true);
    expect(shouldResetReplay(1.0, 4.0)).toBe(true);

    const queue = [new Uint8Array(60), new Uint8Array(60), new Uint8Array(40)];
    const res = trimPendingByteQueue(queue, 160, 100);
    expect(res.droppedChunks).toBe(1);
    expect(res.totalBytes).toBe(100);
    expect(queue).toHaveLength(2);
  });
});

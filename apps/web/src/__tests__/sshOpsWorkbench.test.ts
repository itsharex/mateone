import { afterEach, describe, expect, it, vi } from 'vitest';
import { base64ToUtf8, sshTransport, utf8ToBase64 } from '../features/ssh/sshTransport';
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
});

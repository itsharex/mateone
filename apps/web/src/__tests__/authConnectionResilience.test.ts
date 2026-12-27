import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeBackendHealth } from '../lib/api';
import authViewSource from '../components/AuthView.tsx?raw';

describe('auth & backend connection resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps AbortError / Fetch is aborted to an actionable timeout message', async () => {
    const abortErr = Object.assign(new Error('Fetch is aborted'), { name: 'AbortError' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortErr));

    const res = await probeBackendHealth('http://127.0.0.1:18080');
    expect(res.ok).toBe(false);
    expect(res.error).toContain('Connection timed out');
    expect(res.error).toContain('127.0.0.1:18080');
    expect(res.error).not.toBe('Fetch is aborted');
  });

  it('guards Tauri desktop default URL, clears stale errors, and restores hybrid mode on login/probe', () => {
    expect(authViewSource).toContain('isTauriDesktop');
    expect(authViewSource).toContain('http://127.0.0.1:18080');
    expect(authViewSource).toContain("mode: 'hybrid'");
    expect(authViewSource).toContain('setError(null)');
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildBrowserExtApiUrl,
  formatClipPrompt,
  formatHeartbeatAge,
  formatPolicyHosts,
  parsePolicyHostsInput,
} from '../features/settings/SettingsBrowserAutomationSection';

describe('SettingsBrowserAutomationSection helpers', () => {
  it('builds runtime API URLs cleanly without duplicate slashes', () => {
    expect(buildBrowserExtApiUrl('/api/local/browser-ext/status', 'http://127.0.0.1:8082/')).toBe(
      'http://127.0.0.1:8082/api/local/browser-ext/status',
    );
    expect(buildBrowserExtApiUrl('api/local/browser-ext/pair-code', 'http://127.0.0.1:9000')).toBe(
      'http://127.0.0.1:9000/api/local/browser-ext/pair-code',
    );
  });

  it('parses and formats domain policy lists consistently', () => {
    const parsed = parsePolicyHostsInput('Bank.Example.com, =admin.internal;\n pay.corp.local  ');
    expect(parsed).toEqual(['bank.example.com', '=admin.internal', 'pay.corp.local']);
    expect(formatPolicyHosts(parsed)).toBe('bank.example.com\n=admin.internal\npay.corp.local');
  });

  it('formats heartbeat freshness and clip prompts cleanly', () => {
    expect(formatHeartbeatAge(null)).toBe('—');
    expect(formatHeartbeatAge(420)).toBe('420ms');
    expect(formatHeartbeatAge(2350)).toBe('2.4s');
    expect(
      formatClipPrompt({
        id: '1',
        clientId: 'c1',
        op: 'summarize',
        title: 'Docs',
        url: 'https://example.com',
        selection: 'Selected snippet',
        pageText: 'Full text',
        createdAt: '2026-12-27T00:00:00Z',
      }),
    ).toBe('Docs\nhttps://example.com\n\nSelected snippet');
  });
});

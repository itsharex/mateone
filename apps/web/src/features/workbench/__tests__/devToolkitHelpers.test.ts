import { describe, expect, it } from 'vitest';
import appShellSrc from '../../../components/AppShell.tsx?raw';
import devToolkitSrc from '../DevToolkitModal.tsx?raw';
import {
  clampDragOffset,
  decodeBase64Utf8,
  decodeHexUtf8,
  decodeUrlSafe,
  encodeBase64UrlUtf8,
  encodeBase64Utf8,
  encodeHexUtf8,
  encodeUrlSafe,
  escapeJsonString,
  escapeUnicode,
  evaluateRegexMatches,
  parseTimestampOrDate,
  resolveNextEscapeAction,
  unescapeJsonString,
  unescapeUnicode,
} from '../devToolkitHelpers';

describe('devToolkitHelpers', () => {
  it('handles UTF-8 Base64, Base64URL, forgiving unpadded decode, and invalid errors', () => {
    const sample = '你好 MateOne 🚀';
    const b64 = encodeBase64Utf8(sample);
    expect(decodeBase64Utf8(b64)).toEqual({ ok: true, value: sample });

    const b64Url = encodeBase64UrlUtf8(sample);
    expect(b64Url).not.toMatch(/[+/=]/);
    expect(decodeBase64Utf8(b64Url)).toEqual({ ok: true, value: sample });

    expect(decodeBase64Utf8('!!!not-base64!!!').ok).toBe(false);
  });

  it('handles URL, Unicode, JSON string, and Hex codecs', () => {
    const urlEncoded = encodeUrlSafe('a=中文&b=1 2');
    expect(decodeUrlSafe(urlEncoded)).toEqual({ ok: true, value: 'a=中文&b=1 2' });
    expect(decodeUrlSafe('%E0%A4%A').ok).toBe(false);

    const uni = escapeUnicode('hi 中文');
    expect(uni).toBe('hi \\u4e2d\\u6587');
    expect(unescapeUnicode(uni)).toBe('hi 中文');

    const jsonEsc = escapeJsonString('line1\n"line2"');
    expect(unescapeJsonString(jsonEsc)).toEqual({ ok: true, value: 'line1\n"line2"' });

    const hex = encodeHexUtf8('Mate');
    expect(hex).toBe('4d617465');
    expect(decodeHexUtf8('0x4d 61 74 65')).toEqual({ ok: true, value: 'Mate' });
    expect(decodeHexUtf8('abc').ok).toBe(false);
  });

  it('parses timestamps (seconds & millis) and ISO/date strings bidirectionally', () => {
    const sec = parseTimestampOrDate('1798532811');
    expect(sec.ok).toBe(true);
    if (sec.ok) {
      expect(sec.detectedKind).toBe('seconds');
      expect(sec.millis).toBe(1798532811000);
      expect(sec.iso).toBe('2026-12-29T08:26:51.000Z');
    }

    const ms = parseTimestampOrDate('1798532811250');
    expect(ms.ok).toBe(true);
    if (ms.ok) {
      expect(ms.detectedKind).toBe('millis');
      expect(ms.seconds).toBe(1798532811);
    }

    const iso = parseTimestampOrDate('2026-12-29T08:26:51.000Z');
    expect(iso.ok).toBe(true);
    if (iso.ok) {
      expect(iso.detectedKind).toBe('date');
      expect(iso.seconds).toBe(1798532811);
    }

    expect(parseTimestampOrDate('not-a-date').ok).toBe(false);
  });

  it('evaluates regex matches, highlight segments, zero-length safety, and syntax errors', () => {
    const res = evaluateRegexMatches('([a-z_]+)=(\\d+)', 'gi', 'a=1 b=2');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.matches).toHaveLength(2);
      expect(res.matches[0]).toEqual({ index: 0, text: 'a=1', groups: ['a', '1'] });
      expect(res.segments).toEqual([
        { text: 'a=1', matched: true, matchIndex: 0 },
        { text: ' ', matched: false },
        { text: 'b=2', matched: true, matchIndex: 1 },
      ]);
    }

    const zeroLen = evaluateRegexMatches('(?=a)', 'g', 'aba', 10);
    expect(zeroLen.ok).toBe(true);
    if (zeroLen.ok) {
      expect(zeroLen.matches.length).toBeLessThanOrEqual(10);
    }

    expect(evaluateRegexMatches('[unclosed', 'g', 'abc').ok).toBe(false);
  });

  it('resolves Escape window transitions and clamps drag offsets', () => {
    expect(resolveNextEscapeAction('fullscreen')).toBe('restore-normal');
    expect(resolveNextEscapeAction('normal')).toBe('close');
    expect(resolveNextEscapeAction('minimized')).toBe('noop');

    expect(clampDragOffset(5000, -5000, 1200, 800)).toEqual({ x: 540, y: -320 });
    expect(clampDragOffset(12, -34, 1200, 800)).toEqual({ x: 12, y: -34 });
  });

  it('exposes minimize, fullscreen, restore, and close controls without invalid CSS tokens', () => {
    expect(devToolkitSrc).toContain('data-testid="dev-toolkit-minimize"');
    expect(devToolkitSrc).toContain('data-testid="dev-toolkit-fullscreen"');
    expect(devToolkitSrc).toContain('data-testid="dev-toolkit-close"');
    expect(devToolkitSrc).toContain('data-testid="dev-toolkit-restore"');
    expect(devToolkitSrc).toContain('absolute inset-0 z-30 flex flex-col overflow-hidden');
    expect(devToolkitSrc).toContain('getMainHeaderLeftPaddingClass');
    expect(devToolkitSrc).not.toContain('--mo-bg-app');

    expect(appShellSrc).toContain('className="relative flex min-w-0 flex-1 flex-col"');
    expect(appShellSrc).toContain('navigationKey={`${activeSection}:${activeSessionId ?? \'\'}`}');
    expect(appShellSrc).toContain('desktopSidebarCollapsed={desktopSidebarCollapsed}');
  });
});

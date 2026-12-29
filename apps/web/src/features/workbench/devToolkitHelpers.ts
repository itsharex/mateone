export type ToolkitWindowMode = 'normal' | 'fullscreen' | 'minimized';
export type ToolkitTab = 'jwt' | 'cron' | 'json' | 'regex' | 'codec' | 'ports';

export const DEV_TOOLKIT_PREFS_KEY = 'mateone.devToolkit.prefs.v1';

const VALID_TABS: ReadonlySet<string> = new Set([
  'jwt',
  'cron',
  'json',
  'regex',
  'codec',
  'ports',
]);

export interface DevToolkitPrefs {
  tab: ToolkitTab;
  lastExpandedMode: 'normal' | 'fullscreen';
}

export function getDefaultDevToolkitPrefs(): DevToolkitPrefs {
  return { tab: 'jwt', lastExpandedMode: 'normal' };
}

export function readDevToolkitPrefs(): DevToolkitPrefs {
  if (typeof window === 'undefined' || !window.localStorage) {
    return getDefaultDevToolkitPrefs();
  }
  try {
    const raw = window.localStorage.getItem(DEV_TOOLKIT_PREFS_KEY);
    if (!raw) return getDefaultDevToolkitPrefs();
    const parsed = JSON.parse(raw) as Partial<DevToolkitPrefs>;
    const tab =
      typeof parsed.tab === 'string' && VALID_TABS.has(parsed.tab)
        ? (parsed.tab as ToolkitTab)
        : 'jwt';
    const lastExpandedMode = parsed.lastExpandedMode === 'fullscreen' ? 'fullscreen' : 'normal';
    return { tab, lastExpandedMode };
  } catch {
    return getDefaultDevToolkitPrefs();
  }
}

export function writeDevToolkitPrefs(prefs: DevToolkitPrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(DEV_TOOLKIT_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}

export function clampDragOffset(
  dx: number,
  dy: number,
  viewportW: number,
  viewportH: number,
): { x: number; y: number } {
  const maxX = Math.max(80, Math.floor(viewportW * 0.45));
  const maxY = Math.max(60, Math.floor(viewportH * 0.4));
  return {
    x: Math.max(-maxX, Math.min(maxX, Math.round(dx))),
    y: Math.max(-maxY, Math.min(maxY, Math.round(dy))),
  };
}

export function resolveNextEscapeAction(
  mode: ToolkitWindowMode,
): 'restore-normal' | 'close' | 'noop' {
  if (mode === 'fullscreen') return 'restore-normal';
  if (mode === 'normal') return 'close';
  return 'noop';
}

export type CodecResult = { ok: true; value: string } | { ok: false; error: string };

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(normalizedB64: string): Uint8Array {
  const binary = atob(normalizedB64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeBase64Utf8(input: string): string {
  return bytesToBase64(new TextEncoder().encode(input));
}

export function encodeBase64UrlUtf8(input: string): string {
  return encodeBase64Utf8(input).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64Utf8(input: string): CodecResult {
  const cleaned = input.replace(/\s+/g, '');
  if (!cleaned) return { ok: true, value: '' };
  const std = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(std) || std.length % 4 === 1) {
    return { ok: false, error: 'Base64 格式无效（包含非法字符或长度不合法）' };
  }
  const padLen = (4 - (std.length % 4)) % 4;
  const padded = std + '='.repeat(padLen);
  try {
    const bytes = base64ToBytes(padded);
    return { ok: true, value: new TextDecoder('utf-8', { fatal: false }).decode(bytes) };
  } catch {
    return { ok: false, error: 'Base64 解码失败' };
  }
}

export function encodeUrlSafe(input: string): string {
  return encodeURIComponent(input);
}

export function decodeUrlSafe(input: string): CodecResult {
  try {
    return { ok: true, value: decodeURIComponent(input) };
  } catch {
    return { ok: false, error: 'URL 解码失败（包含无效 % 转义序列）' };
  }
}

export function escapeUnicode(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code > 0x7f) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else {
      out += input[i];
    }
  }
  return out;
}

export function unescapeUnicode(input: string): string {
  return input.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

export function escapeJsonString(input: string): string {
  return JSON.stringify(input);
}

export function unescapeJsonString(input: string): CodecResult {
  const trimmed = input.trim();
  const wrapped =
    trimmed.startsWith('"') && trimmed.endsWith('"')
      ? trimmed
      : `"${input.replace(/"/g, '\\"')}"`;
  try {
    const parsed = JSON.parse(wrapped);
    if (typeof parsed !== 'string') {
      return { ok: false, error: '输入不是有效的 JSON 字符串' };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, error: 'JSON 反转义失败（请检查转义符语法）' };
  }
}

export function encodeHexUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function decodeHexUtf8(input: string): CodecResult {
  const cleaned = input.replace(/\s+/g, '').replace(/^0x/i, '');
  if (!cleaned) return { ok: true, value: '' };
  if (cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    return { ok: false, error: 'Hex 格式无效（需为偶数位十六进制字符）' };
  }
  const bytes = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return { ok: true, value: new TextDecoder('utf-8', { fatal: false }).decode(bytes) };
}

export type TimestampParseResult =
  | {
      ok: true;
      seconds: number;
      millis: number;
      iso: string;
      local: string;
      detectedKind: 'seconds' | 'millis' | 'date';
    }
  | { ok: false; error: string };

export function parseTimestampOrDate(raw: string): TimestampParseResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: '请输入 Unix 时间戳（秒/毫秒）或日期字符串' };
  }

  let ms: number;
  let detectedKind: 'seconds' | 'millis' | 'date';

  if (/^-?\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num)) {
      return { ok: false, error: '时间戳超出有效数值范围' };
    }
    const digits = trimmed.startsWith('-') ? trimmed.slice(1).length : trimmed.length;
    if (digits <= 10) {
      ms = num * 1000;
      detectedKind = 'seconds';
    } else {
      ms = num;
      detectedKind = 'millis';
    }
  } else {
    const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(:\d{2})?/.test(trimmed)
      ? trimmed.replace(' ', 'T')
      : trimmed;
    const parsed = Date.parse(normalized);
    if (Number.isNaN(parsed)) {
      return { ok: false, error: '无法识别的时间戳或日期格式（示例：1798532811 或 2026-12-29T08:26:51Z）' };
    }
    ms = parsed;
    detectedKind = 'date';
  }

  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) {
    return { ok: false, error: '无效日期时间' };
  }

  return {
    ok: true,
    seconds: Math.floor(ms / 1000),
    millis: Math.trunc(ms),
    iso: d.toISOString(),
    local: d.toLocaleString(),
    detectedKind,
  };
}

export interface RegexMatchItem {
  index: number;
  text: string;
  groups: string[];
}

export interface RegexHighlightSegment {
  text: string;
  matched: boolean;
  matchIndex?: number;
}

export type RegexEvalResult =
  | { ok: true; matches: RegexMatchItem[]; segments: RegexHighlightSegment[]; truncated: boolean }
  | { ok: false; error: string };

export function evaluateRegexMatches(
  pattern: string,
  flags: string,
  text: string,
  maxMatches = 100,
): RegexEvalResult {
  if (!pattern) {
    return {
      ok: true,
      matches: [],
      segments: text ? [{ text, matched: false }] : [],
      truncated: false,
    };
  }
  const safeFlags = Array.from(new Set(flags.replace(/[^gimsuy]/g, '').split('')));
  if (!safeFlags.includes('g')) safeFlags.push('g');
  let re: RegExp;
  try {
    re = new RegExp(pattern, safeFlags.join(''));
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  const matches: RegexMatchItem[] = [];
  const segments: RegexHighlightSegment[] = [];
  let cursor = 0;
  let truncated = false;

  while (true) {
    const m = re.exec(text);
    if (!m) break;
    if (matches.length >= maxMatches) {
      truncated = true;
      break;
    }
    const start = m.index;
    const matchText = m[0];
    const end = start + matchText.length;

    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), matched: false });
    }
    if (matchText.length > 0) {
      segments.push({ text: matchText, matched: true, matchIndex: matches.length });
    }
    matches.push({
      index: start,
      text: matchText,
      groups: m.slice(1).map((g) => g ?? ''),
    });
    cursor = Math.max(cursor, end);

    if (matchText.length === 0) {
      if (re.lastIndex >= text.length) break;
      re.lastIndex += 1;
    }
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false });
  }

  return { ok: true, matches, segments, truncated };
}

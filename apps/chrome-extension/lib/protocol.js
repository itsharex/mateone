/**
 * Pure protocol and URL validation helpers for MateOne Browser Bridge.
 * Kept free of chrome.* globals so unit tests run directly in Node.
 */

export function isAllowedHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  return Boolean(parsed.hostname);
}

export function normalizeRuntimeUrl(rawInput) {
  const fallback = 'http://127.0.0.1:8082';
  if (typeof rawInput !== 'string' || !rawInput.trim()) return fallback;
  const trimmed = rawInput.trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid MateOne runtime URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Runtime URL must use http:// or https://');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Runtime URL must not contain embedded credentials');
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
  if (!isLoopback) {
    throw new Error('For security, MateOne Browser Bridge only connects to loopback hosts (127.0.0.1 / localhost).');
  }
  return `${parsed.protocol}//${parsed.host}`;
}

export function buildWsUrl(runtimeUrl) {
  const base = normalizeRuntimeUrl(runtimeUrl);
  const wsBase = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  return `${wsBase}/api/local/browser-ext/ws`;
}

export function stripUrlHash(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const idx = rawUrl.indexOf('#');
  return idx === -1 ? rawUrl : rawUrl.slice(0, idx);
}

export function isPageChanged(snapshotRecord, currentUrl, expectedSnapshotId) {
  if (!snapshotRecord) return false;
  if (expectedSnapshotId && snapshotRecord.snapshotId !== expectedSnapshotId) {
    return true;
  }
  if (!currentUrl || !snapshotRecord.urlNoHash) return false;
  return stripUrlHash(currentUrl) !== snapshotRecord.urlNoHash;
}

export function computeReconnectDelayMs(attempt) {
  const n = Math.max(0, Number.isFinite(attempt) ? Math.floor(attempt) : 0);
  const schedule = [1000, 2000, 4000, 8000, 15000];
  return schedule[Math.min(n, schedule.length - 1)];
}

export function detectBrowserFamily(userAgent = '') {
  const ua = String(userAgent).toLowerCase();
  if (ua.includes('edg/') || ua.includes('edgios') || ua.includes('edge/')) return 'edge';
  if (ua.includes('chrome/')) return 'chrome';
  return 'chromium';
}

export function redactSensitiveUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const sensitive = new Set([
    'token', 'code', 'secret', 'key', 'apikey', 'api_key', 'password', 'passwd', 'pwd',
    'auth', 'authorization', 'session', 'sessionid', 'sid', 'sig', 'signature', 'bearer',
    'access_token', 'refresh_token', 'id_token', 'otp', 'ticket',
  ]);
  const redactPart = (seg) =>
    seg
      .split('&')
      .map((pair) => {
        const idx = pair.indexOf('=');
        if (idx === -1) return pair;
        const k = pair.slice(0, idx);
        const v = pair.slice(idx + 1);
        return sensitive.has(k.trim().toLowerCase()) && v ? `${k}=[REDACTED]` : pair;
      })
      .join('&');

  const [noHash, hash] = rawUrl.split('#');
  const [base, query] = noHash.split('?');
  let out = base;
  if (query !== undefined) out += `?${redactPart(query)}`;
  if (hash !== undefined) out += `#${hash.includes('=') ? redactPart(hash) : hash}`;
  return out;
}

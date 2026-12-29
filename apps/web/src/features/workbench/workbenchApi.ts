import { getConnectionConfig } from '../../lib/connection';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

export interface ApiAssertionSpec {
  kind: 'status_equals' | 'max_latency_ms' | 'body_contains' | 'json_path_equals';
  target?: string;
  expected: string | number;
}

export interface ApiAssertionResult {
  kind: string;
  target?: string;
  expected: unknown;
  actual: unknown;
  passed: boolean;
}

export interface ApiSendPayload {
  method: HttpMethod | string;
  url: string;
  headers?: Record<string, string>;
  queryParams?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  envVars?: Record<string, string>;
  assertions?: ApiAssertionSpec[];
}

export interface ApiSendResponse {
  status: number;
  statusText: string;
  elapsedMs: number;
  sizeBytes: number;
  truncated?: boolean;
  headers: Record<string, string>;
  body: string;
  isJson: boolean;
  assertions: ApiAssertionResult[];
}

export interface SavedApiRequest {
  id: string;
  name: string;
  method: HttpMethod;
  url: string;
  headers: Record<string, string>;
  queryParams?: Record<string, string>;
  body: string;
  assertions: ApiAssertionSpec[];
}

export interface ApiEnvironment {
  id: string;
  name: string;
  vars: Record<string, string>;
}

export interface ApiHistoryEntry {
  id: string;
  tsMs: number;
  method: string;
  url: string;
  status: number;
  elapsedMs: number;
  sizeBytes: number;
  headers: Record<string, string>;
  assertionsPassed: number;
  assertionsTotal: number;
}

export interface ApiStudioState {
  collections: SavedApiRequest[];
  environments: ApiEnvironment[];
  history: ApiHistoryEntry[];
}

export interface DockerContainerRow {
  ID?: string;
  Names?: string;
  Image?: string;
  State?: string;
  Status?: string;
  Ports?: string;
}

export interface DockerImageRow {
  ID?: string;
  Repository?: string;
  Tag?: string;
  Size?: string;
}

export interface DockerComposeStackRow {
  Name?: string;
  Status?: string;
  ConfigFiles?: string;
}

export interface DockerOverviewResponse {
  available: boolean;
  reason?: string;
  containers: DockerContainerRow[];
  images: DockerImageRow[];
  composeStacks: DockerComposeStackRow[];
}

export interface K8sPodRow {
  name: string;
  namespace: string;
  phase: string;
  node: string;
  restarts: number;
}

export interface K8sDeploymentRow {
  name: string;
  namespace: string;
  desired: number;
  ready: number;
}

export interface K8sOverviewResponse {
  available: boolean;
  reason?: string;
  context: string | null;
  namespaces: string[];
  pods: K8sPodRow[];
  deployments: K8sDeploymentRow[];
}

export interface ListeningPortEntry {
  port: number;
  pid: number;
  processName: string;
  command: string;
  bindHost: string;
  connectHost: string;
  url: string;
  inWorkspace: boolean;
  attribution: string;
  isMateone: boolean;
}

export interface ListeningPortsResponse {
  platform: string;
  ports: ListeningPortEntry[];
  scannedAtMs: number;
}

export interface UnifiedLogEntry {
  ts?: string | null;
  level: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';
  raw: string;
  json?: Record<string, unknown> | null;
  traceId?: string | null;
}

export interface UnifiedLogsResponse {
  source: string;
  totalMatched: number;
  entries: UnifiedLogEntry[];
}

async function wbFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getConnectionConfig().localRuntimeUrl.replace(/\/+$/, '');
  const resp = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await resp.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!resp.ok) {
    const err =
      json && typeof json === 'object' && 'error' in json
        ? String((json as { error: unknown }).error)
        : `HTTP ${resp.status}`;
    throw new Error(err);
  }
  return json as T;
}

export const sendApiRequest = (payload: ApiSendPayload) =>
  wbFetch<ApiSendResponse>('/v1/workbench/api/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const parseCurlCommand = (curl: string) =>
  wbFetch<{ method: string; url: string; headers: Record<string, string>; body: string }>(
    '/v1/workbench/api/parse-curl',
    {
      method: 'POST',
      body: JSON.stringify({ curl }),
    },
  );

export const getApiStudioState = () => wbFetch<ApiStudioState>('/v1/workbench/api/state');

export const saveApiStudioState = (state: ApiStudioState) =>
  wbFetch<ApiStudioState>('/v1/workbench/api/state', {
    method: 'PUT',
    body: JSON.stringify(state),
  });

export const getDockerOverview = () =>
  wbFetch<DockerOverviewResponse>('/v1/workbench/containers/docker/overview');

export const runDockerAction = (
  containerId: string,
  action: 'start' | 'stop' | 'restart' | 'logs',
  tail = 200,
) =>
  wbFetch<{ ok: boolean; output: string; error?: string | null }>(
    '/v1/workbench/containers/docker/action',
    {
      method: 'POST',
      body: JSON.stringify({ containerId, action, tail }),
    },
  );

export const getK8sOverview = (namespace?: string) => {
  const qs = namespace && namespace !== 'all' ? `?namespace=${encodeURIComponent(namespace)}` : '';
  return wbFetch<K8sOverviewResponse>(`/v1/workbench/containers/k8s/overview${qs}`);
};

export const getK8sPodLogs = (namespace: string, pod: string, tail = 200) => {
  const qs = new URLSearchParams({ namespace, pod, tail: String(tail) });
  return wbFetch<{ ok: boolean; output: string }>(`/v1/workbench/containers/k8s/logs?${qs.toString()}`);
};

export const listListeningPorts = () => wbFetch<ListeningPortsResponse>('/v1/workbench/ports');

export const killListeningPort = (pid: number, port: number, confirmed: boolean) =>
  wbFetch<{ ok: boolean; pid: number; port: number; message: string }>('/v1/workbench/ports/kill', {
    method: 'POST',
    body: JSON.stringify({ pid, port, confirmed }),
  });

export const queryUnifiedLogs = (payload: {
  source: 'docker' | 'k8s' | 'db_audit' | 'file';
  target?: string;
  namespace?: string;
  level?: string;
  search?: string;
  traceId?: string;
  limit?: number;
}) =>
  wbFetch<UnifiedLogsResponse>('/v1/workbench/logs/query', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

// ==================== Pure Offline Workbench Helpers ====================

export function parseOpenApiSpecToRequests(jsonText: string): SavedApiRequest[] {
  const doc = JSON.parse(jsonText) as Record<string, unknown>;
  const paths = doc.paths;
  if (!paths || typeof paths !== 'object') {
    throw new Error('OpenAPI 文档缺少 paths 字段');
  }
  const servers = Array.isArray(doc.servers) ? doc.servers : [];
  const baseUrl =
    servers.length > 0 && servers[0] && typeof servers[0] === 'object' && 'url' in servers[0]
      ? String((servers[0] as { url: unknown }).url).replace(/\/+$/, '')
      : '{{BASE_URL}}';

  const methods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
  const out: SavedApiRequest[] = [];
  for (const [pathKey, pathObj] of Object.entries(paths as Record<string, unknown>)) {
    if (!pathObj || typeof pathObj !== 'object') continue;
    for (const [m, opRaw] of Object.entries(pathObj as Record<string, unknown>)) {
      if (!methods.has(m.toLowerCase())) continue;
      const op = (opRaw && typeof opRaw === 'object' ? opRaw : {}) as Record<string, unknown>;
      const method = m.toUpperCase() as HttpMethod;
      const summary =
        typeof op.summary === 'string' && op.summary.trim()
          ? op.summary.trim()
          : `${method} ${pathKey}`;
      const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
      out.push({
        id: `oa-${method}-${pathKey}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
        name: summary,
        method,
        url: `${baseUrl}${pathKey.startsWith('/') ? pathKey : `/${pathKey}`}`,
        headers: hasBody ? { 'Content-Type': 'application/json' } : {},
        body: hasBody ? '{}' : '',
        assertions: [{ kind: 'status_equals', expected: 200 }],
      });
    }
  }
  return out;
}

export interface HarCallItem {
  id: string;
  method: string;
  url: string;
  status: number;
  timeMs: number;
  reqHeaders: Record<string, string>;
  reqBody: string;
  resSize: number;
}

export function parseHarCapture(harText: string): HarCallItem[] {
  const parsed = JSON.parse(harText) as {
    log?: { entries?: Array<Record<string, unknown>> };
  };
  const entries = parsed?.log?.entries;
  if (!Array.isArray(entries)) {
    throw new Error('HAR 文件缺少 log.entries 数组');
  }
  return entries.map((entry, idx) => {
    const req = (entry.request ?? {}) as Record<string, unknown>;
    const res = (entry.response ?? {}) as Record<string, unknown>;
    const headersList = Array.isArray(req.headers) ? req.headers : [];
    const reqHeaders: Record<string, string> = {};
    for (const h of headersList) {
      if (h && typeof h === 'object' && 'name' in h && 'value' in h) {
        const name = String((h as { name: unknown }).name);
        if (!name.startsWith(':')) {
          reqHeaders[name] = String((h as { value: unknown }).value);
        }
      }
    }
    const postData = req.postData as { text?: unknown } | undefined;
    const content = res.content as { size?: unknown } | undefined;
    return {
      id: `har-${idx}`,
      method: String(req.method ?? 'GET').toUpperCase(),
      url: String(req.url ?? ''),
      status: Number(res.status ?? 0),
      timeMs: Math.round(Number(entry.time ?? 0)),
      reqHeaders,
      reqBody: typeof postData?.text === 'string' ? postData.text : '',
      resSize: Number(content?.size ?? 0),
    };
  });
}

export interface PrdAcceptanceItem {
  id: string;
  category: 'functional' | 'edge' | 'security' | 'performance';
  text: string;
  status: 'todo' | 'pass' | 'blocked';
}

export function extractPrdAcceptanceCriteria(prdText: string): PrdAcceptanceItem[] {
  const lines = prdText
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^([-*+]|\d+[.)]|\[[ xX]?\])\s*/, '').trim())
    .filter((l) => l.length >= 6 && !l.startsWith('#'));
  const unique = Array.from(new Set(lines)).slice(0, 40);
  return unique.map((text, idx) => {
    const lower = text.toLowerCase();
    let category: PrdAcceptanceItem['category'] = 'functional';
    if (/权限|鉴权|脱敏|安全|越权|xss|sql|auth|token|secret|csrf|encrypt/.test(lower)) {
      category = 'security';
    } else if (/耗时|延迟|并发|性能|qps|ms|秒内|timeout|latency|perf|load/.test(lower)) {
      category = 'performance';
    } else if (/空|异常|超时|失败|重试|边界|上限|超过|非法|error|empty|null|edge|fallback/.test(lower)) {
      category = 'edge';
    }
    return {
      id: `ac-${idx + 1}`,
      category,
      text,
      status: 'todo',
    };
  });
}

export interface DecodedJwtResult {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signature: string;
  expired: boolean | null;
  expiresAtIso: string | null;
  issuedAtIso: string | null;
}

function base64UrlDecode(seg: string): string {
  const normalized = seg.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  const bin = globalThis.atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function decodeJwtToken(token: string): DecodedJwtResult {
  const clean = token.trim().replace(/^Bearer\s+/i, '');
  const parts = clean.split('.');
  if (parts.length !== 3) {
    throw new Error('JWT 必须包含 3 段（header.payload.signature）');
  }
  const header = JSON.parse(base64UrlDecode(parts[0])) as Record<string, unknown>;
  const payload = JSON.parse(base64UrlDecode(parts[1])) as Record<string, unknown>;
  const exp = typeof payload.exp === 'number' ? payload.exp : null;
  const iat = typeof payload.iat === 'number' ? payload.iat : null;
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    header,
    payload,
    signature: parts[2],
    expired: exp !== null ? nowSec >= exp : null,
    expiresAtIso: exp !== null ? new Date(exp * 1000).toISOString() : null,
    issuedAtIso: iat !== null ? new Date(iat * 1000).toISOString() : null,
  };
}

function matchCronField(field: string, value: number, min: number, max: number): boolean {
  const trimmed = field.trim();
  if (trimmed === '*') return true;
  for (const part of trimmed.split(',')) {
    const p = part.trim();
    if (!p) continue;
    const [rangePart, stepPart] = p.split('/');
    const step = stepPart ? Number(stepPart) : 1;
    if (!Number.isFinite(step) || step <= 0) return false;
    if (rangePart === '*') {
      if ((value - min) % step === 0) return true;
    } else if (rangePart.includes('-')) {
      const [loS, hiS] = rangePart.split('-');
      const lo = Number(loS);
      const hi = Number(hiS);
      if (Number.isFinite(lo) && Number.isFinite(hi) && value >= Math.max(min, lo) && value <= Math.min(max, hi)) {
        if ((value - lo) % step === 0) return true;
      }
    } else {
      const exact = Number(rangePart);
      if (Number.isFinite(exact) && exact === value) return true;
    }
  }
  return false;
}

export function describeCronAndNextRuns(
  expr: string,
  now: Date = new Date(),
  count = 5,
): { valid: boolean; description: string; nextRuns: string[] } {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    return { valid: false, description: '请输入标准 5 段 Cron 表达式（分 时 日 月 周）', nextRuns: [] };
  }
  const [minF, hourF, domF, monF, dowF] = parts;
  const description = `分(${minF}) 时(${hourF}) 日(${domF}) 月(${monF}) 周(${dowF})`;
  const nextRuns: string[] = [];
  const cursor = new Date(now.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  const maxIter = 60 * 24 * 366;
  for (let i = 0; i < maxIter && nextRuns.length < count; i++) {
    const ok =
      matchCronField(minF, cursor.getMinutes(), 0, 59) &&
      matchCronField(hourF, cursor.getHours(), 0, 23) &&
      matchCronField(domF, cursor.getDate(), 1, 31) &&
      matchCronField(monF, cursor.getMonth() + 1, 1, 12) &&
      matchCronField(dowF, cursor.getDay(), 0, 6);
    if (ok) {
      nextRuns.push(cursor.toISOString());
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return { valid: nextRuns.length > 0, description, nextRuns };
}

export interface JsonDiffLine {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  before?: unknown;
  after?: unknown;
}

export function diffJsonObjects(a: unknown, b: unknown, prefix = '$'): JsonDiffLine[] {
  if (Object.is(a, b)) return [];
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return [{ path: prefix, kind: 'changed', before: a, after: b }];
  }
  const out: JsonDiffLine[] = [];
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) {
      return [{ path: prefix, kind: 'changed', before: a, after: b }];
    }
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i++) {
      if (i >= a.length) out.push({ path: `${prefix}[${i}]`, kind: 'added', after: b[i] });
      else if (i >= b.length) out.push({ path: `${prefix}[${i}]`, kind: 'removed', before: a[i] });
      else out.push(...diffJsonObjects(a[i], b[i], `${prefix}[${i}]`));
    }
    return out;
  }
  const oa = a as Record<string, unknown>;
  const ob = b as Record<string, unknown>;
  const keys = Array.from(new Set([...Object.keys(oa), ...Object.keys(ob)])).sort();
  for (const k of keys) {
    const nextPath = `${prefix}.${k}`;
    const hasA = Object.prototype.hasOwnProperty.call(oa, k);
    const hasB = Object.prototype.hasOwnProperty.call(ob, k);
    if (!hasA && hasB) out.push({ path: nextPath, kind: 'added', after: ob[k] });
    else if (hasA && !hasB) out.push({ path: nextPath, kind: 'removed', before: oa[k] });
    else out.push(...diffJsonObjects(oa[k], ob[k], nextPath));
  }
  return out;
}

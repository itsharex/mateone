import { getConnectionConfig } from '../../lib/connection';

export type ArtifactKind =
  | 'web'
  | 'react'
  | 'docs'
  | 'slides'
  | 'motion'
  | 'design'
  | 'sheets'
  | 'data'
  | 'whiteboard'
  | 'scene3d'
  | 'blender';

export interface ArtifactFileEntry {
  path: string;
  sizeBytes: number;
  sha256: string;
  contentType: string;
}

export interface ArtifactVersion {
  version: number;
  createdAtMs: number;
  label?: string;
  agent: string;
  files: ArtifactFileEntry[];
  totalBytes: number;
  capabilities: Record<string, unknown>;
  restoredFrom?: number;
}

export interface ArtifactMeta {
  id: string;
  title: string;
  description: string;
  kind: ArtifactKind;
  icon?: string;
  pinned: boolean;
  archived: boolean;
  folder?: string;
  tags: string[];
  createdAtMs: number;
  updatedAtMs: number;
  versions: ArtifactVersion[];
}

export interface ArtifactStats {
  versionCount: number;
  totalVersionBytes: number;
  dbDocs: number;
  dbBytes: number;
  assetFiles: number;
  assetBytes: number;
  openComments: number;
  totalComments: number;
  totalBytes: number;
}

export interface ShareRecord {
  artifactId: string;
  token: string;
  version: number;
  sharedAtMs: number;
  allowComments: boolean;
  remoteUrl?: string;
}

export interface ShareConfig {
  customShareServer?: string;
  publicBaseUrl?: string;
  lanEnabled: boolean;
}

export interface ArtifactSummary {
  meta: ArtifactMeta;
  stats: ArtifactStats;
  share?: ShareRecord | null;
  pageUrl: string;
}

export interface BlenderStatus {
  available: boolean;
  binaryPath?: string;
  version?: string;
  platform: string;
}

export interface AuditIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface AuditCheck {
  id: string;
  passed: boolean;
  label: string;
}

export interface AuditReport {
  score: number;
  issues: AuditIssue[];
  checks: AuditCheck[];
  hasErrors: boolean;
}

export interface PublishResult {
  meta: ArtifactMeta;
  version: ArtifactVersion;
  pageUrl: string;
  versionUrl: string;
  audit: AuditReport;
}

export interface AssetRecord {
  id: string;
  artifactId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  url: string;
  createdAtMs: number;
}

export interface DiffLine {
  kind: 'ctx' | 'add' | 'del';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface FileDiffEntry {
  path: string;
  status: 'added' | 'removed' | 'modified' | 'binary_changed';
  oldBytes: number;
  newBytes: number;
  linesAdded: number;
  linesRemoved: number;
  lines: DiffLine[];
}

export interface VersionDiffReport {
  artifactId: string;
  fromVersion: number;
  toVersion: number;
  files: FileDiffEntry[];
  totalAdded: number;
  totalRemoved: number;
}

export type CommentAnchor =
  | {
      type: 'dom';
      selector?: string;
      label?: string;
      quote?: string;
      x: number;
      y: number;
      w?: number;
      h?: number;
    }
  | {
      type: 'spatial3d';
      meshName?: string;
      position: [number, number, number];
      normal: [number, number, number];
      cameraPos: [number, number, number];
      cameraTarget: [number, number, number];
      label?: string;
    };

export interface ArtifactComment {
  id: string;
  author: string;
  authorKind: string;
  body: string;
  createdAtMs: number;
}

export interface CommentThreadView {
  id: string;
  artifactId: string;
  version: number;
  resolvedInVersion?: number;
  resolved: boolean;
  anchor?: CommentAnchor | null;
  createdAtMs: number;
  updatedAtMs: number;
  comments: ArtifactComment[];
  here: boolean;
  homeVersion: number;
}

export interface ArtifactTemplate {
  id: string;
  name: string;
  description: string;
  category: '2d' | '3d' | string;
  kind: ArtifactKind;
  icon: string;
  capabilities: Record<string, unknown>;
  designNotes: string;
  supportsBlender: boolean;
}

export interface CameraBookmark {
  name: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export interface Scene3dPresetInfo {
  id: string;
  name: string;
  description: string;
  defaultLighting: string;
  cameraBookmarks: CameraBookmark[];
}

export interface Scene3dManifest {
  format: string;
  title: string;
  engine: string;
  preset: string;
  lighting: string;
  blenderVersion?: string;
  meshCount: number;
  triangleCount: number;
  materialCount: number;
  materials: string[];
  objects: Array<{ name: string; kind: string; triangles: number; materialNames: string[] }>;
  boundingBox?: { min: [number, number, number]; max: [number, number, number]; size: [number, number, number] };
  glbAssetId?: string;
  blendAssetId?: string;
  previewAssetIds: string[];
  compileDurationMs?: number;
  renderEngineUsed?: string;
  cameraBookmarks: CameraBookmark[];
}

export interface ArtifactsListResponse {
  items: ArtifactSummary[];
  blender: BlenderStatus;
  mcpReady: boolean;
  shareConfig: ShareConfig;
}

export interface ArtifactDetailResponse {
  summary: ArtifactSummary;
  assets: AssetRecord[];
  audit: AuditReport | null;
  comments: CommentThreadView[];
}

export interface ArtifactEvent {
  kind: string;
  artifactId?: string;
  version?: number;
  tsMs: number;
}

export const ARTIFACT_UPDATED_EVENT = 'mateone:artifacts-updated';

export function getArtifactsRuntimeBase(): string {
  const base = getConnectionConfig().localRuntimeUrl || 'http://127.0.0.1:8082';
  return base.replace(/\/+$/, '');
}

export function resolveArtifactPreviewUrl(id: string, version?: number): string {
  const base = getArtifactsRuntimeBase();
  const ref = version && version > 0 ? `${id}@${version}` : id;
  return `${base}/a/${encodeURIComponent(ref)}/`;
}

export function resolveBlobUrl(assetId: string): string {
  return `${getArtifactsRuntimeBase()}/_blob/${encodeURIComponent(assetId)}`;
}

export function resolveExportUrl(id: string, kind: 'html' | 'zip', version?: number): string {
  const q = version && version > 0 ? `?version=${version}` : '';
  return `${getArtifactsRuntimeBase()}/v1/artifacts/${encodeURIComponent(id)}/export/${kind}${q}`;
}

export function formatTitledShareLink(title: string, url: string): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  return clean && clean !== 'Untitled' ? `${clean} ${url}` : url;
}

export function formatArtifactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function is3dKind(kind: ArtifactKind): boolean {
  return kind === 'blender' || kind === 'scene3d';
}

export function notifyArtifactsUpdated(artifactId?: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ARTIFACT_UPDATED_EVENT, { detail: { artifactId } }));
  }
}

async function reqJson<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${getArtifactsRuntimeBase()}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      if (text) msg = text;
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function listArtifacts(params?: {
  q?: string;
  kind?: string;
  folder?: string;
  pinned?: boolean;
  shared?: boolean;
  includeArchived?: boolean;
  archivedOnly?: boolean;
}): Promise<ArtifactsListResponse> {
  const qs = new URLSearchParams();
  if (params?.q?.trim()) qs.set('q', params.q.trim());
  if (params?.kind && params.kind !== 'all') qs.set('kind', params.kind);
  if (params?.folder) qs.set('folder', params.folder);
  if (params?.pinned) qs.set('pinned', 'true');
  if (params?.shared) qs.set('shared', 'true');
  if (params?.includeArchived) qs.set('includeArchived', 'true');
  if (params?.archivedOnly) qs.set('archivedOnly', 'true');
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return reqJson<ArtifactsListResponse>(`/v1/artifacts${suffix}`);
}

export async function fetchArtifactTemplates(): Promise<{
  templates: ArtifactTemplate[];
  presets3d: Scene3dPresetInfo[];
}> {
  return reqJson('/v1/artifacts/templates');
}

export async function fetchBlenderStatus(): Promise<BlenderStatus> {
  return reqJson('/v1/artifacts/blender/status');
}

export async function createArtifactFromTemplate(payload: {
  templateId: string;
  title?: string;
  folder?: string;
}): Promise<PublishResult> {
  const res = await reqJson<PublishResult>('/v1/artifacts/from-template', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  notifyArtifactsUpdated(res.meta.id);
  return res;
}

export async function publishArtifact(payload: {
  id?: string;
  baseVersion?: number;
  html?: string;
  files?: Record<string, { mode: 'text'; content: string; contentType?: string } | { mode: 'delete' }>;
  title?: string;
  description?: string;
  kind?: ArtifactKind;
  label?: string;
  folder?: string;
  agent?: string;
  capabilities?: Record<string, unknown>;
}): Promise<PublishResult> {
  const res = await reqJson<PublishResult>('/v1/artifacts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  notifyArtifactsUpdated(res.meta.id);
  return res;
}

export async function compileBlenderArtifact(payload: {
  artifactId?: string;
  title?: string;
  description?: string;
  preset?: string;
  script?: string;
  lighting?: string;
  renderPreview?: boolean;
  label?: string;
}): Promise<{
  publish: PublishResult;
  manifest: Scene3dManifest;
  usedBlender: boolean;
  compileLog: string;
}> {
  const res = await reqJson<{
    publish: PublishResult;
    manifest: Scene3dManifest;
    usedBlender: boolean;
    compileLog: string;
  }>('/v1/artifacts/blender/compile', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  notifyArtifactsUpdated(res.publish.meta.id);
  return res;
}

export async function getArtifactDetail(id: string): Promise<ArtifactDetailResponse> {
  return reqJson(`/v1/artifacts/${encodeURIComponent(id)}`);
}

export async function patchArtifactMeta(
  id: string,
  patch: {
    title?: string;
    description?: string;
    pinned?: boolean;
    archived?: boolean;
    folder?: string;
    tags?: string[];
  },
): Promise<ArtifactMeta> {
  const res = await reqJson<ArtifactMeta>(`/v1/artifacts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  notifyArtifactsUpdated(id);
  return res;
}

export async function deleteArtifactById(id: string): Promise<{ deleted: boolean }> {
  const res = await reqJson<{ deleted: boolean }>(`/v1/artifacts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  notifyArtifactsUpdated(id);
  return res;
}

export async function duplicateArtifactById(id: string, title?: string): Promise<PublishResult> {
  const res = await reqJson<PublishResult>(`/v1/artifacts/${encodeURIComponent(id)}/duplicate`, {
    method: 'POST',
    body: JSON.stringify(title ? { title } : {}),
  });
  notifyArtifactsUpdated(res.meta.id);
  return res;
}

export async function rollbackArtifactVersion(id: string, version: number): Promise<PublishResult> {
  const res = await reqJson<PublishResult>(`/v1/artifacts/${encodeURIComponent(id)}/rollback`, {
    method: 'POST',
    body: JSON.stringify({ version }),
  });
  notifyArtifactsUpdated(id);
  return res;
}

export async function diffArtifactVersions(
  id: string,
  from: number,
  to: number,
): Promise<VersionDiffReport> {
  return reqJson(`/v1/artifacts/${encodeURIComponent(id)}/diff?from=${from}&to=${to}`);
}

export async function getArtifactSource(
  id: string,
  version?: number,
): Promise<{ files: Record<string, string> }> {
  const q = version && version > 0 ? `?version=${version}` : '';
  return reqJson(`/v1/artifacts/${encodeURIComponent(id)}/source${q}`);
}

export async function runArtifactAudit(id: string, version?: number): Promise<AuditReport> {
  const q = version && version > 0 ? `?version=${version}` : '';
  return reqJson(`/v1/artifacts/${encodeURIComponent(id)}/audit${q}`, { method: 'POST' });
}

export async function clearArtifactStorage(
  id: string,
  what: 'db' | 'assets',
): Promise<{ cleared: string; stats?: ArtifactStats }> {
  return reqJson(`/v1/artifacts/${encodeURIComponent(id)}/clear`, {
    method: 'POST',
    body: JSON.stringify({ what }),
  });
}

export async function dumpArtifactDb(
  id: string,
): Promise<{ seq: number; docs: Record<string, { value: unknown; version: number; updatedAtMs: number }> }> {
  return reqJson(`/v1/artifacts/${encodeURIComponent(id)}/db`, {
    method: 'POST',
    body: JSON.stringify({ op: 'dump' }),
  });
}

export async function deleteArtifactAsset(id: string, assetId: string): Promise<{ deleted: boolean }> {
  return reqJson(
    `/v1/artifacts/${encodeURIComponent(id)}/assets/${encodeURIComponent(assetId)}`,
    { method: 'DELETE' },
  );
}

export async function listArtifactComments(
  id: string,
  version?: number,
): Promise<{ threads: CommentThreadView[]; viewedVersion: number }> {
  const q = version && version > 0 ? `?version=${version}` : '';
  return reqJson(`/v1/artifacts/${encodeURIComponent(id)}/comments${q}`);
}

export async function createArtifactComment(
  id: string,
  payload: {
    version: number;
    body: string;
    author?: string;
    authorKind?: string;
    anchor?: CommentAnchor | null;
  },
): Promise<CommentThreadView> {
  return reqJson(`/v1/artifacts/${encodeURIComponent(id)}/comments`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function replyArtifactComment(
  id: string,
  threadId: string,
  payload: { body: string; author?: string; authorKind?: string; resolvedInVersion?: number },
): Promise<CommentThreadView> {
  return reqJson(
    `/v1/artifacts/${encodeURIComponent(id)}/comments/${encodeURIComponent(threadId)}/reply`,
    { method: 'POST', body: JSON.stringify(payload) },
  );
}

export async function setArtifactCommentResolved(
  id: string,
  threadId: string,
  resolved: boolean,
): Promise<CommentThreadView> {
  return reqJson(
    `/v1/artifacts/${encodeURIComponent(id)}/comments/${encodeURIComponent(threadId)}`,
    { method: 'PATCH', body: JSON.stringify({ resolved }) },
  );
}

export async function deleteArtifactComment(
  id: string,
  threadId: string,
): Promise<{ deleted: boolean }> {
  return reqJson(
    `/v1/artifacts/${encodeURIComponent(id)}/comments/${encodeURIComponent(threadId)}`,
    { method: 'DELETE' },
  );
}

export async function getArtifactShare(
  id: string,
): Promise<{ share: ShareRecord | null; shareUrl?: string; bundleUrl?: string }> {
  return reqJson(`/v1/artifacts/${encodeURIComponent(id)}/share`);
}

export async function createArtifactShare(
  id: string,
  allowComments = false,
): Promise<{ share: ShareRecord; shareUrl: string; bundleUrl: string }> {
  const res = await reqJson<{ share: ShareRecord; shareUrl: string; bundleUrl: string }>(
    `/v1/artifacts/${encodeURIComponent(id)}/share`,
    { method: 'POST', body: JSON.stringify({ allowComments }) },
  );
  notifyArtifactsUpdated(id);
  return res;
}

export async function deleteArtifactShare(id: string): Promise<{ unshared: boolean }> {
  const res = await reqJson<{ unshared: boolean }>(
    `/v1/artifacts/${encodeURIComponent(id)}/share`,
    { method: 'DELETE' },
  );
  notifyArtifactsUpdated(id);
  return res;
}

export async function importArtifactShare(payload: {
  url?: string;
  bundle?: unknown;
}): Promise<PublishResult> {
  const res = await reqJson<PublishResult>('/v1/artifacts/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  notifyArtifactsUpdated(res.meta.id);
  return res;
}

export async function updateShareConfig(cfg: ShareConfig): Promise<ShareConfig> {
  return reqJson('/v1/artifacts/share-config', {
    method: 'PUT',
    body: JSON.stringify(cfg),
  });
}

export function subscribeArtifactEvents(onEvent: (ev: ArtifactEvent) => void): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return () => {};
  }
  let es: EventSource | null = null;
  try {
    es = new EventSource(`${getArtifactsRuntimeBase()}/v1/artifacts/events`);
    es.addEventListener('artifact', (msg) => {
      try {
        const parsed = JSON.parse((msg as MessageEvent<string>).data) as ArtifactEvent;
        onEvent(parsed);
      } catch {
        // ignore malformed event payload
      }
    });
  } catch {
    return () => {};
  }
  return () => {
    try {
      es?.close();
    } catch {
      // ignore close errors
    }
  };
}

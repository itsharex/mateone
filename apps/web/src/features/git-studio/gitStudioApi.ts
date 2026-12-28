import { getConnectionConfig } from '../../lib/connection';

export type GitStudioTab = 'commit' | 'log' | 'reader';

export const OPEN_GIT_STUDIO_EVENT = 'mateone:open-git-studio';

export interface OpenGitStudioDetail {
  rootPath: string;
  tab?: GitStudioTab;
  path?: string;
  commitOid?: string;
}

export function openGitStudio(detail: OpenGitStudioDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<OpenGitStudioDetail>(OPEN_GIT_STUDIO_EVENT, { detail }));
}

export function getGitStudioRuntimeBase(): string {
  const base = getConnectionConfig().localRuntimeUrl || 'http://127.0.0.1:8082';
  return base.replace(/\/+$/, '');
}

async function reqJson<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${getGitStudioRuntimeBase()}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : text || `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

export type FileChangeKind =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'untracked'
  | 'conflicted'
  | 'typeChanged';

export interface StatusFileEntry {
  path: string;
  oldPath?: string;
  kind: FileChangeKind;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  conflicted: boolean;
  untracked: boolean;
}

export interface GitStatusResponse {
  rootPath: string;
  isGitRepo: boolean;
  repoRoot?: string;
  branch?: string;
  headOid?: string;
  detached: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
  inProgressOp?: string;
  staged: StatusFileEntry[];
  unstaged: StatusFileEntry[];
  untracked: StatusFileEntry[];
  conflicted: StatusFileEntry[];
  totalChanges: number;
}

export interface BranchEntry {
  name: string;
  fullRef: string;
  oid: string;
  isRemote: boolean;
  isCurrent: boolean;
  upstream?: string;
  track: string;
  subject: string;
  authorDate: string;
}

export interface TagEntry {
  name: string;
  oid: string;
  subject: string;
  date: string;
}

export interface BranchesResponse {
  repoRoot: string;
  currentBranch?: string;
  localBranches: BranchEntry[];
  remoteBranches: BranchEntry[];
  tags: TagEntry[];
}

export interface RefBadge {
  name: string;
  kind: 'head' | 'branch' | 'remote' | 'tag' | string;
}

export interface GraphEdge {
  fromLane: number;
  toLane: number;
  colorIdx: number;
  kind: 'top' | 'bottom' | 'pass' | string;
}

export interface CommitGraphItem {
  oid: string;
  shortOid: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  subject: string;
  refs: RefBadge[];
  lane: number;
  colorIdx: number;
  edges: GraphEdge[];
  isMerge: boolean;
}

export interface CommitLogResponse {
  repoRoot: string;
  commits: CommitGraphItem[];
  maxLanes: number;
  hasMore: boolean;
}

export interface CommitChangedFile {
  path: string;
  oldPath?: string;
  kind: FileChangeKind;
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface CommitDetailResponse {
  repoRoot: string;
  oid: string;
  shortOid: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  committerName: string;
  committerDate: string;
  subject: string;
  body: string;
  refs: RefBadge[];
  files: CommitChangedFile[];
  totalAdditions: number;
  totalDeletions: number;
}

export interface WordSpan {
  text: string;
  changed: boolean;
}

export interface DiffLine {
  kind: 'context' | 'add' | 'del' | 'meta' | string;
  oldLine?: number;
  newLine?: number;
  text: string;
  spans?: WordSpan[];
}

export interface SideBySideCell {
  lineNo?: number;
  kind: 'context' | 'add' | 'del' | 'empty' | string;
  text: string;
  spans?: WordSpan[];
}

export interface SideBySideRow {
  left: SideBySideCell;
  right: SideBySideCell;
}

export interface DiffHunk {
  index: number;
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
  rows: SideBySideRow[];
  rawPatch: string;
}

export interface FileDiff {
  path: string;
  oldPath?: string;
  kind: FileChangeKind;
  additions: number;
  deletions: number;
  binary: boolean;
  truncated: boolean;
  fileHeader?: string;
  hunks: DiffHunk[];
}

export interface DiffResponse {
  repoRoot: string;
  scope: string;
  files: FileDiff[];
  totalAdditions: number;
  totalDeletions: number;
  truncated: boolean;
}

export interface GitOpResult {
  ok: boolean;
  message: string;
  oid?: string;
  output: string;
}

export interface FileTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  size?: number;
  gitStatus?: string;
  children?: FileTreeNode[];
}

export interface ProjectTreeResponse {
  rootPath: string;
  isGitRepo: boolean;
  totalFiles: number;
  truncated: boolean;
  nodes: FileTreeNode[];
}

export interface BlameLine {
  line: number;
  oid: string;
  shortOid: string;
  author: string;
  authorTime: number;
  summary: string;
  isUncommitted: boolean;
}

export interface CodeFileResponse {
  rootPath: string;
  path: string;
  sizeBytes: number;
  lineCount: number;
  binary: boolean;
  truncated: boolean;
  readonly: boolean;
  content: string;
  language?: string;
  gitStatus?: string;
  blame: BlameLine[];
  blameError?: string;
}

export interface SaveCodeFileResponse {
  rootPath: string;
  path: string;
  bytesWritten: number;
  lineCount: number;
}

export interface SearchMatchItem {
  path: string;
  line: number;
  column: number;
  preview: string;
}

export interface SearchCodeResponse {
  rootPath: string;
  query: string;
  matches: SearchMatchItem[];
  truncated: boolean;
}

export function fetchGitStatus(root: string): Promise<GitStatusResponse> {
  return reqJson(`/v1/git-studio/status?root=${encodeURIComponent(root)}`);
}

export function fetchGitBranches(root: string): Promise<BranchesResponse> {
  return reqJson(`/v1/git-studio/branches?root=${encodeURIComponent(root)}`);
}

export function fetchGitLog(params: {
  root: string;
  branch?: string;
  allRefs?: boolean;
  author?: string;
  query?: string;
  path?: string;
  limit?: number;
  skip?: number;
}): Promise<CommitLogResponse> {
  return reqJson('/v1/git-studio/log', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function fetchCommitDetail(root: string, oid: string): Promise<CommitDetailResponse> {
  return reqJson(
    `/v1/git-studio/commit-detail?root=${encodeURIComponent(root)}&oid=${encodeURIComponent(oid)}`,
  );
}

export function fetchGitDiff(params: {
  root: string;
  scope: 'unstaged' | 'staged' | 'untracked' | 'commit' | 'branch';
  path?: string;
  oid?: string;
  base?: string;
  head?: string;
  contextLines?: number;
}): Promise<DiffResponse> {
  return reqJson('/v1/git-studio/diff', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function stageGitFiles(root: string, paths: string[], all = false): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/stage', {
    method: 'POST',
    body: JSON.stringify({ root, paths, all }),
  });
}

export function unstageGitFiles(root: string, paths: string[], all = false): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/unstage', {
    method: 'POST',
    body: JSON.stringify({ root, paths, all }),
  });
}

export function applyGitHunk(params: {
  root: string;
  path: string;
  action: 'stage' | 'unstage' | 'discard';
  fileHeader: string;
  rawPatch: string;
}): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/hunk', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function discardGitFiles(
  root: string,
  paths: string[],
  untracked = false,
): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/discard', {
    method: 'POST',
    body: JSON.stringify({ root, paths, untracked }),
  });
}

export function commitGitChanges(params: {
  root: string;
  message: string;
  amend?: boolean;
  stageAll?: boolean;
}): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/commit', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function pushGitChanges(root: string, remote?: string, branch?: string): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/push', {
    method: 'POST',
    body: JSON.stringify({ root, remote, branch }),
  });
}

export function pullGitChanges(root: string, rebase = false): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/pull', {
    method: 'POST',
    body: JSON.stringify({ root, rebase }),
  });
}

export function checkoutGitBranch(root: string, target: string, create = false): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/checkout', {
    method: 'POST',
    body: JSON.stringify({ root, target, create }),
  });
}

export function cherryPickGitCommit(root: string, oid: string): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/cherry-pick', {
    method: 'POST',
    body: JSON.stringify({ root, oid }),
  });
}

export function revertGitCommit(root: string, oid: string): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/revert', {
    method: 'POST',
    body: JSON.stringify({ root, oid }),
  });
}

export function fetchProjectTree(root: string): Promise<ProjectTreeResponse> {
  return reqJson(`/v1/git-studio/tree?root=${encodeURIComponent(root)}`);
}

export function fetchCodeFile(
  root: string,
  path: string,
  blame = false,
): Promise<CodeFileResponse> {
  return reqJson(
    `/v1/git-studio/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}&blame=${blame ? 'true' : 'false'}`,
  );
}

export function saveCodeFile(
  root: string,
  path: string,
  content: string,
): Promise<SaveCodeFileResponse> {
  return reqJson('/v1/git-studio/file/save', {
    method: 'POST',
    body: JSON.stringify({ root, path, content }),
  });
}

export function searchProjectCode(
  root: string,
  query: string,
  caseSensitive = false,
  limit = 150,
): Promise<SearchCodeResponse> {
  return reqJson(
    `/v1/git-studio/search?root=${encodeURIComponent(root)}&query=${encodeURIComponent(query)}&caseSensitive=${caseSensitive ? 'true' : 'false'}&limit=${limit}`,
  );
}

export function statusBadgeColor(code: string): string {
  switch (code) {
    case 'A':
    case '?':
      return '#10b981'; // emerald
    case 'D':
      return '#ef4444'; // red
    case 'R':
    case 'C':
      return '#0ea5e9'; // sky
    case 'U':
      return '#f97316'; // orange
    case 'M':
    default:
      return '#f59e0b'; // amber
  }
}

export function changeKindShort(kind: FileChangeKind): string {
  switch (kind) {
    case 'added':
      return 'A';
    case 'deleted':
      return 'D';
    case 'renamed':
      return 'R';
    case 'copied':
      return 'C';
    case 'untracked':
      return '?';
    case 'conflicted':
      return 'U';
    case 'typeChanged':
      return 'T';
    case 'modified':
    default:
      return 'M';
  }
}

export function formatRelativeDate(isoOrUnix: string | number, isZh = true): string {
  const ts = typeof isoOrUnix === 'number' ? isoOrUnix * 1000 : Date.parse(isoOrUnix);
  if (!Number.isFinite(ts) || ts <= 0) return String(isoOrUnix || '');
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return isZh ? '刚刚' : 'just now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return isZh ? `${min} 分钟前` : `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return isZh ? `${hr} 小时前` : `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return isZh ? `${day} 天前` : `${day}d ago`;
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${da}`;
}

import { getConnectionConfig } from '../../lib/connection';

export type GitStudioTab = 'commit' | 'log' | 'reader';

export const OPEN_GIT_STUDIO_EVENT = 'mateone:open-git-studio';

export interface OpenGitStudioDetail {
  rootPath: string;
  tab?: GitStudioTab;
  path?: string;
  commitOid?: string;
  preferredFilePath?: string;
}

export function openGitStudio(detail: OpenGitStudioDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<OpenGitStudioDetail>(OPEN_GIT_STUDIO_EVENT, { detail }));
}

export function getGitStudioRuntimeBase(): string {
  const base = getConnectionConfig().localRuntimeUrl || 'http://127.0.0.1:8082';
  return base.replace(/\/+$/, '');
}

const DEFAULT_REQ_TIMEOUT_MS = 25_000;

async function reqJson<T>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const url = `${getGitStudioRuntimeBase()}${path}`;
  const controller = new AbortController();
  const externalSignal = init?.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timeoutId = globalThis.setTimeout(
    () => controller.abort(),
    init?.timeoutMs ?? DEFAULT_REQ_TIMEOUT_MS,
  );
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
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
  } finally {
    globalThis.clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
    || (err instanceof Error && err.name === 'AbortError');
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

export interface DirEntryItem {
  name: string;
  path: string;
  isDir: boolean;
  size?: number;
  ignored: boolean;
  gitStatus?: string;
  compactPath?: string;
  compactLabel?: string;
}

export interface DirectoryListingResponse {
  rootPath: string;
  relPath: string;
  isGitRepo: boolean;
  entries: DirEntryItem[];
}

export interface FileIndexResponse {
  rootPath: string;
  isGitRepo: boolean;
  files: string[];
  truncated: boolean;
}

export interface FileBlameResponse {
  rootPath: string;
  path: string;
  blame: BlameLine[];
  blameError?: string;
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

export interface StashEntry {
  index: number;
  selector: string;
  oid: string;
  message: string;
  date: string;
}

export interface StashListResponse {
  repoRoot: string;
  stashes: StashEntry[];
}

export function fetchGitStatus(root: string, signal?: AbortSignal): Promise<GitStatusResponse> {
  return reqJson(`/v1/git-studio/status?root=${encodeURIComponent(root)}`, { signal });
}

export function fetchGitBranches(root: string, signal?: AbortSignal): Promise<BranchesResponse> {
  return reqJson(`/v1/git-studio/branches?root=${encodeURIComponent(root)}`, { signal });
}

export function fetchGitLog(
  params: {
    root: string;
    branch?: string;
    allRefs?: boolean;
    author?: string;
    query?: string;
    path?: string;
    limit?: number;
    skip?: number;
  },
  signal?: AbortSignal,
): Promise<CommitLogResponse> {
  return reqJson('/v1/git-studio/log', {
    method: 'POST',
    body: JSON.stringify(params),
    signal,
  });
}

export function fetchCommitDetail(
  root: string,
  oid: string,
  signal?: AbortSignal,
): Promise<CommitDetailResponse> {
  return reqJson(
    `/v1/git-studio/commit-detail?root=${encodeURIComponent(root)}&oid=${encodeURIComponent(oid)}`,
    { signal },
  );
}

export function fetchGitDiff(
  params: {
    root: string;
    scope: 'unstaged' | 'staged' | 'untracked' | 'commit' | 'branch';
    path?: string;
    oid?: string;
    base?: string;
    head?: string;
    contextLines?: number;
  },
  signal?: AbortSignal,
): Promise<DiffResponse> {
  return reqJson('/v1/git-studio/diff', {
    method: 'POST',
    body: JSON.stringify(params),
    signal,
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

export function fetchGitRemote(root: string, remote?: string): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/fetch', {
    method: 'POST',
    body: JSON.stringify({ root, remote }),
  });
}

export function fetchGitStashes(root: string, signal?: AbortSignal): Promise<StashListResponse> {
  return reqJson(`/v1/git-studio/stashes?root=${encodeURIComponent(root)}`, { signal });
}

export function pushGitStash(
  root: string,
  message?: string,
  includeUntracked = true,
): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/stash/push', {
    method: 'POST',
    body: JSON.stringify({ root, message, includeUntracked }),
  });
}

export function applyGitStash(root: string, index: number, pop = false): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/stash/apply', {
    method: 'POST',
    body: JSON.stringify({ root, index, pop }),
  });
}

export function dropGitStash(root: string, index: number): Promise<GitOpResult> {
  return reqJson('/v1/git-studio/stash/drop', {
    method: 'POST',
    body: JSON.stringify({ root, index }),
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

export function fetchProjectTree(root: string, signal?: AbortSignal): Promise<ProjectTreeResponse> {
  return reqJson(`/v1/git-studio/tree?root=${encodeURIComponent(root)}`, { signal });
}

export function fetchProjectDir(
  root: string,
  rel = '',
  signal?: AbortSignal,
): Promise<DirectoryListingResponse> {
  return reqJson(
    `/v1/git-studio/dir?root=${encodeURIComponent(root)}&rel=${encodeURIComponent(rel)}`,
    { signal },
  );
}

export function fetchProjectFileIndex(
  root: string,
  signal?: AbortSignal,
): Promise<FileIndexResponse> {
  return reqJson(`/v1/git-studio/files-index?root=${encodeURIComponent(root)}`, { signal });
}

export function fetchCodeFile(
  root: string,
  path: string,
  blame = false,
  signal?: AbortSignal,
): Promise<CodeFileResponse> {
  return reqJson(
    `/v1/git-studio/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}&blame=${blame ? 'true' : 'false'}`,
    { signal },
  );
}

export function fetchCodeBlame(
  root: string,
  path: string,
  signal?: AbortSignal,
): Promise<FileBlameResponse> {
  return reqJson(
    `/v1/git-studio/blame?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`,
    { signal },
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
  signal?: AbortSignal,
): Promise<SearchCodeResponse> {
  return reqJson(
    `/v1/git-studio/search?root=${encodeURIComponent(root)}&query=${encodeURIComponent(query)}&caseSensitive=${caseSensitive ? 'true' : 'false'}&limit=${limit}`,
    { signal },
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

export function suggestCommitMessage(status: GitStatusResponse | null): string {
  if (!status) return '';
  const source =
    status.staged.length > 0
      ? status.staged
      : [...status.unstaged, ...status.untracked];
  if (source.length === 0) return '';

  const allAdded = source.every((f) => f.kind === 'added' || f.kind === 'untracked');
  const allDeleted = source.every((f) => f.kind === 'deleted');
  const allDocs = source.every((f) => /\.(md|mdx|txt|rst)$/i.test(f.path) || f.path.startsWith('docs/'));
  const allTests = source.every((f) => /(?:^|\/)(?:tests?|__tests__)\/|\.test\.|\.spec\.|_test\.rs$/i.test(f.path));
  const allStyle = source.every((f) => /\.(css|scss|less|styl)$/i.test(f.path));
  const allChore = source.every((f) =>
    /(?:package\.json|Cargo\.toml|Cargo\.lock|tsconfig|\.gitignore|\.yml|\.yaml)$/i.test(f.path),
  );

  let type = 'chore';
  if (allDocs) type = 'docs';
  else if (allTests) type = 'test';
  else if (allStyle) type = 'style';
  else if (allAdded) type = 'feat';
  else if (allDeleted) type = 'chore';
  else if (allChore) type = 'chore';
  else type = 'feat';

  const topSegments = Array.from(
    new Set(
      source
        .map((f) => {
          const parts = f.path.split('/').filter(Boolean);
          if (parts.length <= 1) return '';
          if ((parts[0] === 'apps' || parts[0] === 'crates' || parts[0] === 'packages') && parts[1]) {
            return parts[1];
          }
          if (parts[0] === 'rust' && parts[1] === 'crates' && parts[2]) {
            return parts[2];
          }
          return parts[0];
        })
        .filter(Boolean),
    ),
  );
  const scope = topSegments.length === 1 ? `(${topSegments[0]})` : '';

  const baseName = (p: string) => p.split('/').pop() || p;
  if (source.length === 1) {
    const f = source[0];
    const name = baseName(f.path);
    const verb =
      f.kind === 'added' || f.kind === 'untracked'
        ? 'add'
        : f.kind === 'deleted'
          ? 'remove'
          : f.kind === 'renamed'
            ? 'rename'
            : 'update';
    return `${type}${scope}: ${verb} ${name}`;
  }

  const names = source.slice(0, 2).map((f) => baseName(f.path)).join(', ');
  const suffix = source.length > 2 ? ` (+${source.length - 2} files)` : '';
  const verb = allAdded ? 'add' : allDeleted ? 'remove' : 'update';
  return `${type}${scope}: ${verb} ${names}${suffix}`;
}

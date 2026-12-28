import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Code2,
  Copy,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  Plus,
  RotateCcw,
  Search,
  Tag,
  User,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiProcessLoader } from '../../components/ui';
import { copyTextToClipboard } from '../../lib/clipboard';
import { GitDiffViewer } from './GitDiffViewer';
import { GRAPH_ROW_HEIGHT, GitLogGraphRow } from './GitLogGraphSvg';
import { SplitResizer, readStoredSplitSize } from './SplitResizer';
import {
  changeKindShort,
  checkoutGitBranch,
  cherryPickGitCommit,
  fetchCommitDetail,
  fetchGitBranches,
  fetchGitDiff,
  fetchGitLog,
  formatRelativeDate,
  isAbortError,
  revertGitCommit,
  statusBadgeColor,
  type BranchesResponse,
  type CommitDetailResponse,
  type CommitGraphItem,
  type DiffResponse,
} from './gitStudioApi';
import { gpuTransformStyle, useVirtualRows } from './useVirtualRows';

export interface GitLogPanelProps {
  rootPath: string;
  refreshRevision?: number;
  isActive?: boolean;
  focusCommitOid?: string | null;
  preferredFilePath?: string | null;
  pathFilter?: string | null;
  onClearPathFilter?: () => void;
  onOpenInReader?: (path: string) => void;
  onRefreshParent: () => Promise<void> | void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const LOG_PAGE_SIZE = 100;
const FILE_ROW_HEIGHT = 38;
const MAX_ALL_FILES_DIFF_COUNT = 25;
const LOG_TOP_HEIGHT_KEY = 'mateone.gitStudio.logTopHeight';
const LOG_FILES_WIDTH_KEY = 'mateone.gitStudio.logFilesWidth';

export function GitLogPanel({
  rootPath,
  refreshRevision,
  isActive = true,
  focusCommitOid,
  preferredFilePath,
  pathFilter,
  onClearPathFilter,
  onOpenInReader,
  onRefreshParent,
  onNotify,
}: GitLogPanelProps) {
  const { t, locale } = useI18n();
  const isZh = locale.startsWith('zh');
  const [topHeight, setTopHeight] = useState(() => readStoredSplitSize(LOG_TOP_HEIGHT_KEY, 280, 140, 620));
  const [filesWidth, setFilesWidth] = useState(() => readStoredSplitSize(LOG_FILES_WIDTH_KEY, 264, 180, 480));

  const [branches, setBranches] = useState<BranchesResponse | null>(null);
  // Default to current branch (HEAD) for instant load on repos with tens of thousands of remote refs.
  const [selectedBranch, setSelectedBranch] = useState<string>('__head__');
  const [searchText, setSearchText] = useState('');
  const [authorText, setAuthorText] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [debouncedAuthor, setDebouncedAuthor] = useState('');

  const [commits, setCommits] = useState<CommitGraphItem[]>([]);
  const [maxLanes, setMaxLanes] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingLog, setLoadingLog] = useState(false);

  const [selectedOid, setSelectedOid] = useState<string | null>(null);
  const [detail, setDetail] = useState<CommitDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [viewAllFiles, setViewAllFiles] = useState(false);
  const [tooManyFilesNotice, setTooManyFilesNotice] = useState<number | null>(null);
  const [diff, setDiff] = useState<DiffResponse | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [contextLines, setContextLines] = useState(3);

  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');

  const logAbortRef = useRef<AbortController | null>(null);
  const lastSyncedRevRef = useRef<number>(refreshRevision ?? 0);
  const latestTopOidRef = useRef<string | null>(null);

  // Only debounce free-text search/author inputs; mount/branch/path/jump fetch immediately!
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchText.trim());
      setDebouncedAuthor(authorText.trim());
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchText, authorText]);

  const loadBranches = useCallback(async () => {
    if (!rootPath) return;
    try {
      const res = await fetchGitBranches(rootPath, { limit: 40 });
      setBranches(res);
    } catch (err) {
      if (!isAbortError(err)) setBranches(null);
    }
  }, [rootPath]);

  const loadCommits = useCallback(
    async (skip = 0, append = false) => {
      if (!rootPath) return;
      logAbortRef.current?.abort();
      const ctrl = new AbortController();
      logAbortRef.current = ctrl;
      setLoadingLog(true);
      try {
        const res = await fetchGitLog(
          {
            root: rootPath,
            branch:
              selectedBranch === '__head__' || selectedBranch === '__all__'
                ? undefined
                : selectedBranch,
            allRefs: selectedBranch === '__all__',
            query: debouncedQuery || undefined,
            author: debouncedAuthor || undefined,
            path: pathFilter?.trim() || undefined,
            limit: LOG_PAGE_SIZE,
            skip,
          },
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return;
        const prevTopOid = latestTopOidRef.current;
        if (!append) {
          latestTopOidRef.current = res.commits[0]?.oid ?? null;
        }
        setCommits((prev) => (append ? [...prev, ...res.commits] : res.commits));
        setMaxLanes((prev) => (append ? Math.max(prev, res.maxLanes) : res.maxLanes));
        setHasMore(res.hasMore);
        if (!append) {
          if (focusCommitOid) {
            const match = res.commits.find((c) => c.oid.startsWith(focusCommitOid));
            setSelectedOid(match ? match.oid : focusCommitOid);
          } else if (res.commits.length > 0) {
            const newTopOid = res.commits[0].oid;
            setSelectedOid((prev) => {
              if (!prev) return newTopOid;
              if (prev === prevTopOid && newTopOid !== prevTopOid) return newTopOid;
              return res.commits.some((c) => c.oid === prev) ? prev : newTopOid;
            });
          } else {
            setSelectedOid(null);
          }
        }
      } catch (err) {
        if (!isAbortError(err)) {
          onNotify(err instanceof Error ? err.message : String(err), true);
        }
      } finally {
        if (logAbortRef.current === ctrl) setLoadingLog(false);
      }
    },
    [rootPath, selectedBranch, debouncedQuery, debouncedAuthor, pathFilter, focusCommitOid, onNotify],
  );

  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  useEffect(() => {
    void loadCommits(0, false);
    return () => logAbortRef.current?.abort();
  }, [loadCommits]);

  useEffect(() => {
    if (!isActive || refreshRevision === undefined) return;
    if (refreshRevision === lastSyncedRevRef.current) return;
    lastSyncedRevRef.current = refreshRevision;
    void loadBranches();
    void loadCommits(0, false);
  }, [isActive, refreshRevision, loadBranches, loadCommits]);

  useEffect(() => {
    if (focusCommitOid) {
      setSelectedOid(focusCommitOid);
    }
  }, [focusCommitOid]);

  // Load commit detail concurrently via Rust backend; abort stale requests immediately.
  useEffect(() => {
    if (!rootPath || !selectedOid) {
      setDetail(null);
      setSelectedFilePath(null);
      setViewAllFiles(false);
      setTooManyFilesNotice(null);
      setDiff(null);
      return;
    }
    const ctrl = new AbortController();
    setDetailLoading(true);
    setViewAllFiles(false);
    setTooManyFilesNotice(null);
    setFileFilter('');
    setSelectedFilePath(null);
    setDiff(null);
    setDiffError(null);

    fetchCommitDetail(rootPath, selectedOid, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setDetail(res);
        // Prefer the file the user jumped from (Blame), otherwise pick the first file.
        if (preferredFilePath && res.files.some((f) => f.path === preferredFilePath)) {
          setSelectedFilePath(preferredFilePath);
        } else if (res.files.length > 0) {
          setSelectedFilePath(res.files[0].path);
        } else {
          setSelectedFilePath(null);
        }
      })
      .catch((err) => {
        if (!ctrl.signal.aborted && !isAbortError(err)) {
          setDetail(null);
          onNotify(err instanceof Error ? err.message : String(err), true);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setDetailLoading(false);
      });
    return () => ctrl.abort();
  }, [rootPath, selectedOid, preferredFilePath, onNotify]);

  // HARD ANTI-FREEZE GUARD: never request unfiltered multi-file diff while detail is loading
  // or when detail.oid doesn't match selectedOid or when neither a file nor explicit viewAllFiles is active.
  useEffect(() => {
    if (!rootPath || !selectedOid || detailLoading) {
      return;
    }
    if (!detail || !detail.oid.startsWith(selectedOid.slice(0, 7))) {
      return;
    }
    if (!selectedFilePath && !viewAllFiles) {
      setDiff(null);
      return;
    }
    if (!selectedFilePath && viewAllFiles && detail.files.length > MAX_ALL_FILES_DIFF_COUNT) {
      setDiff(null);
      setTooManyFilesNotice(detail.files.length);
      return;
    }
    setTooManyFilesNotice(null);
    const ctrl = new AbortController();
    setDiffLoading(true);
    setDiffError(null);
    fetchGitDiff(
      {
        root: rootPath,
        scope: 'commit',
        oid: detail.oid,
        path: selectedFilePath ?? undefined,
        contextLines,
      },
      ctrl.signal,
    )
      .then((res) => {
        if (!ctrl.signal.aborted) setDiff(res);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted && !isAbortError(err)) {
          setDiffError(err instanceof Error ? err.message : String(err));
          setDiff(null);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setDiffLoading(false);
      });
    return () => ctrl.abort();
  }, [rootPath, selectedOid, detail, detailLoading, selectedFilePath, viewAllFiles, contextLines]);

  const filteredFiles = useMemo(() => {
    const all = detail?.files ?? [];
    const q = fileFilter.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (f) => f.path.toLowerCase().includes(q) || (f.oldPath?.toLowerCase().includes(q) ?? false),
    );
  }, [detail, fileFilter]);

  const logVirtual = useVirtualRows(commits.length, GRAPH_ROW_HEIGHT, 16);
  const filesVirtual = useVirtualRows(filteredFiles.length, FILE_ROW_HEIGHT, 16);

  const visibleCommits = useMemo(
    () => commits.slice(logVirtual.startIndex, logVirtual.endIndex),
    [commits, logVirtual.startIndex, logVirtual.endIndex],
  );
  const visibleFiles = useMemo(
    () => filteredFiles.slice(filesVirtual.startIndex, filesVirtual.endIndex),
    [filteredFiles, filesVirtual.startIndex, filesVirtual.endIndex],
  );

  const handleCheckout = async (name: string) => {
    try {
      await checkoutGitBranch(rootPath, name, false);
      onNotify(t('gitStudio.log.checkedOut', { name }));
      await loadBranches();
      await onRefreshParent();
      await loadCommits(0, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newBranchName.trim();
    if (!name) return;
    try {
      await checkoutGitBranch(rootPath, name, true);
      setNewBranchName('');
      setNewBranchOpen(false);
      onNotify(t('gitStudio.log.branchCreated', { name }));
      await loadBranches();
      await onRefreshParent();
      await loadCommits(0, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleCherryPick = async (oid: string) => {
    try {
      await cherryPickGitCommit(rootPath, oid);
      onNotify(t('gitStudio.log.cherryPicked', { oid: oid.slice(0, 8) }));
      await onRefreshParent();
      await loadCommits(0, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleRevert = async (oid: string) => {
    try {
      await revertGitCommit(rootPath, oid);
      onNotify(t('gitStudio.log.reverted', { oid: oid.slice(0, 8) }));
      await onRefreshParent();
      await loadCommits(0, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleCopyOid = async (oid: string) => {
    await copyTextToClipboard(oid);
    onNotify(t('gitStudio.log.copiedOid', { oid: oid.slice(0, 8) }));
  };

  const refBadgeStyle = (kind: string): React.CSSProperties => {
    switch (kind) {
      case 'head':
        return { backgroundColor: 'rgba(16, 185, 129, 0.16)', color: '#059669', borderColor: 'rgba(16,185,129,0.35)' };
      case 'tag':
        return { backgroundColor: 'rgba(245, 158, 11, 0.16)', color: '#b45309', borderColor: 'rgba(245,158,11,0.35)' };
      case 'remote':
        return { backgroundColor: 'rgba(168, 85, 247, 0.14)', color: '#7e22ce', borderColor: 'rgba(168,85,247,0.3)' };
      default:
        return { backgroundColor: 'rgba(59, 130, 246, 0.14)', color: '#2563eb', borderColor: 'rgba(59,130,246,0.3)' };
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden" data-testid="git-log-panel">
      {/* Left Sidebar: Branches & Tags */}
      <aside
        className="hidden w-[164px] shrink-0 flex-col border-r xl:flex xl:w-[188px]"
        style={{
          borderColor: 'var(--mo-border-default)',
          backgroundColor: 'var(--mo-bg-surface)',
        }}
      >
        <div
          className="flex shrink-0 items-center justify-between border-b px-2.5 py-2 text-[11px] font-semibold"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
        >
          <span>{t('gitStudio.log.branches')}</span>
          <button
            type="button"
            onClick={() => setNewBranchOpen((v) => !v)}
            className="mo-hover inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded"
            title={t('gitStudio.log.newBranch')}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {newBranchOpen && (
          <form onSubmit={handleCreateBranch} className="border-b p-2" style={{ borderColor: 'var(--mo-border-default)' }}>
            <input
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              placeholder="feat/my-branch"
              autoFocus
              className="h-6 w-full rounded border bg-transparent px-1.5 font-mono text-[11px] outline-none"
              style={{ borderColor: 'var(--mo-border-default)' }}
            />
          </form>
        )}

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-1.5 text-[11.5px]">
          <button
            type="button"
            onClick={() => setSelectedBranch('__head__')}
            className="mo-hover flex w-full cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-left font-medium"
            style={{
              backgroundColor: selectedBranch === '__head__' ? 'var(--mo-bg-elevated)' : 'transparent',
              color: selectedBranch === '__head__' ? 'var(--mo-fg-primary)' : 'var(--mo-fg-secondary)',
            }}
          >
            <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t('gitStudio.log.currentBranch')}</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedBranch('__all__')}
            className="mo-hover flex w-full cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-left font-medium"
            style={{
              backgroundColor: selectedBranch === '__all__' ? 'var(--mo-bg-elevated)' : 'transparent',
              color: selectedBranch === '__all__' ? 'var(--mo-fg-primary)' : 'var(--mo-fg-secondary)',
            }}
          >
            <GitFork className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t('gitStudio.log.allBranches')}</span>
          </button>

          {branches && branches.localBranches.length > 0 && (
            <div className="space-y-0.5">
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('gitStudio.log.localBranches')}
              </div>
              {branches.localBranches.map((br) => (
                <div
                  key={br.fullRef}
                  className="group flex items-center gap-1 rounded px-2 py-1"
                  style={{
                    backgroundColor: selectedBranch === br.name ? 'var(--mo-bg-elevated)' : 'transparent',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedBranch(br.name)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                    style={{ color: br.isCurrent ? '#059669' : 'var(--mo-fg-secondary)' }}
                  >
                    <GitBranch className="h-3 w-3 shrink-0" />
                    <span className={`truncate ${br.isCurrent ? 'font-semibold' : ''}`}>{br.name}</span>
                  </button>
                  {!br.isCurrent && (
                    <button
                      type="button"
                      onClick={() => void handleCheckout(br.name)}
                      className="hidden cursor-pointer rounded px-1 text-[9.5px] font-medium text-blue-600 group-hover:inline dark:text-blue-400"
                      title={t('gitStudio.log.checkout')}
                    >
                      CO
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {branches && branches.remoteBranches.length > 0 && (
            <div className="space-y-0.5">
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('gitStudio.log.remoteBranches')}
              </div>
              {branches.remoteBranches.slice(0, 20).map((br) => (
                <button
                  key={br.fullRef}
                  type="button"
                  onClick={() => setSelectedBranch(br.name)}
                  className="mo-hover flex w-full cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-left"
                  style={{
                    backgroundColor: selectedBranch === br.name ? 'var(--mo-bg-elevated)' : 'transparent',
                    color: 'var(--mo-fg-muted)',
                  }}
                >
                  <GitBranch className="h-3 w-3 shrink-0 opacity-70" />
                  <span className="truncate">{br.name}</span>
                </button>
              ))}
            </div>
          )}

          {branches && branches.tags.length > 0 && (
            <div className="space-y-0.5">
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('gitStudio.log.tags')}
              </div>
              {branches.tags.slice(0, 20).map((tag) => (
                <button
                  key={tag.name}
                  type="button"
                  onClick={() => setSelectedBranch(tag.name)}
                  className="mo-hover flex w-full cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-left"
                  style={{
                    backgroundColor: selectedBranch === tag.name ? 'var(--mo-bg-elevated)' : 'transparent',
                    color: 'var(--mo-fg-secondary)',
                  }}
                >
                  <Tag className="h-3 w-3 shrink-0 text-amber-500" />
                  <span className="truncate">{tag.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Center + Right Split */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Filter Toolbar */}
        <div
          className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5"
          style={{
            borderColor: 'var(--mo-border-default)',
            backgroundColor: 'var(--mo-bg-surface)',
          }}
        >
          <div className="relative flex min-w-[180px] flex-1 items-center">
            <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5" style={{ color: 'var(--mo-fg-muted)' }} />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={t('gitStudio.log.searchPlaceholder')}
              className="h-7 w-full rounded-md border bg-transparent pl-7 pr-2 text-xs outline-none"
              style={{ borderColor: 'var(--mo-border-default)' }}
            />
          </div>
          <div className="relative flex w-40 items-center">
            <User className="pointer-events-none absolute left-2 h-3.5 w-3.5" style={{ color: 'var(--mo-fg-muted)' }} />
            <input
              value={authorText}
              onChange={(e) => setAuthorText(e.target.value)}
              placeholder={t('gitStudio.log.authorPlaceholder')}
              className="h-7 w-full rounded-md border bg-transparent pl-7 pr-2 text-xs outline-none"
              style={{ borderColor: 'var(--mo-border-default)' }}
            />
          </div>
          {pathFilter && (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/12 px-2 py-0.5 font-mono text-[10.5px] text-blue-700 dark:text-blue-300">
              <span>{t('gitStudio.log.pathFilter')}: {pathFilter}</span>
              {onClearPathFilter && (
                <button type="button" onClick={onClearPathFilter} className="cursor-pointer hover:opacity-75">
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          )}
        </div>

        {/* Virtualized Commit Graph Table (resizable top pane) */}
        <div
          ref={logVirtual.containerRef}
          onScroll={logVirtual.onScroll}
          className="shrink-0 overflow-auto"
          style={{ height: `${topHeight}px` }}
        >
          {loadingLog && commits.length === 0 ? (
            <UiProcessLoader
              variant="panel"
              scene="repo"
              title={t('gitStudio.loading.logTitle')}
              steps={[
                t('gitStudio.loading.stepWalkCommits'),
                t('gitStudio.loading.stepBuildGraph'),
                t('gitStudio.loading.stepHydrateRefs'),
              ]}
            />
          ) : commits.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('gitStudio.log.empty')}
            </div>
          ) : (
            <div className="min-w-[500px]">
              <div className="relative" style={{ height: `${logVirtual.totalHeight}px` }}>
                <div className="absolute inset-x-0 top-0" style={gpuTransformStyle(logVirtual.offsetY)}>
                  {visibleCommits.map((commit) => {
                    const selected = selectedOid === commit.oid || (Boolean(selectedOid) && commit.oid.startsWith(selectedOid ?? ''));
                    return (
                      <button
                        key={commit.oid}
                        type="button"
                        data-testid={`git-log-row-${commit.shortOid}`}
                        onClick={() => setSelectedOid(commit.oid)}
                        className="mo-hover flex w-full cursor-pointer items-center gap-2 border-b pr-3 text-left transition-colors"
                        style={{
                          height: `${GRAPH_ROW_HEIGHT}px`,
                          borderColor: 'var(--mo-border-subtle, var(--mo-border-default))',
                          backgroundColor: selected ? 'var(--mo-bg-elevated)' : 'transparent',
                        }}
                      >
                        <GitLogGraphRow commit={commit} maxLanes={maxLanes} selected={selected} />
                        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                          {commit.refs.slice(0, 2).map((r, ri) => (
                            <span
                              key={ri}
                              className="inline-flex shrink-0 items-center rounded border px-1.5 py-0 text-[10px] font-semibold"
                              style={refBadgeStyle(r.kind)}
                            >
                              {r.name}
                            </span>
                          ))}
                          <span
                            className="truncate text-[12px]"
                            style={{
                              color: 'var(--mo-fg-primary)',
                              fontWeight: selected ? 600 : 400,
                            }}
                          >
                            {commit.subject}
                          </span>
                        </div>
                        <span className="hidden w-20 shrink-0 truncate text-right text-[11px] lg:inline" style={{ color: 'var(--mo-fg-secondary)' }}>
                          {commit.authorName}
                        </span>
                        <span className="w-[68px] shrink-0 truncate text-right font-mono text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                          {commit.shortOid}
                        </span>
                        <span className="w-20 shrink-0 truncate text-right text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                          {formatRelativeDate(commit.authorDate, isZh)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              {hasMore && (
                <div className="flex justify-center py-2">
                  <button
                    type="button"
                    disabled={loadingLog}
                    onClick={() => void loadCommits(commits.length, true)}
                    className="mo-hover cursor-pointer rounded-md border px-3 py-1 text-xs font-medium disabled:opacity-50"
                    style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                  >
                    {loadingLog ? t('gitStudio.common.loading') : t('gitStudio.log.loadMore')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <SplitResizer
          direction="horizontal"
          size={topHeight}
          min={140}
          max={620}
          defaultSize={280}
          storageKey={LOG_TOP_HEIGHT_KEY}
          onChange={setTopHeight}
        />

        {/* Bottom Split: Commit Detail + Virtualized Changed Files | Live Virtualized Diff */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {!selectedOid ? (
            <div className="flex h-full w-full items-center justify-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('gitStudio.log.selectCommit')}
            </div>
          ) : (
            <>
              <div
                className="flex shrink-0 flex-col"
                style={{
                  width: `${filesWidth}px`,
                  backgroundColor: 'var(--mo-bg-surface)',
                }}
              >
                {detailLoading && !detail ? (
                  <div className="p-4 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('gitStudio.common.loading')}
                  </div>
                ) : detail ? (
                  <>
                    <div className="shrink-0 space-y-1.5 border-b p-3" style={{ borderColor: 'var(--mo-border-default)' }}>
                      <div className="text-xs font-semibold leading-snug" style={{ color: 'var(--mo-fg-primary)' }}>
                        {detail.subject}
                      </div>
                      {detail.body && (
                        <div
                          className="max-h-20 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed"
                          style={{ color: 'var(--mo-fg-secondary)' }}
                        >
                          {detail.body}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                        <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                          {detail.authorName}
                        </span>
                        <span>·</span>
                        <span>{formatRelativeDate(detail.authorDate, isZh)}</span>
                        <span className="text-emerald-600 dark:text-emerald-400">+{detail.totalAdditions}</span>
                        <span className="text-red-600 dark:text-red-400">-{detail.totalDeletions}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleCopyOid(detail.oid)}
                          className="mo-hover inline-flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px]"
                          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                          title={t('gitStudio.log.copyOid')}
                        >
                          <Copy className="h-2.5 w-2.5" />
                          {detail.shortOid}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCherryPick(detail.oid)}
                          className="mo-hover inline-flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[10px]"
                          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                          title={t('gitStudio.log.cherryPick')}
                        >
                          <GitCommitHorizontal className="h-2.5 w-2.5" />
                          <span>Pick</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRevert(detail.oid)}
                          className="mo-hover inline-flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[10px]"
                          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                          title={t('gitStudio.log.revert')}
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          <span>Revert</span>
                        </button>
                      </div>
                    </div>

                    <div
                      className="flex shrink-0 items-center justify-between border-b px-2.5 py-1.5 text-[10.5px] font-semibold"
                      style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                    >
                      <span>{t('gitStudio.log.changedFiles', { count: detail.files.length })}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFilePath(null);
                          setViewAllFiles(true);
                        }}
                        className="mo-hover cursor-pointer rounded px-1 text-[10px] font-medium"
                        style={{
                          color: viewAllFiles && selectedFilePath === null ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                        }}
                      >
                        {t('gitStudio.log.allFilesDiff')}
                      </button>
                    </div>

                    {detail.files.length > 12 && (
                      <div className="shrink-0 border-b p-1.5" style={{ borderColor: 'var(--mo-border-default)' }}>
                        <div className="relative flex items-center">
                          <Search className="pointer-events-none absolute left-2 h-3 w-3" style={{ color: 'var(--mo-fg-muted)' }} />
                          <input
                            value={fileFilter}
                            onChange={(e) => setFileFilter(e.target.value)}
                            placeholder={t('gitStudio.log.filterChangedFiles')}
                            className="h-6 w-full rounded border bg-transparent pl-6 pr-2 text-[11px] outline-none"
                            style={{ borderColor: 'var(--mo-border-default)' }}
                          />
                        </div>
                      </div>
                    )}

                    {/* GPU-virtualized changed files list — handles 6,000+ files in <3ms */}
                    <div
                      ref={filesVirtual.containerRef}
                      onScroll={filesVirtual.onScroll}
                      className="min-h-0 flex-1 overflow-y-auto"
                    >
                      <div className="relative" style={{ height: `${filesVirtual.totalHeight}px` }}>
                        <div className="absolute inset-x-0 top-0" style={gpuTransformStyle(filesVirtual.offsetY)}>
                          {visibleFiles.map((f) => {
                            const active = selectedFilePath === f.path;
                            const badge = changeKindShort(f.kind);
                            const color = statusBadgeColor(badge);
                            const slash = f.path.lastIndexOf('/');
                            const name = slash >= 0 ? f.path.slice(slash + 1) : f.path;
                            const dir = slash >= 0 ? f.path.slice(0, slash) : '';
                            return (
                              <div
                                key={f.path}
                                className="group mo-hover flex w-full items-center gap-1.5 px-2.5 text-left text-xs"
                                style={{
                                  height: `${FILE_ROW_HEIGHT}px`,
                                  backgroundColor: active ? 'var(--mo-bg-elevated)' : 'transparent',
                                }}
                                title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setViewAllFiles(false);
                                    setTooManyFilesNotice(null);
                                    setSelectedFilePath(f.path);
                                  }}
                                  className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                                >
                                  <span
                                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] font-bold"
                                    style={{ color, backgroundColor: `${color}1f` }}
                                  >
                                    {badge}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-[11.5px] leading-tight" style={{ color: 'var(--mo-fg-primary)' }}>
                                      {name}
                                    </div>
                                    {dir && (
                                      <div className="truncate text-[10px] leading-tight" style={{ color: 'var(--mo-fg-muted)' }}>
                                        {dir}
                                      </div>
                                    )}
                                  </div>
                                </button>
                                <div className="flex shrink-0 items-center gap-1 font-mono text-[9.5px]">
                                  {!f.binary && (
                                    <>
                                      {f.additions > 0 && <span className="text-emerald-600 dark:text-emerald-400">+{f.additions}</span>}
                                      {f.deletions > 0 && <span className="text-red-600 dark:text-red-400">-{f.deletions}</span>}
                                    </>
                                  )}
                                  {onOpenInReader && f.kind !== 'deleted' && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenInReader(f.path)}
                                      className="mo-hover hidden h-4 w-4 cursor-pointer items-center justify-center rounded group-hover:inline-flex"
                                      style={{ color: 'var(--mo-fg-muted)' }}
                                      title={t('gitStudio.action.openInReader')}
                                    >
                                      <Code2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </>
                ) : null}
              </div>

              <SplitResizer
                direction="vertical"
                size={filesWidth}
                min={180}
                max={480}
                defaultSize={264}
                storageKey={LOG_FILES_WIDTH_KEY}
                onChange={setFilesWidth}
              />

              <div className="min-w-0 flex-1 overflow-hidden">
                {tooManyFilesNotice !== null ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
                    <AlertCircle className="h-7 w-7 text-amber-500 opacity-80" />
                    <p className="max-w-sm text-xs leading-relaxed" style={{ color: 'var(--mo-fg-secondary)' }}>
                      {t('gitStudio.log.tooManyFilesHint', { count: tooManyFilesNotice })}
                    </p>
                  </div>
                ) : (
                  <GitDiffViewer
                    diff={diff}
                    loading={diffLoading || detailLoading}
                    error={diffError}
                    contextLines={contextLines}
                    onContextLinesChange={setContextLines}
                    onOpenInReader={onOpenInReader}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

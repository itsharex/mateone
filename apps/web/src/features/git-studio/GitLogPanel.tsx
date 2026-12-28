import { useCallback, useEffect, useState } from 'react';
import {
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
import { copyTextToClipboard } from '../../lib/clipboard';
import { GitDiffViewer } from './GitDiffViewer';
import { GRAPH_ROW_HEIGHT, GitLogGraphRow } from './GitLogGraphSvg';
import {
  changeKindShort,
  checkoutGitBranch,
  cherryPickGitCommit,
  fetchCommitDetail,
  fetchGitBranches,
  fetchGitDiff,
  fetchGitLog,
  formatRelativeDate,
  revertGitCommit,
  statusBadgeColor,
  type BranchesResponse,
  type CommitDetailResponse,
  type CommitGraphItem,
  type DiffResponse,
} from './gitStudioApi';

export interface GitLogPanelProps {
  rootPath: string;
  focusCommitOid?: string | null;
  pathFilter?: string | null;
  onClearPathFilter?: () => void;
  onRefreshParent: () => Promise<void> | void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const LOG_PAGE_SIZE = 100;

export function GitLogPanel({
  rootPath,
  focusCommitOid,
  pathFilter,
  onClearPathFilter,
  onRefreshParent,
  onNotify,
}: GitLogPanelProps) {
  const { t, locale } = useI18n();
  const isZh = locale.startsWith('zh');

  const [branches, setBranches] = useState<BranchesResponse | null>(null);
  const [selectedBranch, setSelectedBranch] = useState<string | null>(null); // null => allRefs
  const [searchText, setSearchText] = useState('');
  const [authorText, setAuthorText] = useState('');
  const [commits, setCommits] = useState<CommitGraphItem[]>([]);
  const [maxLanes, setMaxLanes] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingLog, setLoadingLog] = useState(false);

  const [selectedOid, setSelectedOid] = useState<string | null>(null);
  const [detail, setDetail] = useState<CommitDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffResponse | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [contextLines, setContextLines] = useState(3);

  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');

  const loadBranches = useCallback(async () => {
    if (!rootPath) return;
    try {
      const res = await fetchGitBranches(rootPath);
      setBranches(res);
    } catch {
      setBranches(null);
    }
  }, [rootPath]);

  const loadCommits = useCallback(
    async (skip = 0, append = false) => {
      if (!rootPath) return;
      setLoadingLog(true);
      try {
        const res = await fetchGitLog({
          root: rootPath,
          branch: selectedBranch ?? undefined,
          allRefs: selectedBranch === null,
          query: searchText.trim() || undefined,
          author: authorText.trim() || undefined,
          path: pathFilter?.trim() || undefined,
          limit: LOG_PAGE_SIZE,
          skip,
        });
        setCommits((prev) => (append ? [...prev, ...res.commits] : res.commits));
        setMaxLanes((prev) => (append ? Math.max(prev, res.maxLanes) : res.maxLanes));
        setHasMore(res.hasMore);
        if (!append) {
          if (focusCommitOid && res.commits.some((c) => c.oid.startsWith(focusCommitOid))) {
            const match = res.commits.find((c) => c.oid.startsWith(focusCommitOid));
            if (match) setSelectedOid(match.oid);
          } else if (res.commits.length > 0) {
            setSelectedOid((prev) =>
              prev && res.commits.some((c) => c.oid === prev) ? prev : res.commits[0].oid,
            );
          } else {
            setSelectedOid(null);
          }
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), true);
      } finally {
        setLoadingLog(false);
      }
    },
    [rootPath, selectedBranch, searchText, authorText, pathFilter, focusCommitOid, onNotify],
  );

  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCommits(0, false);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [loadCommits]);

  useEffect(() => {
    if (focusCommitOid) {
      setSelectedOid(focusCommitOid);
    }
  }, [focusCommitOid]);

  // Load commit detail when selectedOid changes.
  useEffect(() => {
    if (!rootPath || !selectedOid) {
      setDetail(null);
      setSelectedFilePath(null);
      setDiff(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    fetchCommitDetail(rootPath, selectedOid)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        setSelectedFilePath(res.files.length > 0 ? res.files[0].path : null);
      })
      .catch((err) => {
        if (!cancelled) {
          setDetail(null);
          onNotify(err instanceof Error ? err.message : String(err), true);
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rootPath, selectedOid, onNotify]);

  // Load diff for selected commit + file.
  useEffect(() => {
    if (!rootPath || !selectedOid) {
      setDiff(null);
      return;
    }
    let cancelled = false;
    setDiffLoading(true);
    setDiffError(null);
    fetchGitDiff({
      root: rootPath,
      scope: 'commit',
      oid: selectedOid,
      path: selectedFilePath ?? undefined,
      contextLines,
    })
      .then((res) => {
        if (!cancelled) setDiff(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setDiffError(err instanceof Error ? err.message : String(err));
          setDiff(null);
        }
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rootPath, selectedOid, selectedFilePath, contextLines]);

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
            onClick={() => setSelectedBranch(null)}
            className="mo-hover flex w-full cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-left font-medium"
            style={{
              backgroundColor: selectedBranch === null ? 'var(--mo-bg-elevated)' : 'transparent',
              color: selectedBranch === null ? 'var(--mo-fg-primary)' : 'var(--mo-fg-secondary)',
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

      {/* Center + Right Split: Top Commit Graph Table, Bottom Detail & Dual Diff */}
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

        {/* Commit Graph List (top 44%) */}
        <div
          className="h-[44%] min-h-[180px] shrink-0 overflow-auto border-b"
          style={{ borderColor: 'var(--mo-border-default)' }}
        >
          {loadingLog && commits.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('gitStudio.common.loading')}
            </div>
          ) : commits.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('gitStudio.log.empty')}
            </div>
          ) : (
            <div className="min-w-[500px]">
              {commits.map((commit) => {
                const selected = selectedOid === commit.oid;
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

        {/* Bottom Split: Commit Detail + Changed Files Tree | Live Dual Diff Viewer */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {!selectedOid ? (
            <div className="flex h-full w-full items-center justify-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('gitStudio.log.selectCommit')}
            </div>
          ) : (
            <>
              <div
                className="flex w-[228px] shrink-0 flex-col border-r xl:w-[264px]"
                style={{
                  borderColor: 'var(--mo-border-default)',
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
                      className="flex shrink-0 items-center justify-between border-b px-3 py-1.5 text-[10.5px] font-semibold"
                      style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                    >
                      <span>{t('gitStudio.log.changedFiles', { count: detail.files.length })}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedFilePath(null)}
                        className="mo-hover cursor-pointer rounded px-1 text-[10px] font-medium"
                        style={{
                          color: selectedFilePath === null ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                        }}
                      >
                        {t('gitStudio.log.allFilesDiff')}
                      </button>
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto py-1">
                      {detail.files.map((f) => {
                        const active = selectedFilePath === f.path;
                        const badge = changeKindShort(f.kind);
                        const color = statusBadgeColor(badge);
                        const slash = f.path.lastIndexOf('/');
                        const name = slash >= 0 ? f.path.slice(slash + 1) : f.path;
                        const dir = slash >= 0 ? f.path.slice(0, slash) : '';
                        return (
                          <button
                            key={f.path}
                            type="button"
                            onClick={() => setSelectedFilePath(f.path)}
                            className="mo-hover flex w-full cursor-pointer items-center gap-1.5 px-2.5 py-1 text-left text-xs"
                            style={{
                              backgroundColor: active ? 'var(--mo-bg-elevated)' : 'transparent',
                            }}
                            title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
                          >
                            <span
                              className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] font-bold"
                              style={{ color, backgroundColor: `${color}1f` }}
                            >
                              {badge}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[11.5px]" style={{ color: 'var(--mo-fg-primary)' }}>
                                {name}
                              </div>
                              {dir && (
                                <div className="truncate text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                                  {dir}
                                </div>
                              )}
                            </div>
                            {!f.binary && (
                              <div className="flex shrink-0 items-center gap-1 font-mono text-[9.5px]">
                                {f.additions > 0 && <span className="text-emerald-600 dark:text-emerald-400">+{f.additions}</span>}
                                {f.deletions > 0 && <span className="text-red-600 dark:text-red-400">-{f.deletions}</span>}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : null}
              </div>

              <div className="min-w-0 flex-1 overflow-hidden">
                <GitDiffViewer
                  diff={diff}
                  loading={diffLoading}
                  error={diffError}
                  contextLines={contextLines}
                  onContextLinesChange={setContextLines}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

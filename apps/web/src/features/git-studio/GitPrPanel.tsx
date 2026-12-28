import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleSlash,
  CircleX,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  GitBranch,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Loader2,
  MessageSquare,
  MessageSquareCode,
  RefreshCw,
  Search,
  Send,
  TimerOff,
  Wrench,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiProcessLoader } from '../../components/ui';
import { copyTextToClipboard } from '../../lib/clipboard';
import { openExternalUrl } from '../../lib/externalLink';
import { GitDiffViewer } from './GitDiffViewer';
import { SplitResizer, readStoredSplitSize } from './SplitResizer';
import {
  changeKindShort,
  checkoutPrBranch,
  commentPullRequest,
  createPullRequest,
  fetchGitDiff,
  fetchPrContext,
  fetchPrDetail,
  fetchPrList,
  formatRelativeDate,
  isAbortError,
  mergePullRequest,
  statusBadgeColor,
  type DiffResponse,
  type PrCheckState,
  type PrContextResponse,
  type PrDetailResponse,
  type PrListResponse,
  type PrStateKind,
  type PrSummaryItem,
} from './gitStudioApi';

export interface GitPrPanelProps {
  rootPath: string;
  refreshRevision?: number;
  isActive?: boolean;
  initialPrNumber?: number | null;
  initialPrUrl?: string | null;
  onRefreshParent: () => Promise<void> | void;
  onOpenInReader?: (path: string) => void;
  onSendToChat?: (prompt: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const PR_LEFT_WIDTH_KEY = 'mateone.gitStudio.prLeftWidth';

function prStateVisual(state: PrStateKind): { icon: typeof GitPullRequest; color: string } {
  switch (state) {
    case 'merged':
      return { icon: GitMerge, color: '#8b5cf6' };
    case 'closed':
      return { icon: GitPullRequestClosed, color: '#ef4444' };
    case 'draft':
      return { icon: GitPullRequestDraft, color: '#64748b' };
    case 'open':
    default:
      return { icon: GitPullRequest, color: '#10b981' };
  }
}

function checkStateVisual(state: PrCheckState): { icon: typeof Check; color: string } {
  switch (state) {
    case 'passed':
      return { icon: Check, color: '#10b981' };
    case 'failed':
      return { icon: CircleX, color: '#ef4444' };
    case 'timedOut':
      return { icon: TimerOff, color: '#f59e0b' };
    case 'cancelled':
      return { icon: CircleSlash, color: '#64748b' };
    case 'running':
      return { icon: Clock, color: '#0ea5e9' };
    case 'skipped':
      return { icon: CircleMinus, color: '#64748b' };
    case 'queued':
    default:
      return { icon: CircleDashed, color: '#64748b' };
  }
}

function branchToTitle(branch: string): string {
  const clean = branch
    .replace(/^(feat|fix|chore|docs|refactor|perf|test)\//i, '')
    .replace(/[-_/]+/g, ' ')
    .trim();
  if (!clean) return branch;
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function formatPrBodyPlainText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:p|div|li|tr|h[1-6]|blockquote|details|summary)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function GitPrPanel({
  rootPath,
  refreshRevision,
  isActive = true,
  initialPrNumber,
  initialPrUrl,
  onRefreshParent,
  onOpenInReader,
  onSendToChat,
  onNotify,
}: GitPrPanelProps) {
  const { t, locale } = useI18n();
  const isZh = locale.startsWith('zh');

  const [leftWidth, setLeftWidth] = useState(() =>
    readStoredSplitSize(PR_LEFT_WIDTH_KEY, 320, 240, 480),
  );
  const [context, setContext] = useState<PrContextResponse | null>(null);
  const [remoteName, setRemoteName] = useState<string>('');
  const [stateFilter, setStateFilter] = useState<'open' | 'closed' | 'all'>('open');
  const [searchText, setSearchText] = useState('');

  const [listData, setListData] = useState<PrListResponse | null>(null);
  const [loadingList, setLoadingList] = useState(false);

  const [mode, setMode] = useState<'detail' | 'compare'>('detail');
  const [selectedPrNum, setSelectedPrNum] = useState<number | null>(initialPrNumber ?? null);
  const [selectedPrUrlOverride, setSelectedPrUrlOverride] = useState<string | null>(
    initialPrUrl ?? null,
  );
  const [detail, setDetail] = useState<PrDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailSubTab, setDetailSubTab] = useState<'overview' | 'files'>('overview');

  // Local compare / create PR state
  const [compareDiff, setCompareDiff] = useState<DiffResponse | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [createTitle, setCreateTitle] = useState('');
  const [createBody, setCreateBody] = useState('');
  const [createBase, setCreateBase] = useState('');
  const [createDraft, setCreateDraft] = useState(false);
  const [pushFirst, setPushFirst] = useState(true);
  const [creating, setCreating] = useState(false);

  // Actions
  const [commentDraft, setCommentDraft] = useState('');
  const [commenting, setCommenting] = useState(false);
  const [merging, setMerging] = useState(false);
  const [mergeMethod, setMergeMethod] = useState<'squash' | 'merge' | 'rebase'>('squash');
  const [checkingOut, setCheckingOut] = useState(false);

  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const lastSyncedRevRef = useRef<number>(refreshRevision ?? 0);

  const loadContext = useCallback(async () => {
    if (!rootPath) return;
    try {
      const res = await fetchPrContext(rootPath);
      setContext(res);
      setRemoteName((prev) => prev || res.primaryRemote?.name || '');
      setCreateBase((prev) => prev || res.defaultBase || 'main');
      setCreateTitle((prev) =>
        prev || (res.currentBranch && res.currentBranch !== res.defaultBase ? branchToTitle(res.currentBranch) : ''),
      );
    } catch {
      setContext(null);
    }
  }, [rootPath]);

  useEffect(() => {
    if (!isActive || refreshRevision === undefined || !rootPath) return;
    if (refreshRevision === lastSyncedRevRef.current) return;
    lastSyncedRevRef.current = refreshRevision;
    void loadContext();
  }, [isActive, refreshRevision, rootPath, loadContext]);

  const loadList = useCallback(
    async (refresh = false) => {
      if (!rootPath) return;
      listAbortRef.current?.abort();
      const ctrl = new AbortController();
      listAbortRef.current = ctrl;
      setLoadingList(true);
      try {
        const res = await fetchPrList(
          {
            root: rootPath,
            state: stateFilter,
            remote: remoteName || undefined,
            refresh,
          },
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return;
        setListData(res);
        if (!selectedPrUrlOverride && !selectedPrNum && res.prs.length > 0 && mode === 'detail') {
          const preferred = res.currentBranchPr ?? res.prs[0];
          setSelectedPrNum(preferred.number);
        }
      } catch (err) {
        if (!ctrl.signal.aborted && !isAbortError(err)) {
          onNotify(err instanceof Error ? err.message : String(err), true);
        }
      } finally {
        if (listAbortRef.current === ctrl) setLoadingList(false);
      }
    },
    [rootPath, stateFilter, remoteName, selectedPrUrlOverride, selectedPrNum, mode, onNotify],
  );

  const prevRootRef = useRef(rootPath);
  useEffect(() => {
    if (prevRootRef.current === rootPath) return;
    prevRootRef.current = rootPath;
    listAbortRef.current?.abort();
    detailAbortRef.current?.abort();
    setContext(null);
    setRemoteName('');
    setListData(null);
    setSelectedPrNum(initialPrNumber ?? null);
    setSelectedPrUrlOverride(initialPrUrl ?? null);
    setDetail(null);
    setDetailError(null);
    setCompareDiff(null);
    setCompareError(null);
    setCreateBase('');
    setCreateTitle('');
    setCreateBody('');
    setMode(initialPrNumber || initialPrUrl ? 'detail' : 'detail');
  }, [rootPath, initialPrNumber, initialPrUrl]);

  useEffect(() => {
    setSelectedPrNum(initialPrNumber ?? null);
    setSelectedPrUrlOverride(initialPrUrl ?? null);
    if (initialPrNumber || initialPrUrl) {
      setMode('detail');
    }
  }, [initialPrNumber, initialPrUrl]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  useEffect(() => {
    void loadList(false);
    return () => listAbortRef.current?.abort();
  }, [loadList]);

  const loadDetail = useCallback(async () => {
    if (mode !== 'detail' || (!selectedPrNum && !selectedPrUrlOverride)) {
      setDetail(null);
      return;
    }
    detailAbortRef.current?.abort();
    const ctrl = new AbortController();
    detailAbortRef.current = ctrl;
    setLoadingDetail(true);
    setDetailError(null);
    try {
      const res = await fetchPrDetail(
        {
          root: rootPath || '.',
          number: selectedPrNum ?? undefined,
          remote: remoteName || undefined,
          url: selectedPrUrlOverride ?? undefined,
        },
        ctrl.signal,
      );
      if (!ctrl.signal.aborted) setDetail(res);
    } catch (err) {
      if (!ctrl.signal.aborted && !isAbortError(err)) {
        setDetailError(err instanceof Error ? err.message : String(err));
        setDetail(null);
      }
    } finally {
      if (detailAbortRef.current === ctrl) setLoadingDetail(false);
    }
  }, [mode, rootPath, selectedPrNum, selectedPrUrlOverride, remoteName]);

  useEffect(() => {
    void loadDetail();
    return () => detailAbortRef.current?.abort();
  }, [loadDetail]);

  const loadCompareDiff = useCallback(async () => {
    if (mode !== 'compare' || !rootPath || !context?.currentBranch) return;
    const base = (createBase || context.defaultBase || 'main').trim();
    const head = context.currentBranch;
    if (!base || base === head) {
      setCompareDiff(null);
      return;
    }
    setCompareLoading(true);
    setCompareError(null);
    try {
      const res = await fetchGitDiff({
        root: rootPath,
        scope: 'branch',
        base,
        head,
        contextLines: 3,
      });
      setCompareDiff(res);
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : String(err));
      setCompareDiff(null);
    } finally {
      setCompareLoading(false);
    }
  }, [mode, rootPath, context, createBase]);

  useEffect(() => {
    void loadCompareDiff();
  }, [loadCompareDiff]);

  const filteredPrs = useMemo(() => {
    const all = listData?.prs ?? [];
    const q = searchText.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (p) =>
        String(p.number).includes(q) ||
        p.title.toLowerCase().includes(q) ||
        p.author.toLowerCase().includes(q) ||
        p.headBranch.toLowerCase().includes(q),
    );
  }, [listData, searchText]);

  const handleSelectPr = (pr: PrSummaryItem) => {
    setMode('detail');
    setSelectedPrUrlOverride(null);
    setSelectedPrNum(pr.number);
    setDetailSubTab('overview');
  };

  const handleCheckout = async () => {
    if (!detail || checkingOut) return;
    setCheckingOut(true);
    try {
      const res = await checkoutPrBranch({
        root: rootPath,
        number: detail.pr.number,
        remote: remoteName || undefined,
      });
      onNotify(res.message);
      await onRefreshParent();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setCheckingOut(false);
    }
  };

  const handleMerge = async () => {
    if (!detail || merging) return;
    setMerging(true);
    try {
      await mergePullRequest({
        root: rootPath,
        number: detail.pr.number,
        method: mergeMethod,
        remote: remoteName || undefined,
      });
      onNotify(t('gitStudio.pr.mergedToast', { number: detail.pr.number }));
      await Promise.all([loadList(true), loadDetail(), Promise.resolve(onRefreshParent())]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setMerging(false);
    }
  };

  const handleComment = async () => {
    const text = commentDraft.trim();
    if (!detail || !text || commenting) return;
    setCommenting(true);
    try {
      await commentPullRequest({
        root: rootPath,
        number: detail.pr.number,
        body: text,
        remote: remoteName || undefined,
      });
      setCommentDraft('');
      onNotify(t('gitStudio.pr.commentedToast'));
      await loadDetail();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setCommenting(false);
    }
  };

  const handleCreatePr = async () => {
    if (!createTitle.trim() || creating) return;
    setCreating(true);
    try {
      const created = await createPullRequest({
        root: rootPath,
        title: createTitle.trim(),
        body: createBody,
        head: context?.currentBranch,
        base: (createBase || context?.defaultBase || 'main').trim(),
        draft: createDraft,
        remote: remoteName || undefined,
        pushFirst,
      });
      onNotify(t('gitStudio.pr.createdToast', { number: created.number }));
      setCreateBody('');
      setMode('detail');
      setSelectedPrNum(created.number);
      setSelectedPrUrlOverride(null);
      await loadList(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setCreating(false);
    }
  };

  const handleAiReviewPr = () => {
    if (!onSendToChat || !detail) return;
    const filesList = detail.files
      .slice(0, 25)
      .map((f) => `- \`${f.path}\` (+${f.additions} / -${f.deletions})`)
      .join('\n');
    const prompt = isZh
      ? `请严格审查 PR #${detail.pr.number}：**${detail.pr.title}**（\`${detail.pr.headBranch}\` → \`${detail.pr.baseBranch}\`）\n\n链接：${detail.pr.url}\n\n变更文件：\n${filesList || '- (无文件列表)'}\n\n请重点检查潜在 Bug、安全隐患、并发边界与架构一致性。`
      : `Please rigorously review PR #${detail.pr.number}: **${detail.pr.title}** (\`${detail.pr.headBranch}\` → \`${detail.pr.baseBranch}\`)\n\nURL: ${detail.pr.url}\n\nChanged files:\n${filesList || '- (none)'}\n\nFocus on bugs, security risks, edge cases, and architecture consistency.`;
    onSendToChat(prompt);
  };

  const handleAiFixCi = () => {
    if (!onSendToChat || !detail) return;
    const failed = detail.checks
      .filter((c) => c.state === 'failed' || c.state === 'timedOut')
      .map((c) => `- ${c.name}${c.url ? ` (${c.url})` : ''}`)
      .join('\n');
    const prompt = isZh
      ? `请帮我排查并修复 PR #${detail.pr.number}（\`${detail.pr.headBranch}\`）中失败的 CI 检查：\n\n${failed}`
      : `Please help diagnose and fix the failing CI checks on PR #${detail.pr.number} (\`${detail.pr.headBranch}\`):\n\n${failed}`;
    onSendToChat(prompt);
  };

  const canCreateCompare = Boolean(
    context?.currentBranch && context.defaultBase && context.currentBranch !== context.defaultBase,
  );

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden" data-testid="git-pr-panel">
      {/* Left Resizable Column: Remote, Current Branch Compare, PR List */}
      <div
        className="flex shrink-0 flex-col"
        style={{
          width: `${leftWidth}px`,
          backgroundColor: 'var(--mo-bg-surface)',
        }}
      >
        {/* Remote & Current Branch Header */}
        <div className="shrink-0 space-y-2 border-b p-2.5" style={{ borderColor: 'var(--mo-border-default)' }}>
          <div className="flex items-center justify-between gap-1.5">
            {context && context.remotes.length > 0 ? (
              <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
                {context.remotes.map((r) => {
                  const active = (remoteName || context.primaryRemote?.name) === r.name;
                  return (
                    <button
                      key={r.name}
                      type="button"
                      onClick={() => setRemoteName(r.name)}
                      className="mo-hover shrink-0 cursor-pointer rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
                      style={{
                        borderColor: active ? 'rgba(16, 185, 129, 0.5)' : 'var(--mo-border-default)',
                        backgroundColor: active ? 'rgba(16, 185, 129, 0.12)' : 'transparent',
                        color: active ? '#059669' : 'var(--mo-fg-secondary)',
                      }}
                    >
                      {r.name} · {r.provider}
                    </button>
                  );
                })}
              </div>
            ) : (
              <span className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('gitStudio.pr.noRemotes')}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                void loadContext();
                void loadList(true);
              }}
              className="mo-hover inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded border"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
              title={t('gitStudio.action.refresh')}
            >
              <RefreshCw className={`h-3 w-3 ${loadingList ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {context?.currentBranch && (
            <div
              className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[11px]"
              style={{
                borderColor: 'var(--mo-border-default)',
                backgroundColor: 'var(--mo-bg-canvas)',
              }}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1 font-mono font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                  <GitBranch className="h-3 w-3 shrink-0 text-emerald-500" />
                  <span className="truncate">{context.currentBranch}</span>
                  {context.defaultBase && context.currentBranch !== context.defaultBase && (
                    <span className="shrink-0 opacity-60">→ {context.defaultBase}</span>
                  )}
                </div>
                {canCreateCompare && (
                  <div className="mt-0.5 text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {context.aheadOfBase > 0
                      ? t('gitStudio.pr.aheadBadge', { count: context.aheadOfBase })
                      : t('gitStudio.pr.upToDate')}
                  </div>
                )}
              </div>
              <button
                type="button"
                data-testid="pr-compare-create-btn"
                onClick={() => setMode('compare')}
                className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-[10.5px] font-semibold"
                style={{
                  backgroundColor: mode === 'compare' ? 'var(--mo-send-bg)' : 'var(--mo-bg-elevated)',
                  color: mode === 'compare' ? 'var(--mo-send-fg)' : 'var(--mo-fg-primary)',
                }}
              >
                {t('gitStudio.pr.compareCreate')}
              </button>
            </div>
          )}

          {/* Filter Pills + Search */}
          <div className="flex items-center gap-1">
            {(['open', 'closed', 'all'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStateFilter(st)}
                className="mo-hover flex-1 cursor-pointer rounded-md py-1 text-[10.5px] font-medium"
                style={{
                  backgroundColor: stateFilter === st ? 'var(--mo-bg-elevated)' : 'transparent',
                  color: stateFilter === st ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                }}
              >
                {t(`gitStudio.pr.state.${st}`)}
              </button>
            ))}
          </div>

          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2 h-3 w-3" style={{ color: 'var(--mo-fg-muted)' }} />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={t('gitStudio.pr.searchPlaceholder')}
              className="h-7 w-full rounded-md border bg-transparent pl-7 pr-2 text-xs outline-none"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
            />
          </div>
        </div>

        {/* Auth Hint Banner */}
        {listData && listData.authHint && (
          <div
            className="flex shrink-0 flex-col gap-1 border-b px-3 py-2 text-[10.5px]"
            style={{
              borderColor: 'var(--mo-border-default)',
              backgroundColor: 'var(--mo-diff-badge-mod-bg)',
              color: 'var(--mo-diff-badge-mod-fg)',
            }}
          >
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="leading-snug">{listData.authHint}</span>
            </div>
            {context?.compareUrl && (
              <button
                type="button"
                onClick={() => void openExternalUrl(context.compareUrl!)}
                className="inline-flex cursor-pointer items-center gap-1 self-start font-medium underline"
              >
                <span>{t('gitStudio.pr.openInBrowser')}</span>
                <ExternalLink className="h-2.5 w-2.5" />
              </button>
            )}
          </div>
        )}

        {/* PR List */}
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {loadingList && filteredPrs.length === 0 ? (
            <UiProcessLoader
              variant="panel"
              compactCard
              scene="pr"
              title={t('gitStudio.loading.prTitle')}
              steps={[
                t('gitStudio.loading.stepConnectRemote'),
                t('gitStudio.loading.stepFetchPrs'),
              ]}
            />
          ) : filteredPrs.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('gitStudio.pr.emptyList')}
            </div>
          ) : (
            <div className="space-y-1">
              {filteredPrs.map((pr) => {
                const vis = prStateVisual(pr.state);
                const Icon = vis.icon;
                const active = mode === 'detail' && !selectedPrUrlOverride && selectedPrNum === pr.number;
                return (
                  <button
                    key={pr.number}
                    type="button"
                    data-testid={`pr-list-item-${pr.number}`}
                    onClick={() => handleSelectPr(pr)}
                    className="mo-hover flex w-full cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors"
                    style={{
                      borderColor: active ? 'rgba(16, 185, 129, 0.45)' : 'transparent',
                      backgroundColor: active ? 'var(--mo-bg-elevated)' : 'transparent',
                    }}
                  >
                    <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: vis.color }} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                        <span className="line-clamp-2 leading-snug">{pr.title}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                        <span className="font-mono font-semibold">#{pr.number}</span>
                        <span>{pr.author}</span>
                        <span>·</span>
                        <span>{formatRelativeDate(pr.updatedAt, isZh)}</span>
                        {pr.commentsCount > 0 && (
                          <span className="inline-flex items-center gap-0.5">
                            <MessageSquare className="h-2.5 w-2.5" />
                            {pr.commentsCount}
                          </span>
                        )}
                        {pr.isCurrentBranch && (
                          <span className="rounded bg-emerald-500/15 px-1 text-[9.5px] font-semibold text-emerald-600 dark:text-emerald-400">
                            HEAD
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <SplitResizer
        direction="vertical"
        size={leftWidth}
        min={240}
        max={480}
        defaultSize={320}
        storageKey={PR_LEFT_WIDTH_KEY}
        onChange={setLeftWidth}
      />

      {/* Right Column: PR Detail OR Local Branch Compare & Create */}
      <div
        className="flex min-w-0 flex-1 flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--mo-bg-canvas)' }}
      >
        {mode === 'compare' ? (
          <div className="flex h-full min-h-0 flex-col">
            <div
              className="shrink-0 space-y-2.5 border-b p-3"
              style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <GitPullRequest className="h-4 w-4 text-emerald-500" />
                  <span>{t('gitStudio.pr.createTitle')}</span>
                </div>
                {context?.compareUrl && (
                  <button
                    type="button"
                    onClick={() => void openExternalUrl(context.compareUrl!)}
                    className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-2 text-[10.5px]"
                    style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>{t('gitStudio.pr.openInBrowser')}</span>
                  </button>
                )}
              </div>

              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  value={createTitle}
                  onChange={(e) => setCreateTitle(e.target.value)}
                  placeholder={t('gitStudio.pr.titlePlaceholder')}
                  className="h-8 rounded-md border bg-transparent px-2.5 text-xs outline-none sm:col-span-2"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                />
                <input
                  value={createBase}
                  onChange={(e) => setCreateBase(e.target.value)}
                  placeholder="base (main)"
                  className="h-8 rounded-md border bg-transparent px-2.5 font-mono text-xs outline-none"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                />
              </div>

              <textarea
                value={createBody}
                onChange={(e) => setCreateBody(e.target.value)}
                rows={2}
                placeholder={t('gitStudio.pr.bodyPlaceholder')}
                className="w-full resize-none rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none"
                style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-3">
                  <label className="flex cursor-pointer items-center gap-1.5" style={{ color: 'var(--mo-fg-secondary)' }}>
                    <input
                      type="checkbox"
                      checked={createDraft}
                      onChange={(e) => setCreateDraft(e.target.checked)}
                      className="h-3.5 w-3.5 rounded"
                    />
                    <span>Draft</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5" style={{ color: 'var(--mo-fg-secondary)' }}>
                    <input
                      type="checkbox"
                      checked={pushFirst}
                      onChange={(e) => setPushFirst(e.target.checked)}
                      className="h-3.5 w-3.5 rounded"
                    />
                    <span>{t('gitStudio.pr.pushFirst')}</span>
                  </label>
                </div>
                <button
                  type="button"
                  disabled={creating || !createTitle.trim() || !canCreateCompare}
                  onClick={() => void handleCreatePr()}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-3 text-xs font-semibold disabled:opacity-45"
                  style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
                >
                  {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitPullRequest className="h-3.5 w-3.5" />}
                  <span>{t('gitStudio.pr.submitCreate')}</span>
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-hidden">
              <GitDiffViewer
                diff={compareDiff}
                loading={compareLoading}
                error={compareError}
                onOpenInReader={onOpenInReader}
                emptyLabel={
                  canCreateCompare
                    ? t('gitStudio.pr.noLocalDiff')
                    : t('gitStudio.pr.switchBranchHint')
                }
              />
            </div>
          </div>
        ) : loadingDetail ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{t('gitStudio.common.loading')}</span>
          </div>
        ) : detailError ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-xs text-red-500">
            <AlertTriangle className="h-6 w-6 opacity-80" />
            <span>{detailError}</span>
          </div>
        ) : !detail ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            <GitPullRequest className="h-9 w-9 opacity-30" />
            <span>{t('gitStudio.pr.selectHint')}</span>
            {canCreateCompare && (
              <button
                type="button"
                onClick={() => setMode('compare')}
                className="cursor-pointer rounded-full px-4 py-1.5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
              >
                {t('gitStudio.pr.compareCreate')}
              </button>
            )}
          </div>
        ) : (
          <div className="flex h-full min-h-0 flex-col overflow-hidden">
            {/* PR Detail Header */}
            {(() => {
              const vis = prStateVisual(detail.pr.state);
              const Icon = vis.icon;
              return (
                <div
                  className="shrink-0 space-y-2 border-b p-3"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <Icon className="h-4 w-4 shrink-0" style={{ color: vis.color }} />
                        <span className="font-mono text-xs font-semibold" style={{ color: 'var(--mo-fg-muted)' }}>
                          #{detail.pr.number}
                        </span>
                        <h2 className="truncate text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                          {detail.pr.title}
                        </h2>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                        <span>{detail.pr.author}</span>
                        <span className="rounded px-1.5 py-0 font-mono text-[10.5px]" style={{ backgroundColor: 'var(--mo-bg-elevated)', color: 'var(--mo-fg-secondary)' }}>
                          {detail.pr.headBranch} → {detail.pr.baseBranch}
                        </span>
                        {detail.pr.additions !== undefined && (
                          <span className="font-mono text-[10.5px] font-semibold" style={{ color: 'var(--mo-diff-add-fg)' }}>
                            +{detail.pr.additions}
                          </span>
                        )}
                        {detail.pr.deletions !== undefined && (
                          <span className="font-mono text-[10.5px] font-semibold" style={{ color: 'var(--mo-diff-del-fg)' }}>
                            -{detail.pr.deletions}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await copyTextToClipboard(detail.pr.url);
                          onNotify(t('gitStudio.pr.copiedLink'));
                        }}
                        className="mo-hover inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border"
                        style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                        title={t('gitStudio.pr.copyLink')}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void openExternalUrl(detail.pr.url)}
                        className="mo-hover inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border"
                        style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                        title={t('gitStudio.pr.openInBrowser')}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={checkingOut}
                        onClick={() => void handleCheckout()}
                        className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-medium disabled:opacity-50"
                        style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                      >
                        <GitBranch className="h-3.5 w-3.5" />
                        <span>{t('gitStudio.pr.checkout')}</span>
                      </button>
                      {onSendToChat && (
                        <button
                          type="button"
                          onClick={handleAiReviewPr}
                          className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-medium"
                          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                        >
                          <MessageSquareCode className="h-3.5 w-3.5 text-emerald-500" />
                          <span>{t('gitStudio.pr.aiReview')}</span>
                        </button>
                      )}
                      {onSendToChat && detail.checksSummary.failed > 0 && (
                        <button
                          type="button"
                          onClick={handleAiFixCi}
                          className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-medium"
                          style={{ borderColor: 'var(--mo-diff-error-border)', color: 'var(--mo-diff-error-fg)' }}
                        >
                          <Wrench className="h-3.5 w-3.5" />
                          <span>{t('gitStudio.pr.aiFixCi')}</span>
                        </button>
                      )}
                      {detail.pr.state === 'open' && !detail.pr.conflicts && (
                        <div className="inline-flex items-center overflow-hidden rounded-md border" style={{ borderColor: 'var(--mo-border-default)' }}>
                          <button
                            type="button"
                            onClick={() =>
                              setMergeMethod((m) => (m === 'squash' ? 'merge' : m === 'merge' ? 'rebase' : 'squash'))
                            }
                            className="mo-hover h-7 cursor-pointer px-2 font-mono text-[10.5px]"
                            style={{ color: 'var(--mo-fg-secondary)' }}
                            title="Switch merge method"
                          >
                            {mergeMethod}
                          </button>
                          <button
                            type="button"
                            disabled={merging}
                            onClick={() => void handleMerge()}
                            className="inline-flex h-7 cursor-pointer items-center gap-1 px-2.5 text-[11px] font-semibold disabled:opacity-50"
                            style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
                          >
                            <GitMerge className="h-3.5 w-3.5" />
                            <span>{t('gitStudio.pr.merge')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Detail Sub-tabs */}
                  <div className="flex items-center gap-3 pt-1 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setDetailSubTab('overview')}
                      className="cursor-pointer border-b-2 pb-1"
                      style={{
                        borderColor: detailSubTab === 'overview' ? 'var(--mo-fg-primary)' : 'transparent',
                        color: detailSubTab === 'overview' ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                      }}
                    >
                      {t('gitStudio.pr.subTabOverview')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailSubTab('files')}
                      className="cursor-pointer border-b-2 pb-1"
                      style={{
                        borderColor: detailSubTab === 'files' ? 'var(--mo-fg-primary)' : 'transparent',
                        color: detailSubTab === 'files' ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                      }}
                    >
                      {t('gitStudio.pr.subTabFiles', { count: detail.files.length })}
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Detail Body */}
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {detailSubTab === 'overview' ? (
                <div className="mx-auto max-w-3xl space-y-4">
                  {/* Conflicts Banner */}
                  {detail.pr.conflicts && (
                    <div
                      className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium"
                      style={{
                        backgroundColor: 'var(--mo-diff-error-bg)',
                        borderColor: 'var(--mo-diff-error-border)',
                        color: 'var(--mo-diff-error-fg)',
                      }}
                    >
                      <span>{t('gitStudio.pr.conflictsBanner')}</span>
                    </div>
                  )}

                  {/* Checks Section */}
                  {detail.checks.length > 0 && (
                    <section
                      className="rounded-xl border p-3"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                    >
                      <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                        <span>{t('gitStudio.pr.checksTitle')}</span>
                        <div className="flex items-center gap-2 font-mono text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                          {detail.checksSummary.failed > 0 && (
                            <span style={{ color: '#ef4444' }}>{detail.checksSummary.failed} failed</span>
                          )}
                          {detail.checksSummary.pending > 0 && (
                            <span style={{ color: '#0ea5e9' }}>{detail.checksSummary.pending} pending</span>
                          )}
                          {detail.checksSummary.passed > 0 && (
                            <span style={{ color: '#10b981' }}>{detail.checksSummary.passed} passed</span>
                          )}
                        </div>
                      </div>
                      <div className="space-y-1">
                        {detail.checks.map((c) => {
                          const vis = checkStateVisual(c.state);
                          const CIcon = vis.icon;
                          return (
                            <div
                              key={c.id}
                              className="mo-hover flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <CIcon className="h-3.5 w-3.5 shrink-0" style={{ color: vis.color }} />
                                <span className="truncate">{c.name}</span>
                              </div>
                              {c.url && (
                                <button
                                  type="button"
                                  onClick={() => void openExternalUrl(c.url!)}
                                  className="shrink-0 cursor-pointer text-[10.5px] opacity-65 hover:opacity-100"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Approvals Section */}
                  {(detail.approvalState || detail.reviewers.length > 0) && (
                    <section
                      className="rounded-xl border p-3"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                    >
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span>{t('gitStudio.pr.approvalsTitle')}</span>
                        {detail.approvalState && (
                          <span
                            style={{
                              color:
                                detail.approvalState === 'approved'
                                  ? '#10b981'
                                  : detail.approvalState === 'changesRequested'
                                    ? '#f59e0b'
                                    : 'var(--mo-fg-muted)',
                            }}
                          >
                            {t(`gitStudio.pr.approval.${detail.approvalState}`)}
                          </span>
                        )}
                      </div>
                      {detail.reviewers.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {detail.reviewers.map((r) => {
                            const ok = r.verdict === 'approved';
                            const RIcon = ok ? CircleCheck : CircleAlert;
                            return (
                              <span
                                key={r.login}
                                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]"
                                style={{ borderColor: 'var(--mo-border-default)' }}
                              >
                                <RIcon className="h-3 w-3" style={{ color: ok ? '#10b981' : '#f59e0b' }} />
                                <span>{r.login}</span>
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  )}

                  {/* Description */}
                  {detail.body.trim() && (
                    <section
                      className="rounded-xl border p-3 text-xs leading-relaxed whitespace-pre-wrap"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                    >
                      {formatPrBodyPlainText(detail.body)}
                    </section>
                  )}

                  {/* Comments */}
                  <section className="space-y-2">
                    <div className="text-xs font-semibold" style={{ color: 'var(--mo-fg-secondary)' }}>
                      {t('gitStudio.pr.commentsTitle', { count: detail.comments.length })}
                    </div>
                    {detail.comments.map((cm) => (
                      <div
                        key={cm.id}
                        className="rounded-xl border p-3 text-xs"
                        style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                      >
                        <div className="mb-1 flex flex-wrap items-center gap-2 text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                          <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                            {cm.author}
                          </span>
                          <span>{formatRelativeDate(cm.createdAt, isZh)}</span>
                          {cm.path && (
                            <span className="rounded px-1.5 py-0 font-mono" style={{ backgroundColor: 'var(--mo-bg-elevated)' }}>
                              {cm.path}{cm.line ? `:${cm.line}` : ''}
                            </span>
                          )}
                        </div>
                        <div className="whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--mo-fg-primary)' }}>
                          {cm.body}
                        </div>
                      </div>
                    ))}

                    <div className="space-y-2 pt-2">
                      <textarea
                        value={commentDraft}
                        onChange={(e) => setCommentDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                            e.preventDefault();
                            void handleComment();
                          }
                        }}
                        rows={2}
                        placeholder={t('gitStudio.pr.commentPlaceholder')}
                        className="w-full resize-none rounded-lg border bg-transparent px-3 py-2 text-xs outline-none"
                        style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={commenting || !commentDraft.trim()}
                          onClick={() => void handleComment()}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-3 text-xs font-semibold disabled:opacity-45"
                          style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
                        >
                          <Send className="h-3 w-3" />
                          <span>{t('gitStudio.pr.postComment')}</span>
                        </button>
                      </div>
                    </div>
                  </section>
                </div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-1">
                  {detail.files.length === 0 ? (
                    <div className="py-10 text-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
                      {t('gitStudio.pr.noFiles')}
                    </div>
                  ) : (
                    detail.files.map((f) => {
                      const badge = changeKindShort(f.kind);
                      const color = statusBadgeColor(badge);
                      return (
                        <div
                          key={f.path}
                          className="mo-hover flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] font-bold"
                              style={{ color, backgroundColor: `${color}1f` }}
                            >
                              {badge}
                            </span>
                            <span className="truncate font-mono text-[11.5px]">{f.path}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="font-mono text-[10.5px]" style={{ color: 'var(--mo-diff-add-fg)' }}>
                              +{f.additions}
                            </span>
                            <span className="font-mono text-[10.5px]" style={{ color: 'var(--mo-diff-del-fg)' }}>
                              -{f.deletions}
                            </span>
                            {onOpenInReader && f.kind !== 'deleted' && (
                              <button
                                type="button"
                                onClick={() => onOpenInReader(f.path)}
                                className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-1.5 text-[10.5px]"
                                style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                              >
                                <Code2 className="h-3 w-3" />
                                <span>{t('gitStudio.action.openInReader')}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

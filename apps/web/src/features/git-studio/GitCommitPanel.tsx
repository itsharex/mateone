import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  GitCommitHorizontal,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { GitDiffViewer } from './GitDiffViewer';
import {
  applyGitHunk,
  changeKindShort,
  commitGitChanges,
  discardGitFiles,
  fetchGitDiff,
  stageGitFiles,
  statusBadgeColor,
  unstageGitFiles,
  type DiffHunk,
  type DiffResponse,
  type FileDiff,
  type GitStatusResponse,
  type StatusFileEntry,
} from './gitStudioApi';

type SelectedScope = 'staged' | 'unstaged' | 'untracked';

interface SelectedChange {
  path: string;
  scope: SelectedScope;
}

export interface GitCommitPanelProps {
  rootPath: string;
  status: GitStatusResponse | null;
  onRefresh: () => Promise<void> | void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function GitCommitPanel({
  rootPath,
  status,
  onRefresh,
  onNotify,
}: GitCommitPanelProps) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<SelectedChange | null>(null);
  const [diff, setDiff] = useState<DiffResponse | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [contextLines, setContextLines] = useState(3);
  const [message, setMessage] = useState('');
  const [amend, setAmend] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyHunkKey, setBusyHunkKey] = useState<string | null>(null);
  const [confirmDiscardKey, setConfirmDiscardKey] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState({
    conflicted: true,
    staged: true,
    unstaged: true,
    untracked: true,
  });

  const allGroupsEmpty = useMemo(() => {
    if (!status) return true;
    return (
      status.conflicted.length === 0 &&
      status.staged.length === 0 &&
      status.unstaged.length === 0 &&
      status.untracked.length === 0
    );
  }, [status]);

  // Auto-select first changed file when status changes and current selection vanished.
  useEffect(() => {
    if (!status) {
      setSelected(null);
      setDiff(null);
      return;
    }
    const stillExists =
      selected &&
      ((selected.scope === 'staged' && status.staged.some((f) => f.path === selected.path)) ||
        (selected.scope === 'unstaged' && status.unstaged.some((f) => f.path === selected.path)) ||
        (selected.scope === 'untracked' && status.untracked.some((f) => f.path === selected.path)));
    if (stillExists) return;

    if (status.unstaged.length > 0) {
      setSelected({ path: status.unstaged[0].path, scope: 'unstaged' });
    } else if (status.staged.length > 0) {
      setSelected({ path: status.staged[0].path, scope: 'staged' });
    } else if (status.untracked.length > 0) {
      setSelected({ path: status.untracked[0].path, scope: 'untracked' });
    } else {
      setSelected(null);
      setDiff(null);
    }
  }, [status, selected]);

  const loadDiff = useCallback(async () => {
    if (!rootPath || !selected) {
      setDiff(null);
      return;
    }
    setDiffLoading(true);
    setDiffError(null);
    try {
      const res = await fetchGitDiff({
        root: rootPath,
        scope: selected.scope,
        path: selected.path,
        contextLines,
      });
      setDiff(res);
    } catch (err) {
      setDiffError(err instanceof Error ? err.message : String(err));
      setDiff(null);
    } finally {
      setDiffLoading(false);
    }
  }, [rootPath, selected, contextLines]);

  useEffect(() => {
    void loadDiff();
  }, [loadDiff]);

  const handleStage = async (paths: string[], all = false) => {
    try {
      await stageGitFiles(rootPath, paths, all);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleUnstage = async (paths: string[], all = false) => {
    try {
      await unstageGitFiles(rootPath, paths, all);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleDiscard = async (path: string, isUntracked: boolean) => {
    setConfirmDiscardKey(null);
    try {
      await discardGitFiles(rootPath, [path], isUntracked);
      onNotify(t('gitStudio.commit.discardedToast', { path }));
      await onRefresh();
      await loadDiff();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleHunkAction = async (
    file: FileDiff,
    hunk: DiffHunk,
    action: 'stage' | 'unstage' | 'discard',
  ) => {
    if (!file.fileHeader) return;
    const key = `${file.path}:${hunk.index}`;
    setBusyHunkKey(key);
    try {
      await applyGitHunk({
        root: rootPath,
        path: file.path,
        action,
        fileHeader: file.fileHeader,
        rawPatch: hunk.rawPatch,
      });
      await onRefresh();
      await loadDiff();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyHunkKey(null);
    }
  };

  const handleCommit = async () => {
    const trimmed = message.trim();
    if (!trimmed) {
      onNotify(t('gitStudio.commit.emptyMsgError'), true);
      return;
    }
    const stagedCount = status?.staged.length ?? 0;
    const shouldStageAll = !amend && stagedCount === 0 && !allGroupsEmpty;
    setSubmitting(true);
    try {
      const res = await commitGitChanges({
        root: rootPath,
        message: trimmed,
        amend,
        stageAll: shouldStageAll,
      });
      setMessage('');
      setAmend(false);
      onNotify(
        res.oid
          ? t('gitStudio.commit.committedToast', { oid: res.oid })
          : t('gitStudio.commit.committedPlain'),
      );
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSubmitting(false);
    }
  };

  const renderGroup = (
    key: 'conflicted' | 'staged' | 'unstaged' | 'untracked',
    title: string,
    items: StatusFileEntry[],
    scope: SelectedScope,
    headerAction?: React.ReactNode,
  ) => {
    if (items.length === 0) return null;
    const isOpen = openGroups[key];
    return (
      <div className="border-b" style={{ borderColor: 'var(--mo-border-default)' }}>
        <div
          className="flex items-center justify-between gap-1 px-2.5 py-1.5 text-[11px] font-semibold"
          style={{ color: 'var(--mo-fg-secondary)' }}
        >
          <button
            type="button"
            onClick={() => setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }))}
            className="flex min-w-0 cursor-pointer items-center gap-1"
          >
            {isOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">{title}</span>
            <span
              className="rounded-full px-1.5 text-[10px] font-medium"
              style={{ backgroundColor: 'var(--mo-bg-elevated)', color: 'var(--mo-fg-muted)' }}
            >
              {items.length}
            </span>
          </button>
          {headerAction}
        </div>
        {isOpen && (
          <div className="pb-1">
            {items.map((item) => {
              const badge = changeKindShort(item.kind);
              const color = statusBadgeColor(badge);
              const isSelected = selected?.path === item.path && selected.scope === scope;
              const discardKey = `${key}:${item.path}`;
              const slashIdx = item.path.lastIndexOf('/');
              const fileName = slashIdx >= 0 ? item.path.slice(slashIdx + 1) : item.path;
              const dirPart = slashIdx >= 0 ? item.path.slice(0, slashIdx) : '';
              return (
                <div
                  key={discardKey}
                  className="group flex items-center gap-1.5 px-2.5 py-1 text-xs transition-colors"
                  style={{
                    backgroundColor: isSelected ? 'var(--mo-bg-elevated)' : 'transparent',
                  }}
                >
                  <span
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] font-bold"
                    style={{ color, backgroundColor: `${color}1f` }}
                  >
                    {badge}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelected({ path: item.path, scope })}
                    className="min-w-0 flex-1 cursor-pointer text-left"
                    title={item.oldPath ? `${item.oldPath} → ${item.path}` : item.path}
                  >
                    <div className="truncate text-[11.5px]" style={{ color: 'var(--mo-fg-primary)' }}>
                      {fileName}
                    </div>
                    {dirPart && (
                      <div className="truncate text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                        {dirPart}
                      </div>
                    )}
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100">
                    {key === 'staged' ? (
                      <button
                        type="button"
                        onClick={() => void handleUnstage([item.path])}
                        className="mo-hover inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded"
                        style={{ color: 'var(--mo-fg-muted)' }}
                        title={t('gitStudio.commit.unstage')}
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                    ) : (
                      <>
                        {confirmDiscardKey === discardKey ? (
                          <button
                            type="button"
                            onClick={() => void handleDiscard(item.path, key === 'untracked')}
                            className="inline-flex h-5 cursor-pointer items-center gap-0.5 rounded bg-red-500/15 px-1.5 text-[10px] font-medium text-red-600 dark:text-red-400"
                          >
                            <Check className="h-2.5 w-2.5" />
                            <span>{t('gitStudio.commit.confirm')}</span>
                          </button>
                        ) : (
                          key !== 'conflicted' && (
                            <button
                              type="button"
                              onClick={() => setConfirmDiscardKey(discardKey)}
                              className="mo-hover inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded hover:text-red-500"
                              style={{ color: 'var(--mo-fg-muted)' }}
                              title={t('gitStudio.commit.discard')}
                            >
                              <RotateCcw className="h-3 w-3" />
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => void handleStage([item.path])}
                          className="mo-hover inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded"
                          style={{ color: 'var(--mo-fg-muted)' }}
                          title={t('gitStudio.commit.stage')}
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const stagedCount = status?.staged.length ?? 0;

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden" data-testid="git-commit-panel">
      {/* Left: IDEA-style Changelist + Commit Box */}
      <div
        className="flex w-[320px] shrink-0 flex-col border-r"
        style={{
          borderColor: 'var(--mo-border-default)',
          backgroundColor: 'var(--mo-bg-surface)',
        }}
      >
        <div
          className="flex shrink-0 items-center justify-between border-b px-3 py-2 text-[11px] font-semibold"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
        >
          <span>{t('gitStudio.commit.changesTitle', { count: status?.totalChanges ?? 0 })}</span>
          <div className="flex items-center gap-1">
            {stagedCount > 0 && (
              <button
                type="button"
                onClick={() => void handleUnstage([], true)}
                className="mo-hover cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{ color: 'var(--mo-fg-muted)' }}
              >
                {t('gitStudio.commit.unstageAll')}
              </button>
            )}
            {(status?.unstaged.length ?? 0) + (status?.untracked.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => void handleStage([], true)}
                className="mo-hover cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400"
              >
                {t('gitStudio.commit.stageAll')}
              </button>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {allGroupsEmpty ? (
            <div className="px-4 py-10 text-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('gitStudio.commit.cleanWorkingTree')}
            </div>
          ) : (
            <>
              {renderGroup('conflicted', t('gitStudio.commit.groupConflicted'), status?.conflicted ?? [], 'unstaged')}
              {renderGroup('staged', t('gitStudio.commit.groupStaged'), status?.staged ?? [], 'staged')}
              {renderGroup('unstaged', t('gitStudio.commit.groupUnstaged'), status?.unstaged ?? [], 'unstaged')}
              {renderGroup('untracked', t('gitStudio.commit.groupUntracked'), status?.untracked ?? [], 'untracked')}
            </>
          )}
        </div>

        {/* Commit Composer */}
        <div
          className="shrink-0 space-y-2 border-t p-3"
          style={{
            borderColor: 'var(--mo-border-default)',
            backgroundColor: 'var(--mo-bg-canvas)',
          }}
        >
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleCommit();
              }
            }}
            placeholder={t('gitStudio.commit.messagePlaceholder')}
            rows={3}
            className="w-full resize-none rounded-lg border bg-transparent px-2.5 py-2 text-xs outline-none focus:ring-1"
            style={{
              borderColor: 'var(--mo-border-default)',
              color: 'var(--mo-fg-primary)',
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <label
              className="flex cursor-pointer items-center gap-1.5 text-[11px]"
              style={{ color: 'var(--mo-fg-secondary)' }}
            >
              <input
                type="checkbox"
                checked={amend}
                onChange={(e) => setAmend(e.target.checked)}
                className="h-3.5 w-3.5 rounded"
              />
              <span>{t('gitStudio.commit.amend')}</span>
            </label>
            <button
              type="button"
              disabled={submitting || (!message.trim()) || (!amend && allGroupsEmpty)}
              onClick={() => void handleCommit()}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
              style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
            >
              <GitCommitHorizontal className="h-3.5 w-3.5" />
              <span>
                {submitting
                  ? t('gitStudio.commit.committing')
                  : stagedCount > 0
                    ? t('gitStudio.commit.commitStagedBtn', { count: stagedCount })
                    : t('gitStudio.commit.commitAllBtn')}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Right: Dual Diff Viewer */}
      <div className="min-w-0 flex-1 overflow-hidden">
        <GitDiffViewer
          diff={diff}
          loading={diffLoading}
          error={diffError}
          contextLines={contextLines}
          onContextLinesChange={setContextLines}
          hunkActionKind={
            selected?.scope === 'staged'
              ? 'unstage'
              : selected?.scope === 'unstaged'
                ? 'stage'
                : 'none'
          }
          onHunkAction={(file, hunk, action) => void handleHunkAction(file, hunk, action)}
          busyHunkKey={busyHunkKey}
          emptyLabel={t('gitStudio.commit.selectFileHint')}
        />
      </div>
    </div>
  );
}

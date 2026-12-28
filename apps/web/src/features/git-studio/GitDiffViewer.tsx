import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Columns2,
  FileCode2,
  MinusCircle,
  PlusCircle,
  RotateCcw,
  Rows3,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  changeKindShort,
  statusBadgeColor,
  type DiffHunk,
  type DiffResponse,
  type FileDiff,
  type WordSpan,
} from './gitStudioApi';
import { highlightCodeLine, inferLanguageFromPath } from './syntaxHighlight';

export type DiffViewMode = 'split' | 'unified';

export interface GitDiffViewerProps {
  diff: DiffResponse | null;
  loading?: boolean;
  error?: string | null;
  emptyLabel?: string;
  mode?: DiffViewMode;
  onModeChange?: (mode: DiffViewMode) => void;
  contextLines?: number;
  onContextLinesChange?: (lines: number) => void;
  hunkActionKind?: 'stage' | 'unstage' | 'none';
  onHunkAction?: (file: FileDiff, hunk: DiffHunk, action: 'stage' | 'unstage' | 'discard') => void;
  busyHunkKey?: string | null;
}

function renderSpansOrHighlight(
  text: string,
  spans: WordSpan[] | undefined,
  lang: string | undefined,
  tone: 'del' | 'add' | 'context',
) {
  if (spans && spans.length > 0) {
    const hlBg =
      tone === 'del'
        ? 'rgba(239, 68, 68, 0.30)'
        : tone === 'add'
          ? 'rgba(16, 185, 129, 0.30)'
          : 'transparent';
    return (
      <span>
        {spans.map((sp, i) => (
          <span
            key={i}
            style={sp.changed ? { backgroundColor: hlBg, borderRadius: '2px' } : undefined}
          >
            {sp.text}
          </span>
        ))}
      </span>
    );
  }
  const html = highlightCodeLine(text, lang);
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

export function GitDiffViewer({
  diff,
  loading = false,
  error = null,
  emptyLabel,
  mode: controlledMode,
  onModeChange,
  contextLines = 3,
  onContextLinesChange,
  hunkActionKind = 'none',
  onHunkAction,
  busyHunkKey = null,
}: GitDiffViewerProps) {
  const { t } = useI18n();
  const [internalMode, setInternalMode] = useState<DiffViewMode>('split');
  const mode = controlledMode ?? internalMode;
  const setMode = (next: DiffViewMode) => {
    setInternalMode(next);
    onModeChange?.(next);
  };

  const files = useMemo(() => diff?.files ?? [], [diff]);

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="git-diff-viewer">
      {/* Toolbar */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
        style={{
          borderColor: 'var(--mo-border-default)',
          backgroundColor: 'var(--mo-bg-surface)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          {diff && files.length > 0 ? (
            <>
              <FileCode2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--mo-fg-muted)' }} />
              <span className="truncate font-mono text-[11px] font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                {files.length === 1 ? files[0].path : t('gitStudio.diff.filesCount', { count: files.length })}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                +{diff.totalAdditions}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-red-600 dark:text-red-400">
                -{diff.totalDeletions}
              </span>
            </>
          ) : (
            <span className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('gitStudio.diff.title')}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {onContextLinesChange && (
            <div
              className="inline-flex items-center rounded-md border p-0.5"
              style={{ borderColor: 'var(--mo-border-default)' }}
              role="group"
              aria-label={t('gitStudio.diff.contextLines')}
            >
              {[3, 8, 20].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => onContextLinesChange(n)}
                  className="cursor-pointer rounded px-1.5 py-0.5 font-mono text-[10.5px] font-medium transition-colors"
                  style={{
                    backgroundColor: contextLines === n ? 'var(--mo-bg-elevated)' : 'transparent',
                    color: contextLines === n ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                  }}
                  title={t('gitStudio.diff.contextOption', { n })}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
          <div
            className="inline-flex rounded-md border p-0.5"
            style={{ borderColor: 'var(--mo-border-default)' }}
          >
            <button
              type="button"
              data-testid="diff-mode-split"
              onClick={() => setMode('split')}
              className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors"
              style={{
                backgroundColor: mode === 'split' ? 'var(--mo-bg-elevated)' : 'transparent',
                color: mode === 'split' ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
              }}
              title={t('gitStudio.diff.sideBySide')}
            >
              <Columns2 className="h-3 w-3" />
              <span className="hidden sm:inline">{t('gitStudio.diff.sideBySide')}</span>
            </button>
            <button
              type="button"
              data-testid="diff-mode-unified"
              onClick={() => setMode('unified')}
              className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors"
              style={{
                backgroundColor: mode === 'unified' ? 'var(--mo-bg-elevated)' : 'transparent',
                color: mode === 'unified' ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
              }}
              title={t('gitStudio.diff.unified')}
            >
              <Rows3 className="h-3 w-3" />
              <span className="hidden sm:inline">{t('gitStudio.diff.unified')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-auto font-mono text-[11.5px] leading-[1.55]">
        {loading ? (
          <div className="flex h-full items-center justify-center p-8 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('gitStudio.common.loading')}
          </div>
        ) : error ? (
          <div className="flex h-full items-center justify-center p-8 text-xs text-red-500">
            {error}
          </div>
        ) : !diff || files.length === 0 ? (
          <div className="flex h-full items-center justify-center p-8 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {emptyLabel ?? t('gitStudio.diff.empty')}
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--mo-border-default)' }}>
            {diff.truncated && (
              <div className="flex items-center gap-1.5 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{t('gitStudio.diff.truncatedWarning')}</span>
              </div>
            )}
            {files.map((file) => {
              const lang = inferLanguageFromPath(file.path);
              const badge = changeKindShort(file.kind);
              const color = statusBadgeColor(badge);
              return (
                <div key={`${file.oldPath ?? ''}:${file.path}`} className="min-w-0">
                  {files.length > 1 && (
                    <div
                      className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
                      style={{
                        backgroundColor: 'var(--mo-bg-elevated)',
                        borderColor: 'var(--mo-border-default)',
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] font-bold"
                          style={{ color, backgroundColor: `${color}1f` }}
                        >
                          {badge}
                        </span>
                        <span className="truncate font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                          {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-[10px]">
                        <span className="text-emerald-600 dark:text-emerald-400">+{file.additions}</span>
                        <span className="text-red-600 dark:text-red-400">-{file.deletions}</span>
                      </div>
                    </div>
                  )}

                  {file.binary ? (
                    <div className="px-4 py-6 text-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
                      {t('gitStudio.diff.binaryFile')}
                    </div>
                  ) : file.hunks.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
                      {t('gitStudio.diff.noTextChanges')}
                    </div>
                  ) : (
                    file.hunks.map((hunk) => {
                      const hunkKey = `${file.path}:${hunk.index}`;
                      const isBusy = busyHunkKey === hunkKey;
                      const canHunkOp = hunkActionKind !== 'none' && Boolean(file.fileHeader) && Boolean(onHunkAction);
                      return (
                        <div key={hunkKey} className="min-w-0">
                          <div
                            className="flex items-center justify-between gap-2 border-y px-3 py-1 text-[10.5px]"
                            style={{
                              backgroundColor: 'rgba(14, 165, 233, 0.08)',
                              borderColor: 'var(--mo-border-default)',
                              color: 'var(--mo-fg-muted)',
                            }}
                          >
                            <span className="truncate">{hunk.header}</span>
                            {canHunkOp && (
                              <div className="flex shrink-0 items-center gap-1">
                                {hunkActionKind === 'stage' && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => onHunkAction?.(file, hunk, 'stage')}
                                      className="mo-hover inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 disabled:opacity-50 dark:text-emerald-400"
                                    >
                                      <PlusCircle className="h-3 w-3" />
                                      <span>{t('gitStudio.commit.stageHunk')}</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => onHunkAction?.(file, hunk, 'discard')}
                                      className="mo-hover inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-red-600 disabled:opacity-50 dark:text-red-400"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      <span>{t('gitStudio.commit.discardHunk')}</span>
                                    </button>
                                  </>
                                )}
                                {hunkActionKind === 'unstage' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => onHunkAction?.(file, hunk, 'unstage')}
                                    className="mo-hover inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-600 disabled:opacity-50 dark:text-amber-400"
                                  >
                                    <MinusCircle className="h-3 w-3" />
                                    <span>{t('gitStudio.commit.unstageHunk')}</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {mode === 'split' ? (
                            <div className="w-full min-w-0 overflow-x-auto">
                              <table className="w-full min-w-0 table-fixed border-collapse">
                                <colgroup>
                                  <col className="w-9" />
                                  <col className="w-[calc(50%-2.25rem)]" />
                                  <col className="w-9" />
                                  <col className="w-[calc(50%-2.25rem)]" />
                                </colgroup>
                                <tbody>
                                  {hunk.rows.map((row, rIdx) => {
                                    const leftBg =
                                      row.left.kind === 'del'
                                        ? 'rgba(239, 68, 68, 0.12)'
                                        : row.left.kind === 'empty'
                                          ? 'var(--mo-bg-surface)'
                                          : 'transparent';
                                    const rightBg =
                                      row.right.kind === 'add'
                                        ? 'rgba(16, 185, 129, 0.12)'
                                        : row.right.kind === 'empty'
                                          ? 'var(--mo-bg-surface)'
                                          : 'transparent';
                                    return (
                                      <tr key={rIdx} className="align-top">
                                        <td
                                          className="select-none border-r px-2 py-0 text-right text-[10px]"
                                          style={{
                                            backgroundColor: leftBg,
                                            borderColor: 'var(--mo-border-default)',
                                            color: 'var(--mo-fg-muted)',
                                          }}
                                        >
                                          {row.left.lineNo ?? ''}
                                        </td>
                                        <td
                                          className="overflow-hidden border-r px-2 py-0 whitespace-pre-wrap break-all"
                                          style={{
                                            backgroundColor: leftBg,
                                            borderColor: 'var(--mo-border-default)',
                                            color: 'var(--mo-fg-primary)',
                                          }}
                                        >
                                          {row.left.kind !== 'empty'
                                            ? renderSpansOrHighlight(
                                                row.left.text,
                                                row.left.spans,
                                                lang,
                                                row.left.kind === 'del' ? 'del' : 'context',
                                              )
                                            : ''}
                                        </td>
                                        <td
                                          className="select-none border-r px-2 py-0 text-right text-[10px]"
                                          style={{
                                            backgroundColor: rightBg,
                                            borderColor: 'var(--mo-border-default)',
                                            color: 'var(--mo-fg-muted)',
                                          }}
                                        >
                                          {row.right.lineNo ?? ''}
                                        </td>
                                        <td
                                          className="overflow-hidden px-2 py-0 whitespace-pre-wrap break-all"
                                          style={{
                                            backgroundColor: rightBg,
                                            color: 'var(--mo-fg-primary)',
                                          }}
                                        >
                                          {row.right.kind !== 'empty'
                                            ? renderSpansOrHighlight(
                                                row.right.text,
                                                row.right.spans,
                                                lang,
                                                row.right.kind === 'add' ? 'add' : 'context',
                                              )
                                            : ''}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            <table className="w-full table-fixed border-collapse">
                              <colgroup>
                                <col className="w-11" />
                                <col className="w-11" />
                                <col className="w-5" />
                                <col />
                              </colgroup>
                              <tbody>
                                {hunk.lines.map((line, lIdx) => {
                                  const bg =
                                    line.kind === 'add'
                                      ? 'rgba(16, 185, 129, 0.12)'
                                      : line.kind === 'del'
                                        ? 'rgba(239, 68, 68, 0.12)'
                                        : 'transparent';
                                  const marker =
                                    line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
                                  const markerColor =
                                    line.kind === 'add'
                                      ? '#10b981'
                                      : line.kind === 'del'
                                        ? '#ef4444'
                                        : 'var(--mo-fg-muted)';
                                  return (
                                    <tr key={lIdx} className="align-top" style={{ backgroundColor: bg }}>
                                      <td
                                        className="select-none border-r px-2 py-0 text-right text-[10px]"
                                        style={{
                                          borderColor: 'var(--mo-border-default)',
                                          color: 'var(--mo-fg-muted)',
                                        }}
                                      >
                                        {line.oldLine ?? ''}
                                      </td>
                                      <td
                                        className="select-none border-r px-2 py-0 text-right text-[10px]"
                                        style={{
                                          borderColor: 'var(--mo-border-default)',
                                          color: 'var(--mo-fg-muted)',
                                        }}
                                      >
                                        {line.newLine ?? ''}
                                      </td>
                                      <td
                                        className="select-none px-1 py-0 text-center font-bold"
                                        style={{ color: markerColor }}
                                      >
                                        {marker}
                                      </td>
                                      <td
                                        className="px-2 py-0 whitespace-pre-wrap break-all"
                                        style={{ color: 'var(--mo-fg-primary)' }}
                                      >
                                        {renderSpansOrHighlight(
                                          line.text,
                                          line.spans,
                                          lang,
                                          line.kind === 'del'
                                            ? 'del'
                                            : line.kind === 'add'
                                              ? 'add'
                                              : 'context',
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

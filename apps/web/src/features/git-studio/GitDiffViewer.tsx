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
  type SideBySideRow,
  type DiffLine,
  type WordSpan,
} from './gitStudioApi';
import { highlightCodeLine, inferLanguageFromPath } from './syntaxHighlight';
import { gpuTransformStyle, useVirtualRows } from './useVirtualRows';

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

type FlatDiffItem =
  | { kind: 'truncated-banner' }
  | { kind: 'file-header'; file: FileDiff }
  | { kind: 'notice'; text: string }
  | { kind: 'hunk-header'; file: FileDiff; hunk: DiffHunk }
  | { kind: 'split-row'; lang?: string; row: SideBySideRow }
  | { kind: 'unified-row'; lang?: string; line: DiffLine };

const DIFF_ROW_HEIGHT = 24;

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

  const flatItems = useMemo<FlatDiffItem[]>(() => {
    if (!diff || files.length === 0) return [];
    const items: FlatDiffItem[] = [];
    if (diff.truncated) {
      items.push({ kind: 'truncated-banner' });
    }
    for (const file of files) {
      const lang = inferLanguageFromPath(file.path);
      if (files.length > 1) {
        items.push({ kind: 'file-header', file });
      }
      if (file.binary) {
        items.push({ kind: 'notice', text: t('gitStudio.diff.binaryFile') });
        continue;
      }
      if (file.hunks.length === 0) {
        items.push({ kind: 'notice', text: t('gitStudio.diff.noTextChanges') });
        continue;
      }
      for (const hunk of file.hunks) {
        items.push({ kind: 'hunk-header', file, hunk });
        if (mode === 'split') {
          for (const row of hunk.rows) {
            items.push({ kind: 'split-row', lang, row });
          }
        } else {
          for (const line of hunk.lines) {
            items.push({ kind: 'unified-row', lang, line });
          }
        }
      }
    }
    return items;
  }, [diff, files, mode, t]);

  const virtual = useVirtualRows(flatItems.length, DIFF_ROW_HEIGHT, 24);
  const visibleItems = useMemo(
    () => flatItems.slice(virtual.startIndex, virtual.endIndex),
    [flatItems, virtual.startIndex, virtual.endIndex],
  );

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
              <span
                className="truncate font-mono text-[11px] font-medium"
                style={{ color: 'var(--mo-fg-primary)' }}
                title={files.length === 1 ? files[0].path : undefined}
              >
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

      {/* Virtualized GPU-composited diff viewport */}
      <div
        ref={virtual.containerRef}
        onScroll={virtual.onScroll}
        className="min-h-0 flex-1 overflow-auto font-mono text-[11.5px]"
      >
        {loading ? (
          <div className="flex h-full items-center justify-center p-8 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('gitStudio.common.loading')}
          </div>
        ) : error ? (
          <div className="flex h-full items-center justify-center p-8 text-xs text-red-500">
            {error}
          </div>
        ) : !diff || flatItems.length === 0 ? (
          <div className="flex h-full items-center justify-center p-8 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {emptyLabel ?? t('gitStudio.diff.empty')}
          </div>
        ) : (
          <div
            className="relative min-w-full"
            style={{ height: `${virtual.totalHeight}px` }}
          >
            <div
              className="absolute inset-x-0 top-0"
              style={gpuTransformStyle(virtual.offsetY)}
            >
              {visibleItems.map((item, relIdx) => {
                const key = virtual.startIndex + relIdx;
                if (item.kind === 'truncated-banner') {
                  return (
                    <div
                      key={key}
                      className="flex items-center gap-1.5 bg-amber-500/10 px-3 text-[11px] text-amber-700 dark:text-amber-300"
                      style={{ height: `${DIFF_ROW_HEIGHT}px` }}
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{t('gitStudio.diff.truncatedWarning')}</span>
                    </div>
                  );
                }

                if (item.kind === 'file-header') {
                  const badge = changeKindShort(item.file.kind);
                  const color = statusBadgeColor(badge);
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-2 border-y px-3 text-[11px]"
                      style={{
                        height: `${DIFF_ROW_HEIGHT}px`,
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
                          {item.file.oldPath ? `${item.file.oldPath} → ${item.file.path}` : item.file.path}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-[10px]">
                        <span className="text-emerald-600 dark:text-emerald-400">+{item.file.additions}</span>
                        <span className="text-red-600 dark:text-red-400">-{item.file.deletions}</span>
                      </div>
                    </div>
                  );
                }

                if (item.kind === 'notice') {
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-center px-4 text-[11px]"
                      style={{ height: `${DIFF_ROW_HEIGHT}px`, color: 'var(--mo-fg-muted)' }}
                    >
                      {item.text}
                    </div>
                  );
                }

                if (item.kind === 'hunk-header') {
                  const hunkKey = `${item.file.path}:${item.hunk.index}`;
                  const isBusy = busyHunkKey === hunkKey;
                  const canHunkOp = hunkActionKind !== 'none' && Boolean(item.file.fileHeader) && Boolean(onHunkAction);
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-2 border-y px-3 text-[10.5px]"
                      style={{
                        height: `${DIFF_ROW_HEIGHT}px`,
                        backgroundColor: 'rgba(14, 165, 233, 0.08)',
                        borderColor: 'var(--mo-border-default)',
                        color: 'var(--mo-fg-muted)',
                      }}
                    >
                      <span className="truncate">{item.hunk.header}</span>
                      {canHunkOp && (
                        <div className="flex shrink-0 items-center gap-1">
                          {hunkActionKind === 'stage' && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => onHunkAction?.(item.file, item.hunk, 'stage')}
                                className="mo-hover inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0 text-[10px] font-medium text-emerald-600 disabled:opacity-50 dark:text-emerald-400"
                              >
                                <PlusCircle className="h-3 w-3" />
                                <span>{t('gitStudio.commit.stageHunk')}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => onHunkAction?.(item.file, item.hunk, 'discard')}
                                className="mo-hover inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0 text-[10px] font-medium text-red-600 disabled:opacity-50 dark:text-red-400"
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
                              onClick={() => onHunkAction?.(item.file, item.hunk, 'unstage')}
                              className="mo-hover inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0 text-[10px] font-medium text-amber-600 disabled:opacity-50 dark:text-amber-400"
                            >
                              <MinusCircle className="h-3 w-3" />
                              <span>{t('gitStudio.commit.unstageHunk')}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }

                if (item.kind === 'split-row') {
                  const { row, lang } = item;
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
                    <div
                      key={key}
                      className="grid grid-cols-2 items-center"
                      style={{ height: `${DIFF_ROW_HEIGHT}px`, lineHeight: `${DIFF_ROW_HEIGHT}px` }}
                    >
                      <div
                        className="flex h-full min-w-0 items-center border-r"
                        style={{ backgroundColor: leftBg, borderColor: 'var(--mo-border-default)' }}
                      >
                        <span
                          className="w-10 shrink-0 select-none border-r px-2 text-right text-[10px]"
                          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
                        >
                          {row.left.lineNo ?? ''}
                        </span>
                        <div
                          className="min-w-0 flex-1 overflow-x-hidden px-2 whitespace-pre"
                          style={{ color: 'var(--mo-fg-primary)' }}
                          title={row.left.text || undefined}
                        >
                          {row.left.kind !== 'empty'
                            ? renderSpansOrHighlight(
                                row.left.text,
                                row.left.spans,
                                lang,
                                row.left.kind === 'del' ? 'del' : 'context',
                              )
                            : ''}
                        </div>
                      </div>
                      <div
                        className="flex h-full min-w-0 items-center"
                        style={{ backgroundColor: rightBg }}
                      >
                        <span
                          className="w-10 shrink-0 select-none border-r px-2 text-right text-[10px]"
                          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
                        >
                          {row.right.lineNo ?? ''}
                        </span>
                        <div
                          className="min-w-0 flex-1 overflow-x-hidden px-2 whitespace-pre"
                          style={{ color: 'var(--mo-fg-primary)' }}
                          title={row.right.text || undefined}
                        >
                          {row.right.kind !== 'empty'
                            ? renderSpansOrHighlight(
                                row.right.text,
                                row.right.spans,
                                lang,
                                row.right.kind === 'add' ? 'add' : 'context',
                              )
                            : ''}
                        </div>
                      </div>
                    </div>
                  );
                }

                // unified-row
                const { line, lang } = item;
                const bg =
                  line.kind === 'add'
                    ? 'rgba(16, 185, 129, 0.12)'
                    : line.kind === 'del'
                      ? 'rgba(239, 68, 68, 0.12)'
                      : 'transparent';
                const marker = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
                const markerColor =
                  line.kind === 'add'
                    ? '#10b981'
                    : line.kind === 'del'
                      ? '#ef4444'
                      : 'var(--mo-fg-muted)';
                return (
                  <div
                    key={key}
                    className="flex items-center"
                    style={{
                      height: `${DIFF_ROW_HEIGHT}px`,
                      lineHeight: `${DIFF_ROW_HEIGHT}px`,
                      backgroundColor: bg,
                    }}
                  >
                    <span
                      className="w-10 shrink-0 select-none border-r px-2 text-right text-[10px]"
                      style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
                    >
                      {line.oldLine ?? ''}
                    </span>
                    <span
                      className="w-10 shrink-0 select-none border-r px-2 text-right text-[10px]"
                      style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
                    >
                      {line.newLine ?? ''}
                    </span>
                    <span
                      className="w-5 shrink-0 select-none text-center font-bold"
                      style={{ color: markerColor }}
                    >
                      {marker}
                    </span>
                    <div
                      className="min-w-0 flex-1 overflow-x-hidden px-2 whitespace-pre"
                      style={{ color: 'var(--mo-fg-primary)' }}
                      title={line.text || undefined}
                    >
                      {renderSpansOrHighlight(
                        line.text,
                        line.spans,
                        lang,
                        line.kind === 'del' ? 'del' : line.kind === 'add' ? 'add' : 'context',
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

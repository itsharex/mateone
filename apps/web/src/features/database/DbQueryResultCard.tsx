import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Braces, Copy, Download, Search, Shield, Table2 } from 'lucide-react';
import type { QueryResult } from './dbApi';

export const RESULT_ROW_HEIGHT = 28;
export const RESULT_VIEWPORT_HEIGHT = 288;
export const RESULT_OVERSCAN = 12;

export interface VirtualWindow {
  start: number;
  end: number;
  topPad: number;
  bottomPad: number;
}

export function computeVirtualWindow(
  totalRows: number,
  scrollTop: number,
  viewportHeight = RESULT_VIEWPORT_HEIGHT,
  rowHeight = RESULT_ROW_HEIGHT,
  overscan = RESULT_OVERSCAN,
): VirtualWindow {
  if (totalRows <= 0) {
    return { start: 0, end: 0, topPad: 0, bottomPad: 0 };
  }
  const safeRowH = Math.max(1, rowHeight);
  const safeScroll = Math.max(0, scrollTop);
  const firstVisible = Math.floor(safeScroll / safeRowH);
  const visibleCount = Math.ceil(viewportHeight / safeRowH);
  const start = Math.max(0, firstVisible - overscan);
  const end = Math.min(totalRows, firstVisible + visibleCount + overscan);
  return {
    start,
    end,
    topPad: start * safeRowH,
    bottomPad: Math.max(0, (totalRows - end) * safeRowH),
  };
}

export function formatResultCell(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function escapeCsv(cell: string): string {
  if (cell.includes(',') || cell.includes('"') || cell.includes('\n')) {
    return `"${cell.replace(/"/g, '""')}"`;
  }
  return cell;
}

export function DbQueryResultCard({ result }: { result: QueryResult }) {
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [filterText, setFilterText] = useState('');
  const deferredFilter = useDeferredValue(filterText);
  const [copied, setCopied] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewMode, setViewMode] = useState<'table' | 'json'>('table');
  const rafRef = useRef<number | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setScrollTop(0);
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }, [result]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const filteredRows = useMemo(() => {
    const q = deferredFilter.trim().toLowerCase();
    if (!q) return result.rows;
    return result.rows.filter((row) =>
      row.some((cell) => {
        if (cell === null || cell === undefined) return false;
        const text = typeof cell === 'string' ? cell : formatResultCell(cell);
        return text.toLowerCase().includes(q);
      }),
    );
  }, [result.rows, deferredFilter]);

  const sortedRows = useMemo(() => {
    if (sortCol === null) return filteredRows;
    const copy = [...filteredRows];
    copy.sort((a, b) => {
      const va = a[sortCol];
      const vb = b[sortCol];
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortAsc ? va - vb : vb - va;
      }
      const sa = formatResultCell(va);
      const sb = formatResultCell(vb);
      return sortAsc ? sa.localeCompare(sb) : sb.localeCompare(sa);
    });
    return copy;
  }, [filteredRows, sortCol, sortAsc]);

  const win = useMemo(
    () => computeVirtualWindow(sortedRows.length, scrollTop),
    [sortedRows.length, scrollTop],
  );

  const visibleSlice = useMemo(
    () => sortedRows.slice(win.start, win.end),
    [sortedRows, win.start, win.end],
  );

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setScrollTop(nextTop);
    });
  };

  const handleSort = (idx: number) => {
    if (sortCol === idx) {
      setSortAsc((v) => !v);
    } else {
      setSortCol(idx);
      setSortAsc(true);
    }
  };

  const triggerDownload = (content: string, mime: string, ext: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `query-result-${Date.now()}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const header = result.columns.map(escapeCsv).join(',');
    const body = sortedRows
      .map((row) => row.map((c) => escapeCsv(formatResultCell(c))).join(','))
      .join('\n');
    triggerDownload(`${header}\n${body}`, 'text/csv;charset=utf-8;', 'csv');
  };

  const rowObjects = useMemo(
    () =>
      sortedRows.slice(0, 200).map((row) => {
        const obj: Record<string, unknown> = {};
        result.columns.forEach((col, i) => {
          obj[col] = row[i];
        });
        return obj;
      }),
    [sortedRows, result.columns],
  );

  const handleExportJson = () => {
    const allObjects = sortedRows.map((row) => {
      const obj: Record<string, unknown> = {};
      result.columns.forEach((col, i) => {
        obj[col] = row[i];
      });
      return obj;
    });
    triggerDownload(JSON.stringify(allObjects, null, 2), 'application/json;charset=utf-8;', 'json');
  };

  const handleExportInsertSql = () => {
    const tableMatch = result.executedSql.match(/\bFROM\s+["'`]?([a-zA-Z0-9_.-]+)["'`]?/i);
    const tbl = tableMatch?.[1] || 'target_table';
    const cols = result.columns.join(', ');
    const stmts = sortedRows.map((row) => {
      const vals = row.map((cell) => {
        if (cell === null || cell === undefined) return 'NULL';
        if (typeof cell === 'number' || typeof cell === 'boolean') return String(cell);
        return `'${formatResultCell(cell).replace(/'/g, "''")}'`;
      });
      return `INSERT INTO ${tbl} (${cols}) VALUES (${vals.join(', ')});`;
    });
    triggerDownload(stmts.join('\n'), 'text/sql;charset=utf-8;', 'sql');
  };

  const handleCopySql = () => {
    navigator.clipboard?.writeText(result.executedSql).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const isFiltered = deferredFilter.trim().length > 0;

  return (
    <div
      className="overflow-hidden rounded-xl border text-xs"
      style={{
        borderColor: 'var(--mo-border-default)',
        backgroundColor: 'var(--mo-bg-surface)',
      }}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
        style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Table2 className="h-3.5 w-3.5" style={{ color: 'var(--mo-fg-muted)' }} />
          <span className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
            {isFiltered ? `${sortedRows.length}/${result.rowCount}` : result.rowCount} 行
          </span>
          <span style={{ color: 'var(--mo-fg-muted)' }}>{result.elapsedMs} ms</span>
          {result.limitInjected && (
            <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-medium text-blue-600 dark:text-blue-300">
              Auto LIMIT
            </span>
          )}
          {result.truncated && (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-300">
              已截断
            </span>
          )}
          {result.maskedColumns.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
              <Shield className="h-2.5 w-2.5" />
              脱敏 {result.maskedColumns.length} 列
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {result.rowCount > 20 && (
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2 h-3 w-3 opacity-50" />
              <input
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="筛选结果..."
                className="w-28 rounded-md border py-0.5 pr-1.5 pl-6 text-[11px] outline-none sm:w-36"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-bg-surface)',
                  color: 'var(--mo-fg-primary)',
                }}
              />
            </div>
          )}
          <button
            type="button"
            onClick={() => setViewMode((v) => (v === 'table' ? 'json' : 'table'))}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] hover:opacity-80"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            <Braces className="h-3 w-3" />
            {viewMode === 'table' ? 'JSON 视图' : '表格视图'}
          </button>
          <button
            type="button"
            onClick={handleCopySql}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] hover:opacity-80"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            <Copy className="h-3 w-3" />
            {copied ? '已复制' : '复制 SQL'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] hover:opacity-80"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            <Download className="h-3 w-3" />
            CSV
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] hover:opacity-80"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            JSON
          </button>
          <button
            type="button"
            onClick={handleExportInsertSql}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] hover:opacity-80"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            SQL
          </button>
        </div>
      </div>

      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        className="overflow-auto"
        style={{ maxHeight: RESULT_VIEWPORT_HEIGHT }}
      >
        {result.columns.length === 0 ? (
          <div className="px-3 py-6 text-center" style={{ color: 'var(--mo-fg-muted)' }}>
            无返回列
          </div>
        ) : viewMode === 'json' ? (
          <pre
            className="p-3 font-mono text-[11px] leading-relaxed"
            style={{ color: 'var(--mo-fg-primary)' }}
          >
            {JSON.stringify(rowObjects, null, 2)}
            {sortedRows.length > 200 ? `\n// 仅预览前 200 行，导出 JSON 可获取全部 ${sortedRows.length} 行` : ''}
          </pre>
        ) : (
          <table className="w-full border-collapse text-left font-mono text-[11.5px]">
            <thead
              className="sticky top-0 z-10"
              style={{ backgroundColor: 'var(--mo-bg-elevated)' }}
            >
              <tr>
                {result.columns.map((col, idx) => (
                  <th
                    key={`${col}-${idx}`}
                    onClick={() => handleSort(idx)}
                    className="cursor-pointer border-b px-2.5 py-1.5 font-semibold whitespace-nowrap select-none hover:opacity-80"
                    style={{
                      borderColor: 'var(--mo-border-default)',
                      color: 'var(--mo-fg-primary)',
                    }}
                  >
                    {col}
                    {sortCol === idx ? (sortAsc ? ' ↑' : ' ↓') : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {win.topPad > 0 && (
                <tr aria-hidden="true">
                  <td colSpan={result.columns.length} style={{ height: win.topPad, padding: 0 }} />
                </tr>
              )}
              {visibleSlice.map((row, localIdx) => {
                const absIdx = win.start + localIdx;
                return (
                  <tr
                    key={absIdx}
                    className="border-b last:border-b-0 hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ borderColor: 'var(--mo-border-default)', height: RESULT_ROW_HEIGHT }}
                  >
                    {row.map((cell, cIdx) => {
                      const isNull = cell === null || cell === undefined;
                      const formatted = isNull ? 'NULL' : formatResultCell(cell);
                      return (
                        <td
                          key={cIdx}
                          className="max-w-[260px] truncate px-2.5 py-1 whitespace-nowrap"
                          style={{
                            color: isNull ? 'var(--mo-fg-muted)' : 'var(--mo-fg-secondary)',
                            fontStyle: isNull ? 'italic' : 'normal',
                          }}
                          title={formatted}
                        >
                          {formatted}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {win.bottomPad > 0 && (
                <tr aria-hidden="true">
                  <td colSpan={result.columns.length} style={{ height: win.bottomPad, padding: 0 }} />
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

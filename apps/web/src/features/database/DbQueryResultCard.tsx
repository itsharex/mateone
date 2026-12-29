import { useMemo, useState } from 'react';
import { Copy, Download, Shield, Table2 } from 'lucide-react';
import type { QueryResult } from './dbApi';

function formatCell(value: unknown): string {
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
  const [copied, setCopied] = useState(false);

  const sortedRows = useMemo(() => {
    if (sortCol === null) return result.rows;
    const copy = [...result.rows];
    copy.sort((a, b) => {
      const va = a[sortCol];
      const vb = b[sortCol];
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortAsc ? va - vb : vb - va;
      }
      const sa = formatCell(va);
      const sb = formatCell(vb);
      return sortAsc ? sa.localeCompare(sb) : sb.localeCompare(sa);
    });
    return copy;
  }, [result.rows, sortCol, sortAsc]);

  const handleSort = (idx: number) => {
    if (sortCol === idx) {
      setSortAsc((v) => !v);
    } else {
      setSortCol(idx);
      setSortAsc(true);
    }
  };

  const handleExportCsv = () => {
    const header = result.columns.map(escapeCsv).join(',');
    const body = sortedRows
      .map((row) => row.map((c) => escapeCsv(formatCell(c))).join(','))
      .join('\n');
    const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `query-result-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopySql = () => {
    navigator.clipboard?.writeText(result.executedSql).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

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
            {result.rowCount} 行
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
        </div>
      </div>

      <div className="max-h-72 overflow-auto">
        {result.columns.length === 0 ? (
          <div className="px-3 py-6 text-center" style={{ color: 'var(--mo-fg-muted)' }}>
            无返回列
          </div>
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
              {sortedRows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className="border-b last:border-b-0 hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  {row.map((cell, cIdx) => {
                    const isNull = cell === null || cell === undefined;
                    return (
                      <td
                        key={cIdx}
                        className="max-w-[260px] truncate px-2.5 py-1 whitespace-nowrap"
                        style={{
                          color: isNull ? 'var(--mo-fg-muted)' : 'var(--mo-fg-secondary)',
                          fontStyle: isNull ? 'italic' : 'normal',
                        }}
                        title={formatCell(cell)}
                      >
                        {formatCell(cell)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

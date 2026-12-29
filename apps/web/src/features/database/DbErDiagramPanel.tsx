import { useEffect, useMemo, useState } from 'react';
import { KeyRound, Link2, Loader2, RefreshCw, Search } from 'lucide-react';
import type { TableDetail, TableSummary } from './dbApi';

export interface DbErDiagramPanelProps {
  connectionId: string;
  tables: TableSummary[];
  loadTableDetail: (table: TableSummary) => Promise<TableDetail | null>;
  onSelectTableQuery?: (table: TableSummary) => void;
}

interface EdgeItem {
  fromTable: string;
  fromCol: string;
  toTable: string;
  toCol: string;
}

export function DbErDiagramPanel({
  connectionId,
  tables,
  loadTableDetail,
  onSelectTableQuery,
}: DbErDiagramPanelProps) {
  const [details, setDetails] = useState<TableDetail[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('');

  const loadAll = async () => {
    if (!connectionId || tables.length === 0) {
      setDetails([]);
      return;
    }
    setLoading(true);
    const batch = tables.slice(0, 24);
    const out: TableDetail[] = [];
    const concurrency = 4;
    for (let i = 0; i < batch.length; i += concurrency) {
      const slice = batch.slice(i, i + concurrency);
      const res = await Promise.all(slice.map((t) => loadTableDetail(t).catch(() => null)));
      for (const item of res) {
        if (item) out.push(item);
      }
    }
    setDetails(out);
    setLoading(false);
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionId, tables.length]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return details;
    return details.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.columns.some((c) => c.name.toLowerCase().includes(q)),
    );
  }, [details, filter]);

  const edges = useMemo<EdgeItem[]>(() => {
    const items: EdgeItem[] = [];
    for (const d of details) {
      for (const fk of d.foreignKeys ?? []) {
        items.push({
          fromTable: d.name,
          fromCol: fk.column,
          toTable: fk.refTable,
          toCol: fk.refColumn,
        });
      }
    }
    return items;
  }, [details]);

  if (!connectionId) {
    return (
      <div
        className="rounded-xl border border-dashed px-4 py-10 text-center text-xs"
        style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
      >
        请先选择一个数据源并加载表列表，即可自动生成 ER 关系图。
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="db-er-diagram-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 opacity-50" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="筛选表名或字段名..."
            className="w-56 rounded-lg border py-1.5 pr-2.5 pl-8 text-xs outline-none focus:border-[var(--mo-border-focus)]"
            style={{
              borderColor: 'var(--mo-border-default)',
              backgroundColor: 'var(--mo-bg-surface)',
              color: 'var(--mo-fg-primary)',
            }}
          />
        </div>
        <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
          <span>
            已加载 {details.length}/{Math.min(tables.length, 24)} 表 · {edges.length} 条外键关系
          </span>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 hover:bg-[var(--mo-bg-hover)]"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
            刷新
          </button>
        </div>
      </div>

      {/* Foreign key edge list / SVG summary bar */}
      {edges.length > 0 && (
        <div
          className="rounded-xl border p-2.5"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
        >
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
            <Link2 className="h-3.5 w-3.5 text-blue-500" />
            外键关联关系
          </div>
          <div className="flex flex-wrap gap-1.5">
            {edges.map((e, i) => (
              <span
                key={`${e.fromTable}-${e.fromCol}-${i}`}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10.5px]"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-bg-canvas)',
                  color: 'var(--mo-fg-primary)',
                }}
              >
                <span className="font-semibold text-blue-500">{e.fromTable}</span>
                <span style={{ color: 'var(--mo-fg-muted)' }}>.{e.fromCol}</span>
                <svg width="16" height="8" viewBox="0 0 16 8" className="shrink-0 opacity-70">
                  <line x1="0" y1="4" x2="12" y2="4" stroke="currentColor" strokeWidth="1.2" />
                  <polygon points="12,1 16,4 12,7" fill="currentColor" />
                </svg>
                <span className="font-semibold text-emerald-500">{e.toTable}</span>
                <span style={{ color: 'var(--mo-fg-muted)' }}>.{e.toCol}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Entity cards */}
      {loading && details.length === 0 ? (
        <div
          className="flex items-center justify-center gap-2 rounded-xl border py-10 text-xs"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          正在并行读取表结构与外键...
        </div>
      ) : filtered.length === 0 ? (
        <div
          className="rounded-xl border border-dashed px-4 py-10 text-center text-xs"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
        >
          暂无匹配的表结构。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((tb) => {
            const fkSet = new Set((tb.foreignKeys ?? []).map((fk) => fk.column));
            return (
              <div
                key={`${tb.schema}.${tb.name}`}
                className="overflow-hidden rounded-xl border text-xs"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-bg-surface)',
                }}
              >
                <div
                  className="flex items-center justify-between gap-2 border-b px-3 py-2"
                  style={{
                    borderColor: 'var(--mo-border-default)',
                    backgroundColor: 'var(--mo-bg-elevated)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onSelectTableQuery?.({
                        schema: tb.schema,
                        name: tb.name,
                        tableType: 'TABLE',
                        estimatedRows: tb.estimatedRows,
                      })
                    }
                    className="cursor-pointer truncate font-mono font-semibold hover:text-blue-500"
                    style={{ color: 'var(--mo-fg-primary)' }}
                    title="点击生成 SELECT 查询"
                  >
                    {tb.name}
                  </button>
                  <span className="shrink-0 text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {tb.columns.length} 列
                  </span>
                </div>
                <div className="divide-y" style={{ borderColor: 'var(--mo-border-default)' }}>
                  {tb.columns.slice(0, 12).map((col) => {
                    const isFk = fkSet.has(col.name);
                    return (
                      <div
                        key={col.name}
                        className="flex items-center justify-between gap-2 px-3 py-1 font-mono text-[11px]"
                        style={{ borderColor: 'var(--mo-border-default)' }}
                      >
                        <span className="flex min-w-0 items-center gap-1 truncate" style={{ color: 'var(--mo-fg-primary)' }}>
                          {col.isPrimaryKey && (
                            <KeyRound className="h-3 w-3 shrink-0 text-amber-500" />
                          )}
                          {isFk && <Link2 className="h-3 w-3 shrink-0 text-blue-500" />}
                          <span className="truncate">{col.name}</span>
                        </span>
                        <span className="shrink-0 text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                          {col.dataType}
                        </span>
                      </div>
                    );
                  })}
                  {tb.columns.length > 12 && (
                    <div
                      className="px-3 py-1 text-center text-[10px]"
                      style={{ color: 'var(--mo-fg-muted)' }}
                    >
                      … 还有 {tb.columns.length - 12} 列
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

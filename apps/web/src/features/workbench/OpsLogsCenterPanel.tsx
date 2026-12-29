import { useState } from 'react';
import { Loader2, Search, Sparkles } from 'lucide-react';
import { queryUnifiedLogs, type UnifiedLogEntry } from './workbenchApi';

export interface OpsLogsCenterPanelProps {
  onAttachToChat?: (prompt: string) => void;
}

export function OpsLogsCenterPanel({ onAttachToChat }: OpsLogsCenterPanelProps) {
  const [source, setSource] = useState<'db_audit' | 'docker' | 'k8s' | 'file'>('db_audit');
  const [target, setTarget] = useState('');
  const [namespace, setNamespace] = useState('default');
  const [level, setLevel] = useState('ALL');
  const [search, setSearch] = useState('');
  const [traceId, setTraceId] = useState('');
  const [busy, setBusy] = useState(false);
  const [entries, setEntries] = useState<UnifiedLogEntry[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const handleQuery = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await queryUnifiedLogs({
        source,
        target: target.trim() || undefined,
        namespace: source === 'k8s' ? namespace.trim() : undefined,
        level,
        search: search.trim() || undefined,
        traceId: traceId.trim() || undefined,
        limit: 200,
      });
      setEntries(res.entries);
      setTotalMatched(res.totalMatched);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 p-4 text-xs" data-testid="ops-logs-center-panel">
      <div
        className="space-y-2 rounded-xl border p-3"
        style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={source}
            onChange={(e) => setSource(e.target.value as 'db_audit' | 'docker' | 'k8s' | 'file')}
            className="rounded-lg border px-2.5 py-1.5 outline-none"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)', color: 'var(--mo-fg-primary)' }}
          >
            <option value="db_audit">数据库安全审计日志</option>
            <option value="docker">Docker 容器日志</option>
            <option value="k8s">K8s Pod 日志</option>
            <option value="file">本地日志文件 (.log/.jsonl)</option>
          </select>
          {source === 'k8s' && (
            <input
              value={namespace}
              onChange={(e) => setNamespace(e.target.value)}
              placeholder="namespace"
              className="w-28 rounded-lg border px-2.5 py-1.5 font-mono outline-none"
              style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)', color: 'var(--mo-fg-primary)' }}
            />
          )}
          <input
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder={
              source === 'db_audit'
                ? '可选：connectionId'
                : source === 'docker'
                  ? '容器名或 ID'
                  : source === 'k8s'
                    ? 'Pod 名称'
                    : '/path/to/app.log'
            }
            className="min-w-[180px] flex-1 rounded-lg border px-2.5 py-1.5 font-mono outline-none"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)', color: 'var(--mo-fg-primary)' }}
          />
          <select
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            className="rounded-lg border px-2.5 py-1.5 outline-none"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)', color: 'var(--mo-fg-primary)' }}
          >
            <option value="ALL">全部级别</option>
            <option value="ERROR">ERROR</option>
            <option value="WARN">WARN</option>
            <option value="INFO">INFO</option>
            <option value="DEBUG">DEBUG</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="关键字过滤..."
            className="flex-1 rounded-lg border px-2.5 py-1.5 outline-none"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)', color: 'var(--mo-fg-primary)' }}
          />
          <input
            value={traceId}
            onChange={(e) => setTraceId(e.target.value)}
            placeholder="TraceID / RequestID"
            className="w-44 rounded-lg border px-2.5 py-1.5 font-mono outline-none"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)', color: 'var(--mo-fg-primary)' }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleQuery()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-medium text-white disabled:opacity-50"
            style={{ backgroundColor: 'var(--mo-accent-primary)' }}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
            检索日志
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-red-500">
          {error}
        </div>
      )}

      <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
        <span>匹配 {totalMatched} 条（展示 {entries.length} 条）</span>
        {onAttachToChat && entries.length > 0 && (
          <button
            type="button"
            onClick={() =>
              onAttachToChat(
                `请分析以下日志报错并定位可能的代码根因与修复方案：\n${entries
                  .slice(0, 25)
                  .map((e) => `[${e.level}] ${e.raw}`)
                  .join('\n')}`,
              )
            }
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 hover:bg-[var(--mo-bg-hover)]"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
          >
            <Sparkles className="h-3 w-3" /> 交给 AI 归因报错
          </button>
        )}
      </div>

      <div className="space-y-1.5">
        {entries.map((e, i) => {
          const badge =
            e.level === 'ERROR'
              ? 'bg-red-500/15 text-red-500'
              : e.level === 'WARN'
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                : 'bg-blue-500/12 text-blue-600 dark:text-blue-300';
          return (
            <div
              key={i}
              className="rounded-lg border p-2 font-mono text-[11px]"
              style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded px-1.5 py-0.2 text-[10px] font-semibold ${badge}`}>
                  {e.level}
                </span>
                {e.ts && <span className="opacity-60">{e.ts}</span>}
                {e.traceId && (
                  <button
                    type="button"
                    onClick={() => setTraceId(e.traceId ?? '')}
                    className="cursor-pointer rounded bg-violet-500/12 px-1.5 py-0.2 text-[10px] text-violet-600 dark:text-violet-300"
                    title="按此 TraceID 串联过滤"
                  >
                    trace:{e.traceId}
                  </button>
                )}
              </div>
              {e.json ? (
                <details className="mt-1">
                  <summary className="cursor-pointer truncate opacity-90">{e.raw}</summary>
                  <pre
                    className="mt-1 overflow-auto rounded-md border p-2 text-[10.5px]"
                    style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)' }}
                  >
                    {JSON.stringify(e.json, null, 2)}
                  </pre>
                </details>
              ) : (
                <div className="mt-1 break-all opacity-90">{e.raw}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

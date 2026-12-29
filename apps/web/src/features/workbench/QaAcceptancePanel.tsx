import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Play,
  Sparkles,
} from 'lucide-react';
import {
  extractPrdAcceptanceCriteria,
  parseHarCapture,
  type HarCallItem,
  type PrdAcceptanceItem,
} from './workbenchApi';

export interface QaAcceptancePanelProps {
  mode: 'har' | 'prd';
  onSendToApiRunner?: (req: { method: string; url: string; headers: Record<string, string>; body: string }) => void;
  onAttachToChat?: (prompt: string) => void;
}

export function QaAcceptancePanel({ mode, onSendToApiRunner, onAttachToChat }: QaAcceptancePanelProps) {
  // HAR state
  const [baseHarText, setBaseHarText] = useState('');
  const [candHarText, setCandHarText] = useState('');
  const [onlySlowOrFail, setOnlySlowOrFail] = useState(false);
  const [harErr, setHarErr] = useState<string | null>(null);

  // PRD state
  const [prdText, setPrdText] = useState('');
  const [criteria, setCriteria] = useState<PrdAcceptanceItem[]>([]);

  const parsedBase = useMemo<HarCallItem[]>(() => {
    if (!baseHarText.trim()) return [];
    try {
      setHarErr(null);
      return parseHarCapture(baseHarText);
    } catch (e) {
      setHarErr(e instanceof Error ? e.message : String(e));
      return [];
    }
  }, [baseHarText]);

  const parsedCand = useMemo<HarCallItem[]>(() => {
    if (!candHarText.trim()) return [];
    try {
      return parseHarCapture(candHarText);
    } catch {
      return [];
    }
  }, [candHarText]);

  const visibleHar = useMemo(() => {
    if (!onlySlowOrFail) return parsedBase;
    return parsedBase.filter((it) => it.status >= 400 || it.timeMs >= 500);
  }, [parsedBase, onlySlowOrFail]);

  const harDiff = useMemo(() => {
    if (parsedBase.length === 0 || parsedCand.length === 0) return [];
    const candMap = new Map<string, HarCallItem>();
    for (const c of parsedCand) candMap.set(`${c.method} ${c.url}`, c);
    return parsedBase
      .map((b) => {
        const key = `${b.method} ${b.url}`;
        const c = candMap.get(key);
        if (!c) return { key, statusChanged: true, before: b.status, after: 0, deltaMs: -b.timeMs };
        return {
          key,
          statusChanged: b.status !== c.status,
          before: b.status,
          after: c.status,
          deltaMs: c.timeMs - b.timeMs,
        };
      })
      .filter((d) => d.statusChanged || Math.abs(d.deltaMs) >= 100);
  }, [parsedBase, parsedCand]);

  const exportPrdMarkdown = () => {
    const md = [
      '# PRD 验收清单报告',
      '',
      ...criteria.map((c) => {
        const mark = c.status === 'pass' ? 'x' : c.status === 'blocked' ? '!' : ' ';
        return `- [${mark}] **[${c.category}]** ${c.text}`;
      }),
    ].join('\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `prd-acceptance-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (mode === 'har') {
    return (
      <div className="space-y-3 text-xs">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              主抓包 / Baseline HAR JSON
            </span>
            <textarea
              rows={6}
              value={baseHarText}
              onChange={(e) => setBaseHarText(e.target.value)}
              placeholder='粘贴浏览器 DevTools 导出的 .har JSON 内容...'
              className="w-full rounded-xl border p-2.5 font-mono text-[11px] outline-none"
              style={{
                borderColor: 'var(--mo-border-default)',
                backgroundColor: 'var(--mo-bg-surface)',
                color: 'var(--mo-fg-primary)',
              }}
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              对比抓包 / Candidate HAR JSON（可选）
            </span>
            <textarea
              rows={6}
              value={candHarText}
              onChange={(e) => setCandHarText(e.target.value)}
              placeholder='粘贴修改后的 .har JSON 自动对比状态码与耗时变化...'
              className="w-full rounded-xl border p-2.5 font-mono text-[11px] outline-none"
              style={{
                borderColor: 'var(--mo-border-default)',
                backgroundColor: 'var(--mo-bg-surface)',
                color: 'var(--mo-fg-primary)',
              }}
            />
          </label>
        </div>

        {harErr && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-red-500">
            {harErr}
          </div>
        )}

        {harDiff.length > 0 && (
          <div
            className="space-y-1.5 rounded-xl border p-3"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
          >
            <div className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              接口对比差异（{harDiff.length}）
            </div>
            {harDiff.map((d, i) => (
              <div
                key={i}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 font-mono text-[11px]"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)' }}
              >
                <span className="truncate">{d.key}</span>
                <span className={d.statusChanged ? 'text-red-500' : 'text-amber-500'}>
                  {d.before} → {d.after || 'MISSING'} · {d.deltaMs >= 0 ? `+${d.deltaMs}` : d.deltaMs}ms
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex cursor-pointer items-center gap-1.5" style={{ color: 'var(--mo-fg-secondary)' }}>
            <input
              type="checkbox"
              checked={onlySlowOrFail}
              onChange={(e) => setOnlySlowOrFail(e.target.checked)}
            />
            仅显示失败（≥400）或慢请求（≥500ms）
          </label>
          {onAttachToChat && visibleHar.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onAttachToChat(
                  `请分析以下 HAR 抓包中的异常/慢接口并生成 Bug 复现报告与修复建议：\n${visibleHar
                    .slice(0, 15)
                    .map((h) => `- ${h.method} ${h.url} -> ${h.status} (${h.timeMs}ms)`)
                    .join('\n')}`,
                )
              }
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-medium text-white"
              style={{ backgroundColor: 'var(--mo-accent-primary)' }}
            >
              <Sparkles className="h-3 w-3" /> 打包 Bug 报告 / 交 AI 修复
            </button>
          )}
        </div>

        <div className="space-y-1.5">
          {visibleHar.map((it) => (
            <div
              key={it.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 font-mono text-[11px]"
              style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
            >
              <div className="min-w-0 flex-1 truncate">
                <span className="mr-2 font-semibold text-blue-500">{it.method}</span>
                <span
                  className={`mr-2 rounded px-1 py-0.2 ${
                    it.status >= 400
                      ? 'bg-red-500/15 text-red-500'
                      : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300'
                  }`}
                >
                  {it.status}
                </span>
                <span style={{ color: 'var(--mo-fg-primary)' }}>{it.url}</span>
              </div>
              <div className="flex items-center gap-2">
                <span style={{ color: 'var(--mo-fg-muted)' }}>{it.timeMs} ms</span>
                {onSendToApiRunner && (
                  <button
                    type="button"
                    onClick={() =>
                      onSendToApiRunner({
                        method: it.method,
                        url: it.url,
                        headers: it.reqHeaders,
                        body: it.reqBody,
                      })
                    }
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 hover:bg-[var(--mo-bg-hover)]"
                    style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                  >
                    <Play className="h-2.5 w-2.5" /> 发往 API 调试
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs">
      <div
        className="space-y-2 rounded-xl border p-3"
        style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
      >
        <div className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
          粘贴 PRD 需求正文，智能拆解结构化验收清单 (AC)
        </div>
        <textarea
          rows={5}
          value={prdText}
          onChange={(e) => setPrdText(e.target.value)}
          placeholder="- 用户登录支持手机号验证码，错误超过 5 次锁定 15 分钟\n- 列表页 P95 响应耗时不超过 500ms\n- 导出 CSV 需要脱敏身份证与手机号"
          className="w-full rounded-lg border p-2.5 text-xs outline-none"
          style={{
            borderColor: 'var(--mo-border-default)',
            backgroundColor: 'var(--mo-bg-canvas)',
            color: 'var(--mo-fg-primary)',
          }}
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setCriteria(extractPrdAcceptanceCriteria(prdText))}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
            style={{ backgroundColor: 'var(--mo-accent-primary)' }}
          >
            <ClipboardCheck className="h-3.5 w-3.5" /> 智能拆解 AC
          </button>
          {criteria.length > 0 && (
            <>
              <button
                type="button"
                onClick={exportPrdMarkdown}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs"
                style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
              >
                <Download className="h-3.5 w-3.5" /> 导出报告
              </button>
              {onAttachToChat && (
                <button
                  type="button"
                  onClick={() =>
                    onAttachToChat(
                      `请对照当前仓库代码与 PR 改动，逐条检查以下 PRD 验收标准是否已覆盖并指出缺失项：\n${criteria
                        .map((c, i) => `${i + 1}. [${c.category}] ${c.text}`)
                        .join('\n')}`,
                    )
                  }
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                >
                  <Sparkles className="h-3.5 w-3.5" /> 交给 AI 对照代码查漏
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {criteria.length > 0 && (
        <div className="space-y-1.5">
          {criteria.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5"
              style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {item.status === 'pass' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                ) : item.status === 'blocked' ? (
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
                ) : (
                  <span className="h-3.5 w-3.5 shrink-0 rounded-full border opacity-50" />
                )}
                <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[10px] uppercase dark:bg-white/10">
                  {item.category}
                </span>
                <span style={{ color: 'var(--mo-fg-primary)' }}>{item.text}</span>
              </div>
              <select
                value={item.status}
                onChange={(e) => {
                  const st = e.target.value as PrdAcceptanceItem['status'];
                  setCriteria((prev) => prev.map((c) => (c.id === item.id ? { ...c, status: st } : c)));
                }}
                className="rounded-md border px-2 py-1 text-[11px]"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-bg-canvas)',
                  color: 'var(--mo-fg-primary)',
                }}
              >
                <option value="todo">待测</option>
                <option value="pass">通过</option>
                <option value="blocked">阻塞</option>
              </select>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

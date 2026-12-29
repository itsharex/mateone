import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Trash2, Wrench, X } from 'lucide-react';
import {
  decodeJwtToken,
  describeCronAndNextRuns,
  diffJsonObjects,
  killListeningPort,
  listListeningPorts,
  type ListeningPortEntry,
} from './workbenchApi';

export const OPEN_DEV_TOOLKIT_EVENT = 'mateone:open-dev-toolkit';

type ToolkitTab = 'jwt' | 'cron' | 'json' | 'regex' | 'codec' | 'ports';

export function DevToolkitModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<ToolkitTab>('jwt');

  // JWT
  const [jwtInput, setJwtInput] = useState('');
  // Cron
  const [cronExpr, setCronExpr] = useState('*/15 9-18 * * 1-5');
  // JSON
  const [jsonA, setJsonA] = useState('{\n  "version": "1.0",\n  "enabled": true\n}');
  const [jsonB, setJsonB] = useState('{\n  "version": "1.1",\n  "enabled": false,\n  "owner": "mate"\n}');
  // Regex
  const [regexPat, setRegexPat] = useState('([a-z0-9_]+)=(\\d+)');
  const [regexFlags, setRegexFlags] = useState('gi');
  const [regexText, setRegexText] = useState('user_id=42 order_id=99');
  // Codec / Timestamp
  const [codecInput, setCodecInput] = useState('hello mateone');
  const [codecOut, setCodecOut] = useState('');
  const [tsInput, setTsInput] = useState(() => String(Math.floor(Date.now() / 1000)));
  // Ports
  const [ports, setPorts] = useState<ListeningPortEntry[]>([]);
  const [portFilter, setPortFilter] = useState('');
  const [portBusy, setPortBusy] = useState(false);
  const [portMsg, setPortMsg] = useState<string | null>(null);
  const [confirmKill, setConfirmKill] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const loadPorts = async () => {
    setPortBusy(true);
    setPortMsg(null);
    try {
      const res = await listListeningPorts();
      setPorts(res.ports);
    } catch (e) {
      setPortMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setPortBusy(false);
    }
  };

  useEffect(() => {
    if (open && tab === 'ports') void loadPorts();
  }, [open, tab]);

  const jwtParsed = useMemo(() => {
    if (!jwtInput.trim()) return null;
    try {
      return { ok: true as const, data: decodeJwtToken(jwtInput) };
    } catch (e) {
      return { ok: false as const, err: e instanceof Error ? e.message : String(e) };
    }
  }, [jwtInput]);

  const cronInfo = useMemo(() => describeCronAndNextRuns(cronExpr), [cronExpr]);

  const jsonDiff = useMemo(() => {
    try {
      const a = JSON.parse(jsonA);
      const b = JSON.parse(jsonB);
      return { ok: true as const, lines: diffJsonObjects(a, b) };
    } catch (e) {
      return { ok: false as const, err: e instanceof Error ? e.message : String(e) };
    }
  }, [jsonA, jsonB]);

  const regexMatches = useMemo(() => {
    if (!regexPat) return [];
    try {
      const flags = regexFlags.includes('g') ? regexFlags : `${regexFlags}g`;
      const re = new RegExp(regexPat, flags);
      return Array.from(regexText.matchAll(re)).slice(0, 50);
    } catch {
      return [];
    }
  }, [regexPat, regexFlags, regexText]);

  const tsPreview = useMemo(() => {
    const num = Number(tsInput.trim());
    if (!Number.isFinite(num)) return '请输入合法时间戳数字';
    const ms = tsInput.trim().length <= 10 ? num * 1000 : num;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? '无效日期' : `${d.toISOString()}  |  ${d.toLocaleString()}`;
  }, [tsInput]);

  const filteredPorts = useMemo(() => {
    const q = portFilter.trim().toLowerCase();
    if (!q) return ports;
    return ports.filter(
      (p) =>
        String(p.port).includes(q) ||
        p.processName.toLowerCase().includes(q) ||
        p.command.toLowerCase().includes(q),
    );
  }, [ports, portFilter]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-testid="dev-toolkit-modal"
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--mo-bg-canvas)',
          borderColor: 'var(--mo-border-default)',
          boxShadow: 'var(--mo-popover-shadow)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
        >
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4" style={{ color: 'var(--mo-accent-primary)' }} />
            <span className="text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              极客离线工具箱
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1 hover:bg-[var(--mo-bg-hover)]"
            style={{ color: 'var(--mo-fg-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          className="flex flex-wrap gap-1 border-b px-4 pt-2 text-xs"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
        >
          {(
            [
              ['jwt', 'JWT 解析'],
              ['cron', 'Cron 预览'],
              ['json', 'JSON Diff'],
              ['regex', '正则测试'],
              ['codec', '编解码 / 时间戳'],
              ['ports', '本机端口'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className="cursor-pointer border-b-2 px-3 pb-2 font-medium"
              style={{
                borderColor: tab === id ? 'var(--mo-accent-primary)' : 'transparent',
                color: tab === id ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 text-xs">
          {tab === 'jwt' && (
            <div className="space-y-3">
              <textarea
                rows={4}
                value={jwtInput}
                onChange={(e) => setJwtInput(e.target.value)}
                placeholder="粘贴 JWT Token（自动剔除 Bearer 前缀，纯本地解析不联网）"
                className="w-full rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
              />
              {jwtParsed && !jwtParsed.ok && (
                <div className="text-red-500">{jwtParsed.err}</div>
              )}
              {jwtParsed?.ok && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <div className="mb-1 font-semibold">Header</div>
                    <pre className="rounded-lg border p-2.5 font-mono text-[11px]" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}>
                      {JSON.stringify(jwtParsed.data.header, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between font-semibold">
                      <span>Payload</span>
                      {jwtParsed.data.expired !== null && (
                        <span className={jwtParsed.data.expired ? 'text-red-500' : 'text-emerald-500'}>
                          {jwtParsed.data.expired ? '已过期' : '有效'} ({jwtParsed.data.expiresAtIso})
                        </span>
                      )}
                    </div>
                    <pre className="rounded-lg border p-2.5 font-mono text-[11px]" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}>
                      {JSON.stringify(jwtParsed.data.payload, null, 2)}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'cron' && (
            <div className="space-y-3">
              <input
                value={cronExpr}
                onChange={(e) => setCronExpr(e.target.value)}
                className="w-full rounded-xl border px-3 py-2 font-mono text-sm outline-none"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
              />
              <div style={{ color: cronInfo.valid ? 'var(--mo-fg-secondary)' : '#ef4444' }}>
                {cronInfo.description}
              </div>
              {cronInfo.nextRuns.length > 0 && (
                <div className="space-y-1">
                  <div className="font-semibold">接下来 5 次触发时间（UTC ISO）</div>
                  {cronInfo.nextRuns.map((t) => (
                    <div
                      key={t}
                      className="rounded-md border px-2.5 py-1.5 font-mono text-[11px]"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                    >
                      {t}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'json' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <textarea
                  rows={7}
                  value={jsonA}
                  onChange={(e) => setJsonA(e.target.value)}
                  className="rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
                />
                <textarea
                  rows={7}
                  value={jsonB}
                  onChange={(e) => setJsonB(e.target.value)}
                  className="rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
                />
              </div>
              {!jsonDiff.ok ? (
                <div className="text-red-500">{jsonDiff.err}</div>
              ) : jsonDiff.lines.length === 0 ? (
                <div className="text-emerald-500">结构完全一致，无差异。</div>
              ) : (
                <div className="space-y-1 font-mono text-[11px]">
                  {jsonDiff.lines.map((l, i) => (
                    <div
                      key={i}
                      className="rounded-md border px-2.5 py-1"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                    >
                      <span
                        className={`mr-2 font-semibold uppercase ${
                          l.kind === 'added'
                            ? 'text-emerald-500'
                            : l.kind === 'removed'
                              ? 'text-red-500'
                              : 'text-amber-500'
                        }`}
                      >
                        {l.kind}
                      </span>
                      <span>{l.path}: </span>
                      <span className="opacity-75">
                        {l.before !== undefined ? JSON.stringify(l.before) : ''}{' '}
                        {l.kind === 'changed' ? '→ ' : ''}
                        {l.after !== undefined ? JSON.stringify(l.after) : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'regex' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  value={regexPat}
                  onChange={(e) => setRegexPat(e.target.value)}
                  className="flex-1 rounded-lg border px-2.5 py-1.5 font-mono outline-none"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
                />
                <input
                  value={regexFlags}
                  onChange={(e) => setRegexFlags(e.target.value)}
                  className="w-16 rounded-lg border px-2 py-1.5 font-mono outline-none"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
                />
              </div>
              <textarea
                rows={4}
                value={regexText}
                onChange={(e) => setRegexText(e.target.value)}
                className="w-full rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
              />
              <div className="space-y-1 font-mono text-[11px]">
                <div className="font-semibold">匹配结果（{regexMatches.length}）</div>
                {regexMatches.map((m, i) => (
                  <div
                    key={i}
                    className="rounded-md border px-2 py-1"
                    style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                  >
                    #{i + 1}: <b>{m[0]}</b> {m.length > 1 ? ` · groups: ${JSON.stringify(m.slice(1))}` : ''}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'codec' && (
            <div className="space-y-3">
              <textarea
                rows={3}
                value={codecInput}
                onChange={(e) => setCodecInput(e.target.value)}
                className="w-full rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
              />
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setCodecOut(btoa(unescape(encodeURIComponent(codecInput))))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  Base64 编码
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      setCodecOut(decodeURIComponent(escape(atob(codecInput.trim()))));
                    } catch {
                      setCodecOut('Base64 解码失败');
                    }
                  }}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  Base64 解码
                </button>
                <button
                  type="button"
                  onClick={() => setCodecOut(encodeURIComponent(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  URL 编码
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      setCodecOut(decodeURIComponent(codecInput));
                    } catch {
                      setCodecOut('URL 解码失败');
                    }
                  }}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  URL 解码
                </button>
              </div>
              {codecOut && (
                <pre className="rounded-lg border p-2.5 font-mono text-[11px]" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}>
                  {codecOut}
                </pre>
              )}
              <div className="space-y-1.5 border-t pt-3" style={{ borderColor: 'var(--mo-border-default)' }}>
                <div className="font-semibold">Unix 时间戳互转（秒/毫秒自动识别）</div>
                <input
                  value={tsInput}
                  onChange={(e) => setTsInput(e.target.value)}
                  className="w-56 rounded-lg border px-2.5 py-1.5 font-mono outline-none"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
                />
                <div className="font-mono text-[11px]" style={{ color: 'var(--mo-fg-secondary)' }}>
                  {tsPreview}
                </div>
              </div>
            </div>
          )}

          {tab === 'ports' && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  value={portFilter}
                  onChange={(e) => setPortFilter(e.target.value)}
                  placeholder="筛选端口或进程名..."
                  className="flex-1 rounded-lg border px-2.5 py-1.5 outline-none"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
                />
                <button
                  type="button"
                  onClick={() => void loadPorts()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  <RefreshCw className={`h-3 w-3 ${portBusy ? 'animate-spin' : ''}`} /> 刷新
                </button>
              </div>
              {portMsg && <div className="text-amber-500">{portMsg}</div>}
              <div className="space-y-1">
                {filteredPorts.map((p) => {
                  const key = `${p.pid}:${p.port}`;
                  const armed = confirmKill === key;
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 font-mono text-[11px]"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                    >
                      <div className="min-w-0 truncate">
                        <span className="mr-2 font-semibold text-blue-500">:{p.port}</span>
                        <span>{p.processName}</span>
                        <span className="ml-2 opacity-60">PID {p.pid}</span>
                        {p.isMateone && (
                          <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.2 text-[9.5px] text-emerald-500">
                            MateOne
                          </span>
                        )}
                      </div>
                      {!p.isMateone && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!armed) {
                              setConfirmKill(key);
                              return;
                            }
                            setConfirmKill(null);
                            try {
                              const r = await killListeningPort(p.pid, p.port, true);
                              setPortMsg(r.message);
                              await loadPorts();
                            } catch (e) {
                              setPortMsg(e instanceof Error ? e.message : String(e));
                            }
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[10.5px] ${
                            armed ? 'bg-red-600 text-white' : 'border border-red-500/40 text-red-500'
                          }`}
                        >
                          <Trash2 className="h-3 w-3" /> {armed ? '确认终止' : '释放'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Download, Pause, Play, Search } from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  findLatestSnapshotIndex,
  shouldResetReplay,
} from './sshPerfUtils';
import { base64ToBytes, sshTransport } from './sshTransport';
import type {
  CommandAuditEntry,
  RecordingPlayback,
  SessionRecordingMeta,
} from './sshTypes';

const SPEEDS = [0.5, 1, 2, 4] as const;
type AuditFilterMode = 'all' | 'failed' | 'high';

export function SshAuditReplayPanel() {
  const { t } = useI18n();
  const [auditRows, setAuditRows] = useState<CommandAuditEntry[]>([]);
  const [recordings, setRecordings] = useState<SessionRecordingMeta[]>([]);
  const [search, setSearch] = useState('');
  const [auditFilter, setAuditFilter] = useState<AuditFilterMode>('all');
  const [hideEmptyRecs, setHideEmptyRecs] = useState(true);
  const [selectedRec, setSelectedRec] = useState<RecordingPlayback | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [progressSec, setProgressSec] = useState(0);

  const playerMountRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const timerRef = useRef<number | null>(null);
  const cursorIdxRef = useRef<number>(0);
  const lastRenderedTimeRef = useRef<number>(-1);
  const decoderRef = useRef<TextDecoder>(new TextDecoder('utf-8', { fatal: false }));
  const isFirstSearchRef = useRef(true);

  const refresh = useCallback(async (q: string) => {
    try {
      const [a, r] = await Promise.all([
        sshTransport.queryAudit({ search: q.trim() || undefined }),
        sshTransport.listRecordings(),
      ]);
      setAuditRows(Array.isArray(a) ? a : []);
      setRecordings(Array.isArray(r) ? r : []);
    } catch {
      // ignore transient runtime load error
    }
  }, []);

  useEffect(() => {
    void refresh('');
  }, [refresh]);

  useEffect(() => {
    if (isFirstSearchRef.current) {
      isFirstSearchRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void refresh(search);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, refresh]);

  const emptyRecCount = useMemo(
    () => recordings.filter((r) => r.frameCount === 0 && r.durationSecs < 0.05).length,
    [recordings],
  );
  const hasNonEmptyRecs = recordings.length > emptyRecCount;
  const visibleRecordings = useMemo(() => {
    if (!hideEmptyRecs || !hasNonEmptyRecs) return recordings;
    return recordings.filter((r) => !(r.frameCount === 0 && r.durationSecs < 0.05));
  }, [recordings, hideEmptyRecs, hasNonEmptyRecs]);

  const filteredAuditRows = useMemo(() => {
    return auditRows.filter((row) => {
      if (auditFilter === 'failed') {
        return row.exitCode !== null && row.exitCode !== undefined && row.exitCode !== 0;
      }
      if (auditFilter === 'high') {
        const rl = row.riskLevel.toLowerCase();
        return rl === 'high' || rl === 'critical';
      }
      return true;
    });
  }, [auditRows, auditFilter]);

  useEffect(() => {
    const el = playerMountRef.current;
    if (!el) return;
    const term = new XTerm({
      disableStdin: true,
      cursorBlink: false,
      fontSize: 12,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      theme: { background: '#111315', foreground: '#e5e7eb' },
      scrollback: 3000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    try {
      fit.fit();
    } catch {
      // ignore
    }
    termRef.current = term;
    let resizeTimer: number | null = null;
    const ro = new ResizeObserver(() => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        try {
          fit.fit();
        } catch {
          // ignore transient resize when hidden
        }
      }, 80);
    });
    ro.observe(el);
    return () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      ro.disconnect();
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      term.dispose();
      termRef.current = null;
    };
  }, []);

  const renderAtTime = useCallback((pb: RecordingPlayback, targetSec: number) => {
    const term = termRef.current;
    if (!term) return;

    let idx = cursorIdxRef.current;
    if (shouldResetReplay(lastRenderedTimeRef.current, targetSec)) {
      term.reset();
      decoderRef.current = new TextDecoder('utf-8', { fatal: false });
      const snapIdx = findLatestSnapshotIndex(pb.events, targetSec);
      if (snapIdx >= 0) {
        const snap = pb.events[snapIdx];
        if (snap.cols && snap.rows) {
          try {
            term.resize(Math.max(10, Math.min(500, snap.cols)), Math.max(4, Math.min(200, snap.rows)));
          } catch {
            // ignore
          }
        }
        if (snap.data) {
          try {
            term.write(decoderRef.current.decode(base64ToBytes(snap.data), { stream: true }));
          } catch {
            // ignore bad snapshot frame
          }
        }
        idx = snapIdx + 1;
      } else {
        idx = 0;
      }
    }

    const chunks: string[] = [];
    while (idx < pb.events.length) {
      const ev = pb.events[idx];
      if (ev.time > targetSec) break;
      if (ev.type === 'data' && ev.data) {
        try {
          chunks.push(decoderRef.current.decode(base64ToBytes(ev.data), { stream: true }));
        } catch {
          // ignore bad base64 frame
        }
      } else if (ev.type === 'resize' && ev.cols && ev.rows) {
        if (chunks.length > 0) {
          term.write(chunks.join(''));
          chunks.length = 0;
        }
        try {
          term.resize(Math.max(10, Math.min(500, ev.cols)), Math.max(4, Math.min(200, ev.rows)));
        } catch {
          // ignore
        }
      }
      idx += 1;
    }
    if (chunks.length > 0) {
      term.write(chunks.join(''));
    }
    cursorIdxRef.current = idx;
    lastRenderedTimeRef.current = targetSec;
  }, []);

  const handleLoadRecording = async (recId: string) => {
    setPlaying(false);
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    cursorIdxRef.current = 0;
    lastRenderedTimeRef.current = -1;
    const pb = await sshTransport.loadRecording(recId);
    setSelectedRec(pb);
    setProgressSec(0);
    renderAtTime(pb, 0);
  };

  const togglePlay = () => {
    if (!selectedRec) return;
    if (playing) {
      setPlaying(false);
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    const total = Math.max(selectedRec.meta.durationSecs, 0.1);
    let cur = progressSec >= total ? 0 : progressSec;
    setPlaying(true);
    timerRef.current = window.setInterval(() => {
      cur = Math.min(total, cur + 0.08 * speed);
      setProgressSec(cur);
      renderAtTime(selectedRec, cur);
      if (cur >= total) {
        setPlaying(false);
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
      }
    }, 80);
  };

  const handleExportCsv = async () => {
    const csv = await sshTransport.exportAuditCsv({ search: search.trim() || undefined });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mateone-ssh-audit.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCast = async (recId: string) => {
    const cast = await sshTransport.exportRecordingCast(recId);
    const blob = new Blob([cast], { type: 'application/x-asciicast' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${recId}.cast`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div data-testid="ssh-audit-panel" className="grid h-full min-h-0 gap-4 overflow-y-auto p-4 text-xs lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
      {/* Left: Terminal Recording Player */}
      <div
        className="flex min-h-[380px] flex-col gap-3 rounded-2xl border p-4"
        style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              {t('ssh.replay.title')} ({visibleRecordings.length})
            </span>
            {emptyRecCount > 0 && hasNonEmptyRecs && (
              <label className="inline-flex cursor-pointer items-center gap-1 text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                <input
                  type="checkbox"
                  checked={hideEmptyRecs}
                  onChange={(e) => setHideEmptyRecs(e.target.checked)}
                />
                <span>{t('ssh.replay.hideEmpty', { count: emptyRecCount })}</span>
              </label>
            )}
          </div>
          {selectedRec && (
            <button
              type="button"
              onClick={() => void handleDownloadCast(selectedRec.meta.id)}
              className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[11px]"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            >
              <Download className="h-3 w-3" />
              <span>{t('ssh.replay.exportCast')}</span>
            </button>
          )}
        </div>

        <div className="max-h-32 space-y-1 overflow-y-auto">
          {visibleRecordings.length === 0 ? (
            <div className="py-4 text-center text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('ssh.replay.empty')}
            </div>
          ) : (
            visibleRecordings.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => void handleLoadRecording(r.id)}
                className="mo-hover flex w-full cursor-pointer items-center justify-between rounded-lg border px-2.5 py-1.5 text-left"
                style={{
                  borderColor: selectedRec?.meta.id === r.id ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-composer-bg)',
                }}
              >
                <span className="truncate font-mono text-[11px]" style={{ color: 'var(--mo-fg-primary)' }}>
                  {r.hostName} · {r.sessionId}
                </span>
                <span className="shrink-0 font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {r.durationSecs.toFixed(1)}s
                </span>
              </button>
            ))
          )}
        </div>

        <div className="relative min-h-[200px] flex-1 overflow-hidden rounded-xl border border-white/10 bg-[#111315] p-1">
          <div ref={playerMountRef} className="h-full w-full" />
          {!selectedRec && (
            <div
              data-testid="ssh-replay-empty-overlay"
              className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#111315]/85 px-4 text-center text-[11.5px] text-zinc-400"
            >
              {t('ssh.replay.selectPrompt')}
            </div>
          )}
        </div>

        {selectedRec && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-3 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
            >
              {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              <span>{playing ? t('ssh.replay.pause') : t('ssh.replay.play')}</span>
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(selectedRec.meta.durationSecs, 0.1)}
              step={0.05}
              value={progressSec}
              onChange={(e) => {
                const v = Number(e.target.value);
                setProgressSec(v);
                renderAtTime(selectedRec, v);
              }}
              className="min-w-0 flex-1"
            />
            <span className="font-mono text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {progressSec.toFixed(1)}s / {selectedRec.meta.durationSecs.toFixed(1)}s
            </span>
            <div className="flex items-center gap-1">
              {SPEEDS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setSpeed(sp)}
                  className="cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[10px]"
                  style={{
                    borderColor: speed === sp ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                    color: speed === sp ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                  }}
                >
                  {sp}x
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right: Searchable Audit Ledger */}
      <div
        className="flex min-h-[380px] flex-col gap-3 rounded-2xl border p-4"
        style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
            {t('ssh.audit.title')} ({filteredAuditRows.length})
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              {([
                { id: 'all', label: t('ssh.audit.filterAll') },
                { id: 'failed', label: t('ssh.audit.filterFailed') },
                { id: 'high', label: t('ssh.audit.filterHigh') },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAuditFilter(opt.id)}
                  className="cursor-pointer rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium"
                  style={{
                    borderColor: auditFilter === opt.id ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                    backgroundColor: auditFilter === opt.id ? 'var(--mo-composer-bg)' : 'transparent',
                    color: auditFilter === opt.id ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div
              className="flex h-7 items-center gap-1.5 rounded-full border px-2.5"
              style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)' }}
            >
              <Search className="h-3 w-3 opacity-60" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void refresh(search);
                }}
                placeholder={t('ssh.audit.search')}
                className="w-36 bg-transparent text-[11px] outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[11px]"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            >
              <Download className="h-3 w-3" />
              <span>{t('ssh.audit.exportCsv')}</span>
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto space-y-1.5">
          {filteredAuditRows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              <span>
                {search.trim() || auditFilter !== 'all'
                  ? t('ssh.audit.filteredEmpty')
                  : t('ssh.audit.empty')}
              </span>
              {(search.trim() || auditFilter !== 'all') && (
                <button
                  type="button"
                  data-testid="ssh-audit-clear-filters-btn"
                  onClick={() => {
                    setSearch('');
                    setAuditFilter('all');
                    void refresh('');
                  }}
                  className="mo-hover h-7 cursor-pointer rounded-full border px-3 text-[11px]"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                >
                  {t('ssh.audit.clearFilters')}
                </button>
              )}
            </div>
          ) : (
            filteredAuditRows.map((row) => (
              <div
                key={row.id}
                className="space-y-1 rounded-xl border p-2.5"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                      {row.hostName}
                    </span>
                    <span className="rounded px-1.5 py-px font-mono uppercase" style={{ backgroundColor: 'var(--mo-pill-bg)' }}>
                      {row.riskLevel}
                    </span>
                    {row.exitCode !== null && row.exitCode !== undefined && (
                      <span className={row.exitCode === 0 ? 'text-emerald-500' : 'text-red-500'}>
                        exit {row.exitCode}
                      </span>
                    )}
                  </div>
                  <span className="font-mono" style={{ color: 'var(--mo-fg-muted)' }}>
                    {row.durationMs}ms · {new Date(row.startedAtMs).toLocaleTimeString()}
                  </span>
                </div>
                <pre className="whitespace-pre-wrap break-all font-mono text-[11px]" style={{ color: 'var(--mo-fg-primary)' }}>
                  {row.command}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

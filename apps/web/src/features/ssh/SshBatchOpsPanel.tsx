import { useMemo, useState } from 'react';
import { CheckCircle2, Layers, Play, ShieldAlert, XCircle } from 'lucide-react';
import { UiInput } from '../../components/ui';
import { useI18n } from '../../i18n';
import { sshTransport } from './sshTransport';
import type { BatchHostResult, ReviewProposal, SshHostAsset } from './sshTypes';

export interface SshBatchOpsPanelProps {
  hosts: SshHostAsset[];
  onProposeReview: (hostIds: string[], title: string, command: string) => Promise<ReviewProposal | void>;
}

const QUICK_PROBES = [
  { label: 'Uptime & Load', cmd: 'hostname && uptime' },
  { label: 'Disk Usage', cmd: 'df -hP | head -n 12' },
  { label: 'Memory', cmd: 'free -m || vm_stat' },
  { label: 'Docker PS', cmd: 'docker ps --format "table {{.Names}}\\t{{.Status}}"' },
];

export function SshBatchOpsPanel({ hosts, onProposeReview }: SshBatchOpsPanelProps) {
  const { t } = useI18n();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [command, setCommand] = useState('hostname && uptime');
  const [results, setResults] = useState<BatchHostResult[]>([]);
  const [running, setRunning] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const groups = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const h of hosts) {
      const g = h.group || 'Default';
      const arr = map.get(g) ?? [];
      arr.push(h.id);
      map.set(g, arr);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [hosts]);

  const isSafeProbe = useMemo(() => {
    const trimmed = command.trim();
    return QUICK_PROBES.some((p) => p.cmd === trimmed);
  }, [command]);

  const toggleGroup = (ids: string[]) => {
    setSelectedIds((prev) => {
      const allSelected = ids.every((id) => prev.includes(id));
      if (allSelected) return prev.filter((id) => !ids.includes(id));
      return Array.from(new Set([...prev, ...ids]));
    });
  };

  const toggleHost = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleRun = async () => {
    const cmd = command.trim();
    if (!cmd || selectedIds.length === 0 || running) return;
    setRunning(true);
    setErrMsg(null);
    try {
      const res = await sshTransport.batchExec(selectedIds, cmd);
      setResults(res);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.toLowerCase().includes('review') || msg.toLowerCase().includes('403')) {
        await onProposeReview(selectedIds, `Batch: ${cmd.slice(0, 40)}`, cmd);
      } else {
        setErrMsg(msg);
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div data-testid="ssh-batch-panel" className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-4 text-xs">
      <div
        className="space-y-3 rounded-2xl border p-4"
        style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
            <Layers className="h-4 w-4" />
            <span>{t('ssh.batch.selectHosts')} ({selectedIds.length}/{hosts.length})</span>
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedIds(hosts.map((h) => h.id))}
              className="mo-hover h-7 cursor-pointer rounded-full border px-2.5 text-[11px]"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            >
              {t('ssh.batch.selectAll')}
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="mo-hover h-7 cursor-pointer rounded-full border px-2.5 text-[11px]"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            >
              {t('ssh.batch.clear')}
            </button>
          </div>
        </div>

        {groups.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {groups.map(([groupName, ids]) => {
              const allIn = ids.every((id) => selectedIds.includes(id));
              return (
                <button
                  key={groupName}
                  type="button"
                  onClick={() => toggleGroup(ids)}
                  className="mo-hover cursor-pointer rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium"
                  style={{
                    borderColor: allIn ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                    color: allIn ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                  }}
                >
                  {groupName} ({ids.length})
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {hosts.map((h) => {
            const active = selectedIds.includes(h.id);
            return (
              <button
                key={h.id}
                type="button"
                onClick={() => toggleHost(h.id)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium"
                style={{
                  borderColor: active ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                  backgroundColor: active ? 'var(--mo-composer-bg)' : 'transparent',
                  color: active ? 'var(--mo-fg-primary)' : 'var(--mo-fg-secondary)',
                }}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${h.status === 'connected' ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
                <span>{h.name}</span>
                {h.group && (
                  <span className="rounded px-1 py-px text-[9.5px] opacity-70" style={{ backgroundColor: 'var(--mo-pill-bg)' }}>
                    {h.group}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {QUICK_PROBES.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => setCommand(p.cmd)}
              className="mo-hover cursor-pointer rounded-full border px-2.5 py-0.5 text-[10.5px]"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <UiInput
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder={t('ssh.batch.command')}
            className="min-w-[240px] flex-1 font-mono"
          />
          <button
            type="button"
            disabled={!command.trim() || selectedIds.length === 0 || running}
            onClick={() => void handleRun()}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-medium disabled:opacity-45"
            style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
          >
            {isSafeProbe ? <Play className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
            <span>{isSafeProbe ? t('ssh.batch.runProbe') : t('ssh.batch.runReviewed')}</span>
          </button>
        </div>

        {errMsg && <div className="text-red-500">{errMsg}</div>}
      </div>

      {results.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed py-12 text-center"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
        >
          {t('ssh.batch.empty')}
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {results.map((r) => {
            const label = hosts.find((h) => h.id === r.hostId)?.name ?? r.hostId;
            return (
              <div
                key={r.hostId}
                className="space-y-2 rounded-2xl border p-3.5"
                style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                    {r.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <XCircle className="h-4 w-4 text-red-500" />}
                    <span>{label}</span>
                  </span>
                  <span className="font-mono text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    exit {r.exitCode} · {r.durationMs}ms
                  </span>
                </div>
                <pre
                  className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl border p-2.5 font-mono text-[11px]"
                  style={{ backgroundColor: 'var(--mo-bg-canvas)', borderColor: 'var(--mo-border-default)' }}
                >
                  {r.error || r.stdout || r.stderr || '(no output)'}
                </pre>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

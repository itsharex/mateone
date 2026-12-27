import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Container,
  FileText,
  HardDrive,
  RefreshCw,
  Server,
  ShieldAlert,
} from 'lucide-react';
import { UiInput, UiSelect } from '../../components/ui';
import { useI18n } from '../../i18n';
import { sshTransport } from './sshTransport';
import type {
  DeploymentProbeResult,
  HostMetrics,
  ReviewProposal,
  ServiceAction,
  SshHostAsset,
} from './sshTypes';

export interface SshHostMonitorPanelProps {
  hosts: SshHostAsset[];
  initialHostId?: string | null;
  onProposeReview: (hostIds: string[], title: string, command: string) => Promise<ReviewProposal | void>;
}

function formatUptime(secs: number): string {
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function parsePct(raw: string): number {
  const n = Number.parseFloat(raw.replace('%', ''));
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}

export function SshHostMonitorPanel({
  hosts,
  initialHostId,
  onProposeReview,
}: SshHostMonitorPanelProps) {
  const { t } = useI18n();
  const [selectedHostId, setSelectedHostId] = useState<string>(() => {
    if (initialHostId && hosts.some((h) => h.id === initialHostId)) return initialHostId;
    return hosts.find((h) => h.status === 'connected')?.id ?? hosts[0]?.id ?? '';
  });
  const [metrics, setMetrics] = useState<HostMetrics | null>(null);
  const [deploy, setDeploy] = useState<DeploymentProbeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [logSource, setLogSource] = useState<'file' | 'systemd' | 'docker'>('file');
  const [logTarget, setLogTarget] = useState('/var/log/syslog');
  const [logGrep, setLogGrep] = useState('');
  const [logOutput, setLogOutput] = useState('');
  const [logBusy, setLogBusy] = useState(false);

  const [serviceName, setServiceName] = useState('nginx');
  const [serviceOutput, setServiceOutput] = useState<string | null>(null);
  const [serviceBusy, setServiceBusy] = useState(false);

  useEffect(() => {
    if (!selectedHostId && hosts.length > 0) {
      setSelectedHostId(hosts.find((h) => h.status === 'connected')?.id ?? hosts[0].id);
    }
  }, [hosts, selectedHostId]);

  const refreshProbe = useCallback(async (hid: string) => {
    if (!hid) return;
    setLoading(true);
    setErrMsg(null);
    try {
      const [m, d] = await Promise.all([
        sshTransport.collectMetrics(hid),
        sshTransport.probeContainers(hid),
      ]);
      setMetrics(m);
      setDeploy(d);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedHostId) {
      const target = hosts.find((h) => h.id === selectedHostId);
      if (target?.status === 'connected') {
        void refreshProbe(selectedHostId);
      }
    }
  }, [selectedHostId, hosts, refreshProbe]);

  const handleTailLogs = async () => {
    if (!selectedHostId || !logTarget.trim()) return;
    setLogBusy(true);
    setErrMsg(null);
    try {
      const out = await sshTransport.tailLogs({
        hostId: selectedHostId,
        source: logSource,
        target: logTarget.trim(),
        lines: 80,
        grep: logGrep.trim() || undefined,
      });
      setLogOutput(out || '(empty)');
    } catch (err) {
      setLogOutput(err instanceof Error ? err.message : String(err));
    } finally {
      setLogBusy(false);
    }
  };

  const handleServiceAction = async (action: ServiceAction) => {
    const clean = serviceName.trim();
    if (!selectedHostId || !clean) return;
    if (action !== 'status') {
      await onProposeReview(
        [selectedHostId],
        `Service ${action}: ${clean}`,
        `systemctl ${action} ${clean}`,
      );
      setServiceOutput(t('ssh.monitor.serviceSentReview'));
      return;
    }
    setServiceBusy(true);
    try {
      const res = await sshTransport.manageService(selectedHostId, clean, 'status');
      setServiceOutput(`exit ${res.exitCode} · ${res.durationMs}ms\n${res.stdout || res.stderr || '(no output)'}`);
    } catch (err) {
      setServiceOutput(err instanceof Error ? err.message : String(err));
    } finally {
      setServiceBusy(false);
    }
  };

  const hostOptions = hosts.map((h) => ({
    value: h.id,
    label: `${h.name} (${h.status})`,
  }));

  const memPct =
    metrics && metrics.memTotalMb > 0
      ? Math.round((metrics.memUsedMb / metrics.memTotalMb) * 100)
      : 0;

  return (
    <div data-testid="ssh-monitor-panel" className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-4 text-xs">
      {/* Header / Host selector */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
        style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <Activity className="h-4 w-4 text-emerald-500" />
          <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
            {t('ssh.monitor.title')}
          </span>
          <div className="w-[220px]">
            <UiSelect
              variant="field"
              ariaLabel={t('ssh.monitor.selectHost')}
              value={selectedHostId}
              onChange={(val) => setSelectedHostId(val)}
              options={hostOptions.length > 0 ? hostOptions : [{ value: '', label: t('ssh.hosts.empty') }]}
            />
          </div>
        </div>
        <button
          type="button"
          data-testid="ssh-monitor-refresh-btn"
          disabled={!selectedHostId || loading}
          onClick={() => void refreshProbe(selectedHostId)}
          className="mo-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium disabled:opacity-45"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('ssh.monitor.refresh')}</span>
        </button>
      </div>

      {errMsg && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-amber-600 dark:text-amber-300">
          {errMsg}
        </div>
      )}

      {hosts.length === 0 ? (
        <div
          className="flex flex-col items-center gap-2 rounded-2xl border border-dashed py-14 text-center"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
        >
          <Server className="h-6 w-6 opacity-50" />
          <span>{t('ssh.monitor.noHost')}</span>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Metrics Card */}
          <div
            className="space-y-3 rounded-2xl border p-4"
            style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
          >
            <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              <HardDrive className="h-4 w-4 text-sky-500" />
              <span>{t('ssh.monitor.metrics')}</span>
            </div>
            {!metrics ? (
              <div className="py-6 text-center" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('ssh.monitor.hintConnect')}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-xl border p-2.5" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)' }}>
                    <div className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>OS</div>
                    <div className="mt-0.5 truncate font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>{metrics.osPretty}</div>
                  </div>
                  <div className="rounded-xl border p-2.5" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)' }}>
                    <div className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>{t('ssh.monitor.uptime')}</div>
                    <div className="mt-0.5 font-mono font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>{formatUptime(metrics.uptimeSecs)}</div>
                  </div>
                  <div className="rounded-xl border p-2.5" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)' }}>
                    <div className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>CPU</div>
                    <div className="mt-0.5 font-mono font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>{metrics.cpuCores} cores</div>
                  </div>
                  <div className="rounded-xl border p-2.5" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)' }}>
                    <div className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>{t('ssh.monitor.load')}</div>
                    <div className="mt-0.5 font-mono font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                      {metrics.loadAvg.map((v) => v.toFixed(2)).join(' ')}
                    </div>
                  </div>
                </div>

                {/* Memory bar */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.monitor.memory')}</span>
                    <span className="font-mono" style={{ color: 'var(--mo-fg-primary)' }}>
                      {metrics.memUsedMb} / {metrics.memTotalMb} MiB ({memPct}%)
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-zinc-500/20">
                    <div
                      className={`h-full rounded-full ${memPct >= 85 ? 'bg-red-500' : memPct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                      style={{ width: `${memPct}%` }}
                    />
                  </div>
                </div>

                {/* Disk mounts */}
                <div className="max-h-44 space-y-1.5 overflow-y-auto">
                  {metrics.diskMounts.map((d) => {
                    const pct = parsePct(d.usePct);
                    return (
                      <div key={`${d.filesystem}-${d.mountPoint}`} className="space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate font-mono" style={{ color: 'var(--mo-fg-primary)' }}>
                            {d.mountPoint}
                          </span>
                          <span className="shrink-0 font-mono text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                            {d.used} / {d.size} ({d.usePct})
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-zinc-500/20">
                          <div
                            className={`h-full rounded-full ${pct >= 90 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-sky-500'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Containers + Service Control */}
          <div className="flex flex-col gap-4">
            <div
              className="space-y-2.5 rounded-2xl border p-4"
              style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
            >
              <div className="flex items-center justify-between gap-2 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                <span className="flex items-center gap-2">
                  <Container className="h-4 w-4 text-violet-500" />
                  <span>{t('ssh.monitor.containers')}</span>
                </span>
                {deploy && (
                  <span className="font-mono text-[10px] font-normal" style={{ color: 'var(--mo-fg-muted)' }}>
                    Docker: {deploy.dockerAvailable ? 'ON' : 'OFF'} · K8s: {deploy.kubectlAvailable ? 'ON' : 'OFF'}
                  </span>
                )}
              </div>
              {!deploy || (deploy.containers.length === 0 && !deploy.rawK8sPods) ? (
                <div className="py-4 text-center text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {t('ssh.monitor.noContainers')}
                </div>
              ) : (
                <div className="max-h-36 space-y-1 overflow-y-auto">
                  {deploy.containers.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 font-mono text-[10.5px]"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)' }}
                    >
                      <span className="truncate font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>{c.name}</span>
                      <span className="truncate opacity-75">{c.status}</span>
                    </div>
                  ))}
                  {deploy.rawK8sPods && (
                    <pre className="whitespace-pre-wrap rounded-lg border p-2 font-mono text-[10px]" style={{ borderColor: 'var(--mo-border-default)' }}>
                      {deploy.rawK8sPods}
                    </pre>
                  )}
                </div>
              )}
            </div>

            <div
              className="space-y-2.5 rounded-2xl border p-4"
              style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
            >
              <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                <ShieldAlert className="h-4 w-4 text-amber-500" />
                <span>{t('ssh.monitor.services')}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <UiInput
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  placeholder="nginx"
                  className="h-8 min-w-[140px] flex-1 font-mono"
                />
                <button
                  type="button"
                  disabled={!selectedHostId || serviceBusy}
                  onClick={() => void handleServiceAction('status')}
                  className="mo-hover h-8 cursor-pointer rounded-full border px-3 text-[11px] font-medium"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                >
                  Status
                </button>
                <button
                  type="button"
                  disabled={!selectedHostId}
                  onClick={() => void handleServiceAction('restart')}
                  className="h-8 cursor-pointer rounded-full bg-amber-500/20 px-3 text-[11px] font-medium text-amber-600 hover:bg-amber-500/30 dark:text-amber-300"
                >
                  Restart
                </button>
                <button
                  type="button"
                  disabled={!selectedHostId}
                  onClick={() => void handleServiceAction('stop')}
                  className="h-8 cursor-pointer rounded-full border border-red-500/40 bg-red-500/10 px-3 text-[11px] font-medium text-red-500 hover:bg-red-500/20"
                >
                  Stop
                </button>
              </div>
              {serviceOutput && (
                <pre
                  className="max-h-28 overflow-auto whitespace-pre-wrap rounded-xl border p-2.5 font-mono text-[10.5px]"
                  style={{ backgroundColor: 'var(--mo-bg-canvas)', borderColor: 'var(--mo-border-default)' }}
                >
                  {serviceOutput}
                </pre>
              )}
            </div>
          </div>

          {/* Log Tailer (Full width) */}
          <div
            className="space-y-2.5 rounded-2xl border p-4 lg:col-span-2"
            style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
          >
            <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              <FileText className="h-4 w-4 text-emerald-500" />
              <span>{t('ssh.monitor.logs')}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-[120px]">
                <UiSelect
                  variant="field"
                  ariaLabel="Log source"
                  value={logSource}
                  onChange={(v) => setLogSource(v as 'file' | 'systemd' | 'docker')}
                  options={[
                    { value: 'file', label: 'File' },
                    { value: 'systemd', label: 'Systemd' },
                    { value: 'docker', label: 'Docker' },
                  ]}
                />
              </div>
              <UiInput
                value={logTarget}
                onChange={(e) => setLogTarget(e.target.value)}
                placeholder="/var/log/syslog"
                className="h-8 min-w-[180px] flex-1 font-mono"
              />
              <UiInput
                value={logGrep}
                onChange={(e) => setLogGrep(e.target.value)}
                placeholder="grep (optional)"
                className="h-8 w-[160px] font-mono"
              />
              <button
                type="button"
                disabled={!selectedHostId || logBusy}
                onClick={() => void handleTailLogs()}
                className="h-8 cursor-pointer rounded-full px-4 text-[11px] font-medium disabled:opacity-45"
                style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
              >
                {t('ssh.monitor.tailBtn')}
              </button>
            </div>
            {logOutput && (
              <pre
                className="max-h-52 overflow-auto whitespace-pre-wrap rounded-xl border p-3 font-mono text-[10.5px] leading-relaxed"
                style={{ backgroundColor: 'var(--mo-bg-canvas)', borderColor: 'var(--mo-border-default)' }}
              >
                {logOutput}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

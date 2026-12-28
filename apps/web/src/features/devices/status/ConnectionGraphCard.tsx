import { useCallback, useEffect, useState } from 'react';
import { Activity, Laptop, Monitor, RefreshCw } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { UiButton } from '../../../components/ui';
import {
  remoteAccessApi,
  type PairedPeerView,
  type RemoteOverview,
  type RemotePresenceEvent,
  type RemoteProbeResult,
} from '../remoteAccessApi';
import { selectDeviceStatusTab } from './deviceStatusStore';

interface ConnectionGraphCardProps {
  overview: RemoteOverview;
}

function formatRelTime(ms: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

export function ConnectionGraphCard({ overview }: ConnectionGraphCardProps) {
  const { t } = useI18n();
  const [probe, setProbe] = useState<RemoteProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [eventsExpanded, setEventsExpanded] = useState(false);

  const runProbe = useCallback(async () => {
    setProbing(true);
    try {
      setProbe(await remoteAccessApi.probe());
    } catch {
      setProbe(null);
    } finally {
      setProbing(false);
    }
  }, []);

  useEffect(() => {
    void runProbe();
  }, [runProbe]);

  const peers = overview.peers.filter((p) => !p.revoked);
  const directPeers = peers.filter((p) => p.transport === 'lan' || p.transport === 'ssh');
  const relayedPeers = peers.filter((p) => p.transport !== 'lan' && p.transport !== 'ssh');
  const allEvents: RemotePresenceEvent[] = overview.recentEvents ?? [];
  const events: RemotePresenceEvent[] = eventsExpanded ? allEvents : allEvents.slice(0, 8);

  const renderPeerNode = (p: PairedPeerView) => (
    <button
      key={p.peerId}
      type="button"
      onClick={() => selectDeviceStatusTab('device', `peer:${p.peerId}`)}
      className="mo-hover flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs"
      style={{
        backgroundColor: 'var(--mo-bg-canvas)',
        borderColor: p.online ? 'rgba(16,185,129,0.35)' : 'var(--mo-border-default)',
      }}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Monitor className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--mo-fg-secondary)' }} />
        <span className="truncate font-medium">{p.deviceName}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
        <span
          className="h-1.5 w-1.5 rounded-full"
          style={{
            backgroundColor: p.online
              ? p.activity && p.activity !== 'idle'
                ? '#f59e0b'
                : '#10b981'
              : 'var(--mo-fg-muted)',
          }}
        />
        <span>{p.transport.toUpperCase()}</span>
      </span>
    </button>
  );

  return (
    <div className="space-y-4">
      {/* Topology & Probe */}
      <section
        className="space-y-3 rounded-2xl border p-4"
        style={{
          backgroundColor: 'var(--mo-bg-surface)',
          borderColor: 'var(--mo-border-default)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold">
            <Activity className="h-3.5 w-3.5" style={{ color: 'var(--mo-fg-secondary)' }} />
            <span>{t('statusDevices.topologyTitle')}</span>
          </h4>
          <UiButton size="sm" variant="secondary" disabled={probing} onClick={() => void runProbe()}>
            <RefreshCw className={`h-3 w-3 ${probing ? 'animate-spin' : ''}`} />
            <span>{t('statusDevices.probeBtn')}</span>
          </UiButton>
        </div>

        {/* Latency metrics */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div
            className="rounded-xl border px-3 py-2"
            style={{ backgroundColor: 'var(--mo-bg-canvas)', borderColor: 'var(--mo-border-default)' }}
          >
            <div className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('statusDevices.gatewayRtt')}
            </div>
            <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums">
              {probe?.gatewayRttMs != null
                ? `${probe.gatewayRttMs} ms`
                : overview.gateway.running
                  ? '—'
                  : t('statusDevices.gatewayStopped')}
            </div>
          </div>

          <div
            className="rounded-xl border px-3 py-2"
            style={{ backgroundColor: 'var(--mo-bg-canvas)', borderColor: 'var(--mo-border-default)' }}
          >
            <div className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('statusDevices.relayRtt')}
            </div>
            <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums">
              {!overview.config.relayUrl
                ? t('statusDevices.relayNotSet')
                : probe?.relayReachable && probe.relayRttMs != null
                  ? `${probe.relayRttMs} ms`
                  : t('statusDevices.relayUnreachable')}
            </div>
          </div>
        </div>

        {/* Hub-and-spoke SVG + clickable peer nodes */}
        {peers.length > 0 && (
          <div className="grid items-center gap-3 pt-1 sm:grid-cols-[132px_48px_minmax(0,1fr)]">
            <div
              className="flex flex-col items-center justify-center gap-1 rounded-xl border px-3 py-3 text-center"
              style={{
                backgroundColor: 'var(--mo-bg-canvas)',
                borderColor: 'var(--mo-border-default)',
              }}
            >
              <Laptop className="h-5 w-5" />
              <span className="max-w-full truncate text-xs font-semibold">
                {overview.config.deviceName}
              </span>
              <span className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('statusDevices.thisDevice')}
              </span>
            </div>

            <svg
              className="hidden h-24 w-12 sm:block"
              viewBox="0 0 48 96"
              aria-hidden="true"
            >
              {directPeers.length > 0 && (
                <path
                  d="M0 48 C 24 48, 24 24, 48 24"
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="1.5"
                />
              )}
              {relayedPeers.length > 0 && (
                <path
                  d="M0 48 C 24 48, 24 72, 48 72"
                  fill="none"
                  stroke="#3b82f6"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                />
              )}
            </svg>

            <div className="space-y-2.5">
              {directPeers.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-medium" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('statusDevices.directPath')}
                  </div>
                  <div className="space-y-1">{directPeers.map(renderPeerNode)}</div>
                </div>
              )}
              {relayedPeers.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-medium" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('statusDevices.relayPath')}
                  </div>
                  <div className="space-y-1">{relayedPeers.map(renderPeerNode)}</div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Presence Event Timeline */}
      <section
        className="space-y-2 rounded-2xl border p-4"
        style={{
          backgroundColor: 'var(--mo-bg-surface)',
          borderColor: 'var(--mo-border-default)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold">{t('statusDevices.recentEventsTitle')}</h4>
          {allEvents.length > 8 && (
            <button
              type="button"
              onClick={() => setEventsExpanded((v) => !v)}
              className="cursor-pointer text-[11px] font-medium hover:underline"
              style={{ color: 'var(--mo-accent-primary)' }}
            >
              {eventsExpanded
                ? t('statusDevices.collapseEvents')
                : t('statusDevices.showAllEvents', { count: allEvents.length })}
            </button>
          )}
        </div>
        {events.length === 0 ? (
          <p className="py-1 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('statusDevices.noRecentEvents')}
          </p>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--mo-border-default)' }}>
            {events.map((ev) => (
              <div key={ev.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                <span className="min-w-0 truncate">
                  <span className="font-medium">{t(`statusDevices.event.${ev.kind}`)}</span>
                  {ev.deviceName ? ` · ${ev.deviceName}` : ''}
                  {ev.detail ? (
                    <span className="ml-1.5 font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      {ev.detail}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 font-mono text-[10px] tabular-nums" style={{ color: 'var(--mo-fg-muted)' }}>
                  {formatRelTime(ev.atMs)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

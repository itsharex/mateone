import { useCallback, useEffect, useState } from 'react';
import {
  Globe,
  Laptop,
  Monitor,
  Network,
  RefreshCw,
  Smartphone,
  Trash2,
  Wifi,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiSegmentedControl } from '../../components/ui';
import { CloudOffloadPanel } from './CloudOffloadPanel';
import {
  formatBytes,
  remoteAccessApi,
  type PairedPeerView,
  type RemoteOverview,
  type TrafficSummaryRow,
} from './remoteAccessApi';

function transportLabel(transport: string, t: (k: string) => string): string {
  if (transport === 'tunnel') return t('remote.topology.transportTunnel');
  if (transport === 'relay') return t('remote.topology.transportRelay');
  if (transport === 'ssh') return t('remote.topology.transportSsh');
  return t('remote.topology.transportLan');
}

function PeerIcon({ platform }: { platform: string }) {
  const p = platform.toLowerCase();
  if (p.includes('ios') || p.includes('android') || p.includes('phone')) {
    return <Smartphone className="h-4 w-4" />;
  }
  if (p.includes('web')) return <Globe className="h-4 w-4" />;
  return <Monitor className="h-4 w-4" />;
}

export function RemoteTopologyCard({
  overview,
  sshHosts,
  clouds,
  onUpdated,
  onNotice,
}: {
  overview: RemoteOverview;
  sshHosts: Array<{ id: string; alias: string; hostname: string }>;
  clouds: Array<{ id: string; name: string; spec: string }>;
  onUpdated: (next: RemoteOverview) => void;
  onNotice: (msg: string) => void;
}) {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<'devices' | 'providers'>('devices');
  const [trafficWindow, setTrafficWindow] = useState<'5m' | '1h' | '24h'>('5m');
  const [trafficRows, setTrafficRows] = useState<TrafficSummaryRow[]>(overview.traffic);
  const [refreshing, setRefreshing] = useState(false);

  const loadTraffic = useCallback(async (w: '5m' | '1h' | '24h') => {
    try {
      const res = await remoteAccessApi.traffic(w);
      setTrafficRows(res.rows);
    } catch {
      // keep previous snapshot
    }
  }, []);

  useEffect(() => {
    setTrafficRows(overview.traffic);
  }, [overview.traffic]);

  useEffect(() => {
    void loadTraffic(trafficWindow);
  }, [trafficWindow, loadTraffic]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const next = await remoteAccessApi.overview();
      onUpdated(next);
      await loadTraffic(trafficWindow);
    } finally {
      setRefreshing(false);
    }
  };

  const handleRevoke = async (peer: PairedPeerView) => {
    try {
      await remoteAccessApi.revokePeer(peer.peerId);
      onUpdated(await remoteAccessApi.overview());
      onNotice(t('remote.topology.peerRevoked', { name: peer.deviceName }));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const onlinePeers = overview.peers.filter((p) => p.online).length;
  const totalPeers = overview.peers.length;

  return (
    <section
      data-testid="remote-topology-card"
      className="space-y-4 rounded-2xl border p-5"
      style={{
        backgroundColor: 'var(--mo-composer-bg)',
        borderColor: 'var(--mo-border-default)',
      }}
    >
      {/* Top bar matching segmented layout */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <UiSegmentedControl
            value={subTab}
            onChange={setSubTab}
            options={[
              { id: 'devices', label: t('remote.topology.tabDevices') },
              { id: 'providers', label: t('remote.topology.tabProviders') },
            ]}
          />
          <span className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('remote.topology.onlineCount', { online: onlinePeers, total: totalPeers })}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            {t('remote.statusConnected')}
          </span>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            className="mo-hover inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            aria-label={t('common.refresh')}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {subTab === 'devices' ? (
        <div
          className="rounded-2xl border px-4 py-7"
          style={{
            backgroundColor: 'var(--mo-bg-surface)',
            borderColor: 'var(--mo-border-default)',
          }}
        >
          {overview.peers.length === 0 && (
            <p className="mb-6 text-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('remote.topology.emptyHint')}
            </p>
          )}

          {/* Centered host hub node */}
          <div className="flex flex-col items-center justify-center gap-2">
            <div
              className="flex h-20 w-20 items-center justify-center rounded-full border-2 shadow-sm"
              style={{
                backgroundColor: 'var(--mo-composer-bg)',
                borderColor: overview.gateway.running ? 'rgba(16, 185, 129, 0.55)' : 'var(--mo-border-default)',
              }}
            >
              <div
                className="flex h-12 w-12 items-center justify-center rounded-full"
                style={{ backgroundColor: 'var(--mo-bg-surface)' }}
              >
                <Laptop className="h-6 w-6" />
              </div>
            </div>
            <div className="text-center">
              <div className="text-xs font-semibold">{overview.config.deviceName}</div>
              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-indigo-500">
                <Network className="h-3 w-3" />
                Agent-Net
              </div>
            </div>
          </div>

          {/* Connected peer cards */}
          {overview.peers.length > 0 && (
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {overview.peers.map((peer) => (
                <div
                  key={peer.peerId}
                  data-testid={`remote-peer-card-${peer.peerId}`}
                  className="flex items-center justify-between gap-2 rounded-xl border p-3 text-xs"
                  style={{
                    backgroundColor: 'var(--mo-composer-bg)',
                    borderColor: 'var(--mo-border-default)',
                  }}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border"
                      style={{
                        backgroundColor: 'var(--mo-bg-surface)',
                        borderColor: 'var(--mo-border-default)',
                      }}
                    >
                      <PeerIcon platform={peer.platform} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: peer.online ? '#10b981' : '#9ca3af' }}
                        />
                        <span className="truncate">{peer.deviceName}</span>
                      </div>
                      <div
                        className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px]"
                        style={{ color: 'var(--mo-fg-muted)' }}
                      >
                        <Wifi className="h-2.5 w-2.5 shrink-0" />
                        <span className="whitespace-nowrap">{transportLabel(peer.transport, t)}</span>
                        {peer.remoteIp && <span className="whitespace-nowrap">· {peer.remoteIp}</span>}
                      </div>
                    </div>
                  </div>
                  <button
                    data-testid={`remote-peer-revoke-${peer.peerId}`}
                    type="button"
                    onClick={() => void handleRevoke(peer)}
                    className="cursor-pointer rounded-lg p-1.5 text-red-500 hover:bg-red-500/10"
                    title={t('remote.topology.revokePeer')}
                    aria-label={t('remote.topology.revokePeer')}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <CloudOffloadPanel sshHosts={sshHosts} clouds={clouds} />
      )}

      {/* Traffic telemetry */}
      <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--mo-border-default)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('remote.traffic.title')}</h3>
          <UiSegmentedControl
            value={trafficWindow}
            onChange={setTrafficWindow}
            options={[
              { id: '5m', label: t('remote.traffic.w5m') },
              { id: '1h', label: t('remote.traffic.w1h') },
              { id: '24h', label: t('remote.traffic.w24h') },
            ]}
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr
                className="border-b"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  color: 'var(--mo-fg-muted)',
                }}
              >
                <th className="py-2 font-medium">{t('remote.traffic.colTransport')}</th>
                <th className="py-2 text-right font-medium">{t('remote.traffic.colTx')}</th>
                <th className="py-2 text-right font-medium">{t('remote.traffic.colRx')}</th>
                <th className="py-2 text-right font-medium">{t('remote.traffic.colTotal')}</th>
              </tr>
            </thead>
            <tbody>
              {trafficRows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-4 text-center text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('remote.traffic.empty')}
                  </td>
                </tr>
              ) : (
                trafficRows.map((row) => (
                  <tr
                    key={row.transport}
                    className="border-b last:border-b-0"
                    style={{ borderColor: 'var(--mo-border-default)' }}
                  >
                    <td className="py-2 font-medium">{transportLabel(row.transport, t)}</td>
                    <td className="py-2 text-right font-mono">{formatBytes(row.txBytes)}</td>
                    <td className="py-2 text-right font-mono">{formatBytes(row.rxBytes)}</td>
                    <td className="py-2 text-right font-mono font-semibold">
                      {formatBytes(row.totalBytes)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

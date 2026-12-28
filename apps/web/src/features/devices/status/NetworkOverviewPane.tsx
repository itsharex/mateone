import { useCallback, useEffect, useMemo, useState } from 'react';
import { renderSVG } from 'uqr';
import {
  Check,
  ChevronRight,
  Copy,
  Globe,
  Play,
  RefreshCw,
  Square,
  Waypoints,
} from 'lucide-react';
import { useI18n } from '../../../i18n';
import type { NavSection } from '../../../lib/router';
import { UiButton, UiInput, UiSegmentedControl } from '../../../components/ui';
import {
  formatBytes,
  remoteAccessApi,
  type RemoteOverview,
  type TrafficSummaryRow,
} from '../remoteAccessApi';
import { ConnectionGraphCard } from './ConnectionGraphCard';

interface NetworkOverviewPaneProps {
  overview: RemoteOverview | null;
  onOverviewUpdated: (next: RemoteOverview) => void;
  onNavigateSection: (section: NavSection) => void;
  onNotice: (msg: string) => void;
}

function CopyChip({ value }: { value: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      }}
      className="mo-hover inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px]"
      style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
    >
      {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? t('statusDevices.copySuccess') : t('remote.copy')}</span>
    </button>
  );
}

export function NetworkOverviewPane({
  overview,
  onOverviewUpdated,
  onNavigateSection,
  onNotice,
}: NetworkOverviewPaneProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [trafficWindow, setTrafficWindow] = useState<'5m' | '1h' | '24h'>('5m');
  const [trafficRows, setTrafficRows] = useState<TrafficSummaryRow[]>(overview?.traffic ?? []);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [relayDraft, setRelayDraft] = useState(overview?.config.relayUrl ?? '');
  const [customUrlDraft, setCustomUrlDraft] = useState(overview?.config.customPublicUrl ?? '');

  useEffect(() => {
    setRelayDraft(overview?.config.relayUrl ?? '');
    setCustomUrlDraft(overview?.config.customPublicUrl ?? '');
  }, [overview?.config.relayUrl, overview?.config.customPublicUrl]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setTrafficRows(overview?.traffic ?? []);
  }, [overview?.traffic]);

  const loadTraffic = useCallback(async (w: '5m' | '1h' | '24h') => {
    try {
      const res = await remoteAccessApi.traffic(w);
      setTrafficRows(res.rows);
    } catch {
      // keep previous snapshot
    }
  }, []);

  useEffect(() => {
    if (!overview) return;
    void loadTraffic(trafficWindow);
  }, [overview, trafficWindow, loadTraffic]);

  const handleToggleGateway = async () => {
    if (!overview) return;
    setBusy('gateway');
    try {
      const next = overview.gateway.running
        ? await remoteAccessApi.stopGateway()
        : await remoteAccessApi.startGateway(overview.config.gatewayPort);
      onOverviewUpdated(next);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleToggleTunnel = async () => {
    if (!overview) return;
    setBusy('tunnel');
    try {
      const running = overview.tunnel.status === 'running' || overview.tunnel.status === 'starting';
      if (running) {
        await remoteAccessApi.stopTunnel();
      } else {
        await remoteAccessApi.startTunnel();
      }
      onOverviewUpdated(await remoteAccessApi.overview());
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleRefreshCode = async () => {
    setBusy('pairCode');
    try {
      await remoteAccessApi.issuePairCode();
      onOverviewUpdated(await remoteAccessApi.overview());
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const gatewayRunning = Boolean(overview?.gateway.running);
  const tunnelRunning =
    overview?.tunnel.status === 'running' || overview?.tunnel.status === 'starting';

  const remainingSec = overview
    ? Math.max(0, Math.floor((overview.pairCode.expiresAtMs - nowMs) / 1000))
    : 0;
  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');
  const formattedCode = overview
    ? `${overview.pairCode.code.slice(0, 3)} ${overview.pairCode.code.slice(3)}`
    : '--- ---';

  const qrSvgMarkup = useMemo(() => {
    if (!overview) return null;
    const base =
      overview.accessUrls.tunnelUrl ||
      overview.accessUrls.tailscaleUrl ||
      overview.accessUrls.customPublicUrl ||
      overview.accessUrls.lanUrls[0];
    if (!base) return null;
    try {
      const payload = `${base.replace(/\/+$/, '')}/?pair=${encodeURIComponent(overview.pairCode.code)}`;
      return renderSVG(payload, { border: 1, ecc: 'M' });
    } catch {
      return null;
    }
  }, [overview]);

  const urls: Array<{ label: string; url: string }> = [];
  if (overview) {
    for (const lan of overview.accessUrls.lanUrls) urls.push({ label: 'LAN', url: lan });
    if (overview.accessUrls.tailscaleUrl) {
      urls.push({ label: 'Tailscale', url: overview.accessUrls.tailscaleUrl });
    }
    if (overview.accessUrls.tunnelUrl) {
      urls.push({ label: 'Tunnel', url: overview.accessUrls.tunnelUrl });
    }
    if (overview.accessUrls.customPublicUrl) {
      urls.push({ label: 'Custom', url: overview.accessUrls.customPublicUrl });
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3.5">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            <Waypoints className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold">{t('statusDevices.networkTitle')}</h3>
            <p className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {gatewayRunning
                ? `${t('statusDevices.gatewayRunning')} · :${overview?.gateway.port}`
                : t('statusDevices.gatewayStopped')}
              {' · '}
              {tunnelRunning
                ? t('statusDevices.tunnelRunning')
                : t('statusDevices.tunnelStopped')}
            </p>
          </div>
        </div>
      </div>

      {!overview ? (
        <div
          className="rounded-2xl border p-5 text-center text-xs"
          style={{
            backgroundColor: 'var(--mo-bg-surface)',
            borderColor: 'var(--mo-border-default)',
            color: 'var(--mo-fg-muted)',
          }}
        >
          {t('statusDevices.lanOnlyHint')}
        </div>
      ) : (
        <>
          {/* Gateway & Tunnel Controls + Pairing Code */}
          <section
            className="space-y-4 rounded-2xl border p-4"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                  style={{
                    borderColor: gatewayRunning ? 'rgba(16,185,129,0.35)' : 'var(--mo-border-default)',
                    color: gatewayRunning ? '#10b981' : 'var(--mo-fg-muted)',
                  }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: gatewayRunning ? '#10b981' : 'var(--mo-fg-muted)' }}
                  />
                  {t('statusDevices.gatewayBadge')} :{overview.gateway.port}
                </span>
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                  style={{
                    borderColor: tunnelRunning ? 'rgba(59,130,246,0.35)' : 'var(--mo-border-default)',
                    color: tunnelRunning ? '#3b82f6' : 'var(--mo-fg-muted)',
                  }}
                >
                  <Globe className="h-3 w-3" />
                  {t('statusDevices.tunnelBadge')}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <UiButton
                  size="sm"
                  variant={gatewayRunning ? 'secondary' : 'primary'}
                  disabled={busy === 'gateway'}
                  onClick={() => void handleToggleGateway()}
                >
                  {gatewayRunning ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  <span>
                    {gatewayRunning
                      ? t('statusDevices.stopGateway')
                      : t('statusDevices.startGateway')}
                  </span>
                </UiButton>
                <UiButton
                  size="sm"
                  variant="secondary"
                  disabled={busy === 'tunnel'}
                  onClick={() => void handleToggleTunnel()}
                >
                  {tunnelRunning ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  <span>
                    {tunnelRunning
                      ? t('statusDevices.stopTunnel')
                      : t('statusDevices.startTunnel')}
                  </span>
                </UiButton>
              </div>
            </div>

            {/* 6-digit Pairing Code + Local SVG QR */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3"
              style={{
                backgroundColor: 'var(--mo-bg-canvas)',
                borderColor: 'var(--mo-border-default)',
              }}
            >
              <div className="flex items-center gap-3.5">
                {qrSvgMarkup && (
                  <div
                    data-testid="pairing-qr-svg"
                    className="h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-white p-1.5 shadow-xs [&>svg]:h-full [&>svg]:w-full"
                    dangerouslySetInnerHTML={{ __html: qrSvgMarkup }}
                  />
                )}
                <div>
                  <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('statusDevices.pairCodeTitle')}
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-2.5">
                    <span className="font-mono text-lg font-semibold tracking-[0.18em]">
                      {formattedCode}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--mo-fg-muted)' }}>
                      {mm}:{ss}
                    </span>
                  </div>
                  {qrSvgMarkup && (
                    <div className="mt-1 text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      {t('statusDevices.qrPairingHint')}
                    </div>
                  )}
                </div>
              </div>
              <UiButton
                size="sm"
                variant="secondary"
                disabled={busy === 'pairCode'}
                onClick={() => void handleRefreshCode()}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy === 'pairCode' ? 'animate-spin' : ''}`} />
                <span>{t('statusDevices.refreshCode')}</span>
              </UiButton>
            </div>

            {/* Access URLs */}
            {urls.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium" style={{ color: 'var(--mo-fg-muted)' }}>
                  {t('statusDevices.accessUrlsTitle')}
                </div>
                {urls.map((u) => (
                  <div
                    key={`${u.label}:${u.url}`}
                    className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                    style={{
                      backgroundColor: 'var(--mo-bg-canvas)',
                      borderColor: 'var(--mo-border-default)',
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px]"
                        style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
                      >
                        {u.label}
                      </span>
                      <span className="truncate font-mono text-[11px]">{u.url}</span>
                    </div>
                    <CopyChip value={u.url} />
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Topology Graph, RTT Probe & Presence Timeline */}
          <ConnectionGraphCard overview={overview} />

          {/* Inline Advanced Network Config */}
          <section
            className="rounded-2xl border p-4"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold"
            >
              <span>{t('statusDevices.advancedNetworkTitle')}</span>
              <ChevronRight
                className={`h-4 w-4 transition-transform ${advancedOpen ? 'rotate-90' : ''}`}
                style={{ color: 'var(--mo-fg-muted)' }}
              />
            </button>
            {advancedOpen && (
              <div className="mt-3 space-y-3 text-xs">
                <div className="space-y-1">
                  <label className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('statusDevices.relayUrlLabel')}
                  </label>
                  <UiInput
                    value={relayDraft}
                    onChange={(e) => setRelayDraft(e.target.value)}
                    placeholder="https://relay.example.com"
                    className="font-mono text-[11px]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('statusDevices.customPublicUrlLabel')}
                  </label>
                  <UiInput
                    value={customUrlDraft}
                    onChange={(e) => setCustomUrlDraft(e.target.value)}
                    placeholder="https://home.example.com"
                    className="font-mono text-[11px]"
                  />
                </div>
                <div className="flex justify-end">
                  <UiButton
                    size="sm"
                    variant="primary"
                    disabled={busy === 'adv'}
                    onClick={async () => {
                      setBusy('adv');
                      try {
                        const next = await remoteAccessApi.updateConfig({
                          relayUrl: relayDraft.trim(),
                          customPublicUrl: customUrlDraft.trim(),
                        });
                        onOverviewUpdated(next);
                        onNotice(t('statusDevices.saved'));
                      } catch (err) {
                        onNotice(err instanceof Error ? err.message : String(err));
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    {t('statusDevices.saveNetworkConfig')}
                  </UiButton>
                </div>
              </div>
            )}
          </section>

          {/* Traffic */}
          <section
            className="space-y-3 rounded-2xl border p-4"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold">{t('statusDevices.trafficTitle')}</h4>
              <UiSegmentedControl
                value={trafficWindow}
                onChange={setTrafficWindow}
                options={[
                  { id: '5m', label: '5m' },
                  { id: '1h', label: '1h' },
                  { id: '24h', label: '24h' },
                ]}
              />
            </div>

            {trafficRows.length === 0 ? (
              <p className="py-2 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('statusDevices.noTraffic')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b" style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}>
                      <th className="py-1.5 font-medium">{t('statusDevices.transport')}</th>
                      <th className="py-1.5 text-right font-medium">{t('statusDevices.trafficTx')}</th>
                      <th className="py-1.5 text-right font-medium">{t('statusDevices.trafficRx')}</th>
                      <th className="py-1.5 text-right font-medium">{t('statusDevices.trafficTotal')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--mo-border-default)' }}>
                    {trafficRows.map((row) => (
                      <tr key={row.transport}>
                        <td className="py-1.5 font-medium">{row.transport.toUpperCase()}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums">{formatBytes(row.txBytes)}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums">{formatBytes(row.rxBytes)}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums">{formatBytes(row.totalBytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <div className="flex justify-end">
        <UiButton variant="secondary" size="sm" onClick={() => onNavigateSection('devices')}>
          {t('statusDevices.openFullPage')}
        </UiButton>
      </div>
    </div>
  );
}

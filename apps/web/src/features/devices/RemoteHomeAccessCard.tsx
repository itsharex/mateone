import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Globe,
  KeyRound,
  Link2,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Terminal,
  Wifi,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiInput } from '../../components/ui';
import { remoteAccessApi, type RemoteOverview } from './remoteAccessApi';

function CopyButton({ value, testId }: { value: string; testId?: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard?.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button
      data-testid={testId}
      type="button"
      onClick={handleCopy}
      className="mo-hover inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium"
      style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
    >
      {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? t('remote.copied') : t('remote.copy')}</span>
    </button>
  );
}

export function RemoteHomeAccessCard({
  overview,
  onUpdated,
  onNotice,
}: {
  overview: RemoteOverview;
  onUpdated: (next: RemoteOverview) => void;
  onNotice: (msg: string) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [customUrl, setCustomUrl] = useState(overview.config.customPublicUrl ?? '');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setCustomUrl(overview.config.customPublicUrl ?? '');
  }, [overview.config.customPublicUrl]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const remainingSec = Math.max(0, Math.floor((overview.pairCode.expiresAtMs - nowMs) / 1000));
  const formattedCode = `${overview.pairCode.code.slice(0, 3)} ${overview.pairCode.code.slice(3)}`;
  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  const handleToggleGateway = async () => {
    setBusy(true);
    try {
      const next = overview.gateway.running
        ? await remoteAccessApi.stopGateway()
        : await remoteAccessApi.startGateway(overview.config.gatewayPort);
      onUpdated(next);
      onNotice(
        next.gateway.running
          ? t('remote.home.gatewayStarted', { port: next.gateway.port })
          : t('remote.home.gatewayStopped'),
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshCode = async () => {
    setBusy(true);
    try {
      await remoteAccessApi.issuePairCode();
      onUpdated(await remoteAccessApi.overview());
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRotateToken = async () => {
    setBusy(true);
    try {
      await remoteAccessApi.rotateToken();
      onUpdated(await remoteAccessApi.overview());
      onNotice(t('remote.home.tokenRotated'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTunnelToggle = async () => {
    setBusy(true);
    try {
      if (overview.tunnel.status === 'running' || overview.tunnel.status === 'starting') {
        await remoteAccessApi.stopTunnel();
      } else {
        await remoteAccessApi.startTunnel();
      }
      onUpdated(await remoteAccessApi.overview());
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCustomUrl = async () => {
    setBusy(true);
    try {
      const next = await remoteAccessApi.updateConfig({ customPublicUrl: customUrl.trim() });
      onUpdated(next);
      onNotice(t('remote.home.customUrlSaved'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const localTestUrl = `http://127.0.0.1:${overview.gateway.port}`;
  const tunnelActive =
    overview.tunnel.status === 'running' || overview.tunnel.status === 'starting';

  return (
    <section
      data-testid="remote-home-access-card"
      className="space-y-4 rounded-2xl border p-5"
      style={{
        backgroundColor: 'var(--mo-composer-bg)',
        borderColor: 'var(--mo-border-default)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-blue-500" />
            <h2 className="text-sm font-semibold">{t('remote.home.title')}</h2>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
              style={{
                backgroundColor: overview.gateway.running
                  ? 'rgba(16, 185, 129, 0.14)'
                  : 'var(--mo-bg-surface)',
                color: overview.gateway.running ? '#10b981' : 'var(--mo-fg-muted)',
              }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor: overview.gateway.running ? '#10b981' : 'var(--mo-fg-muted)',
                }}
              />
              {overview.gateway.running
                ? t('remote.home.runningPort', { port: overview.gateway.port })
                : t('remote.home.stopped')}
            </span>
          </div>
          <p className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('remote.home.subtitle')}
          </p>
        </div>

        <button
          data-testid="remote-gateway-toggle-btn"
          type="button"
          disabled={busy}
          onClick={() => void handleToggleGateway()}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
          style={
            overview.gateway.running
              ? {
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  color: '#ef4444',
                }
              : {
                  backgroundColor: 'var(--mo-send-bg)',
                  color: 'var(--mo-send-fg)',
                }
          }
        >
          {overview.gateway.running ? (
            <>
              <Square className="h-3 w-3" />
              {t('remote.home.stopGateway')}
            </>
          ) : (
            <>
              <Play className="h-3 w-3" />
              {t('remote.home.startGateway')}
            </>
          )}
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        {/* Left: Access URLs */}
        <div className="space-y-2.5 text-xs lg:col-span-3">
          {/* LAN URLs */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
            style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                <Wifi className="h-3.5 w-3.5 text-emerald-500" />
                {t('remote.home.lanLabel')}
              </div>
              <div className="truncate font-mono text-xs">
                {overview.accessUrls.lanUrls[0] || localTestUrl}
              </div>
            </div>
            <CopyButton value={overview.accessUrls.lanUrls[0] || localTestUrl} />
          </div>

          {/* Tailscale */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
            style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                <Link2 className="h-3.5 w-3.5 text-indigo-500" />
                {t('remote.home.tailscaleLabel')}
              </div>
              <div className="truncate font-mono text-xs" style={{ color: overview.accessUrls.tailscaleUrl ? undefined : 'var(--mo-fg-muted)' }}>
                {overview.accessUrls.tailscaleUrl || t('remote.home.tailscaleHint')}
              </div>
            </div>
            {overview.accessUrls.tailscaleUrl && <CopyButton value={overview.accessUrls.tailscaleUrl} />}
          </div>

          {/* Cloudflare Quick Tunnel */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
            style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                <Globe className="h-3.5 w-3.5 text-orange-500" />
                {t('remote.home.tunnelLabel')}
              </div>
              <div className="truncate font-mono text-xs" style={{ color: overview.tunnel.publicUrl ? undefined : 'var(--mo-fg-muted)' }}>
                {overview.tunnel.publicUrl ||
                  (overview.tunnel.status === 'starting'
                    ? t('remote.home.tunnelStarting')
                    : overview.hardware.cloudflaredAvailable
                      ? t('remote.home.tunnelReady')
                      : t('remote.home.tunnelMissing'))}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {overview.tunnel.publicUrl && <CopyButton value={overview.tunnel.publicUrl} />}
              {overview.hardware.cloudflaredAvailable && overview.gateway.running && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleTunnelToggle()}
                  className="mo-hover h-7 cursor-pointer rounded-lg border px-2.5 text-[11px] font-medium"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  {tunnelActive ? t('remote.home.tunnelStop') : t('remote.home.tunnelStart')}
                </button>
              )}
            </div>
          </div>

          {/* SSH reverse tunnel */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
            style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                <Terminal className="h-3.5 w-3.5" />
                {t('remote.home.reverseSshLabel')}
              </div>
              <div className="truncate font-mono text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {overview.tunnel.reverseSshCommand}
              </div>
            </div>
            <CopyButton value={overview.tunnel.reverseSshCommand} />
          </div>

          {/* Custom Public URL */}
          <div className="flex items-center gap-2">
            <UiInput
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder={t('remote.home.customUrlPlaceholder')}
              className="flex-1 text-xs"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveCustomUrl()}
              className="mo-hover h-9 shrink-0 cursor-pointer rounded-lg border px-3 text-xs font-medium"
              style={{ borderColor: 'var(--mo-border-default)' }}
            >
              {t('common.save')}
            </button>
          </div>
        </div>

        {/* Right: 6-digit Pairing Code + Collapsible Token */}
        <div
          className="flex flex-col justify-between gap-3 rounded-2xl border p-4 lg:col-span-2"
          style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
        >
          <div className="space-y-2 text-center">
            <div className="text-[11px] font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              {t('remote.home.pairCodeTitle')}
            </div>
            <div
              data-testid="remote-pair-code-display"
              className="select-all font-mono text-3xl font-bold tracking-[0.2em]"
            >
              {formattedCode}
            </div>
            <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('remote.home.pairCodeExpires', { time: `${mm}:${ss}` })}
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <CopyButton value={overview.pairCode.code} testId="remote-pair-code-copy" />
              <button
                data-testid="remote-pair-code-refresh"
                type="button"
                disabled={busy}
                onClick={() => void handleRefreshCode()}
                className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium"
                style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
              >
                <RefreshCw className="h-3 w-3" />
                {t('common.refresh')}
              </button>
            </div>
          </div>

          <div className="border-t pt-3 text-xs" style={{ borderColor: 'var(--mo-border-default)' }}>
            <button
              type="button"
              onClick={() => setTokenOpen((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between text-[11px] font-medium"
              style={{ color: 'var(--mo-fg-secondary)' }}
            >
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5" />
                {t('remote.home.permanentTokenTitle')}
              </span>
              {tokenOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
            {tokenOpen && (
              <div className="mt-2 space-y-2">
                <div
                  className="truncate rounded-lg border px-2.5 py-1.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--mo-composer-bg)',
                    borderColor: 'var(--mo-border-default)',
                  }}
                >
                  {overview.config.accessToken}
                </div>
                <div className="flex items-center justify-end gap-2">
                  <CopyButton value={overview.config.accessToken} />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRotateToken()}
                    className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium text-amber-600 dark:text-amber-400"
                    style={{ borderColor: 'var(--mo-border-default)' }}
                  >
                    <RotateCcw className="h-3 w-3" />
                    {t('remote.home.rotateToken')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MonitorCog,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { getConnectionConfig } from '../../lib/connection';
import { UiButton } from '../../components/ui';
import { SettingsAndroidUseCard } from './SettingsAndroidUseCard';

export interface ComputerPermissionsDto {
  platform: string;
  accessibility: string;
  screenRecording: string;
  driverReady: boolean;
  notes: string;
  accessibilitySettingsUrl?: string | null;
  screenRecordingSettingsUrl?: string | null;
  displayServer?: string | null;
  installHint?: string | null;
}

export interface ComputerUseStatusDto {
  enabled: boolean;
  allowDesktopPointer: boolean;
  paused: boolean;
  permissions: ComputerPermissionsDto;
  hasFreshDesktopCapture: boolean;
}

export interface DesktopWindowPreviewDto {
  pid: number;
  windowId: number;
  appName: string;
  title: string;
}

export interface AndroidDeviceDto {
  serial: string;
  state: string;
  model?: string | null;
  product?: string | null;
}

export interface AndroidUseStatusDto {
  enabled: boolean;
  adbPath?: string | null;
  adbSource: string;
  adbAvailable: boolean;
  defaultSerial?: string | null;
  devices: AndroidDeviceDto[];
}

export function buildAutomationApiUrl(path: string, runtimeBaseUrl?: string): string {
  const base = (runtimeBaseUrl ?? getConnectionConfig().localRuntimeUrl).replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export function isPermissionGranted(state?: string): boolean {
  return state === 'granted';
}

export function SettingsComputerUseSection() {
  const { t } = useI18n();
  const [cuStatus, setCuStatus] = useState<ComputerUseStatusDto | null>(null);
  const [androidStatus, setAndroidStatus] = useState<AndroidUseStatusDto | null>(null);
  const [adbDraft, setAdbDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedHint, setCopiedHint] = useState(false);
  const [windows, setWindows] = useState<DesktopWindowPreviewDto[] | null>(null);
  const [capturePreview, setCapturePreview] = useState<{
    captureId: string;
    bytes: number;
    dataBase64?: string | null;
  } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [cuResp, adResp] = await Promise.all([
        fetch(buildAutomationApiUrl('/api/local/computer-use/status')),
        fetch(buildAutomationApiUrl('/api/local/android-use/status')),
      ]);
      if (cuResp.ok) setCuStatus((await cuResp.json()) as ComputerUseStatusDto);
      if (adResp.ok) {
        const ad = (await adResp.json()) as AndroidUseStatusDto;
        setAndroidStatus(ad);
        setAdbDraft((prev) => prev || ad.adbPath || '');
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const patchComputer = useCallback(
    async (patch: Partial<{ enabled: boolean; allowDesktopPointer: boolean; paused: boolean }>) => {
      setBusy(true);
      setError(null);
      try {
        const resp = await fetch(buildAutomationApiUrl('/api/local/computer-use/config'), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        await loadAll();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [loadAll],
  );

  const openPermissionPane = useCallback(async (kind: 'accessibility' | 'screen_recording') => {
    setError(null);
    try {
      const resp = await fetch(buildAutomationApiUrl('/api/local/computer-use/permissions/open'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleListWindows = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const resp = await fetch(buildAutomationApiUrl('/api/local/computer-use/actions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list_windows', payload: {} }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; windows?: DesktopWindowPreviewDto[]; error?: string };
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setWindows(data.windows ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const handleCaptureDesktop = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const resp = await fetch(buildAutomationApiUrl('/api/local/computer-use/actions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_desktop_state', payload: {} }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        captureId?: string;
        bytes?: number;
        dataBase64?: string | null;
        error?: string;
      };
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setCapturePreview({ captureId: data.captureId || '', bytes: data.bytes || 0, dataBase64: data.dataBase64 });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const patchAndroid = useCallback(
    async (patch: Partial<{ enabled: boolean; adbPath: string; defaultSerial: string }>) => {
      setBusy(true);
      setError(null);
      try {
        const resp = await fetch(buildAutomationApiUrl('/api/local/android-use/config'), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        await loadAll();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [loadAll],
  );

  const renderPermissionBadge = (state?: string) => {
    const granted = isPermissionGranted(state);
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
        style={{ backgroundColor: granted ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.14)', color: granted ? '#059669' : '#d97706' }}
      >
        {granted ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
        {granted ? t('settings.computerUse.permGranted') : t('settings.computerUse.permMissing')}
      </span>
    );
  };

  const platform = cuStatus?.permissions?.platform || '';
  const platformLabel =
    platform === 'windows' ? 'Windows' : platform === 'linux' ? 'Linux' : platform === 'macos' ? 'macOS' : platform.toUpperCase();
  const displayServer = cuStatus?.permissions?.displayServer;
  const installHint = cuStatus?.permissions?.installHint;
  const inputPermLabel =
    platform === 'windows'
      ? t('settings.computerUse.permWinInput')
      : platform === 'linux'
        ? t('settings.computerUse.permLinuxInput')
        : t('settings.computerUse.permAccessibility');
  const capturePermLabel =
    platform === 'windows'
      ? t('settings.computerUse.permWinCapture')
      : platform === 'linux'
        ? t('settings.computerUse.permLinuxCapture')
        : t('settings.computerUse.permScreenRecording');

  const handleCopyInstallHint = async () => {
    if (!installHint) return;
    try {
      await navigator.clipboard.writeText(installHint);
      setCopiedHint(true);
      window.setTimeout(() => setCopiedHint(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const cuPill = !cuStatus?.enabled
    ? { label: t('settings.computerUse.statusOff'), ok: false, warn: false }
    : cuStatus.paused
      ? { label: t('settings.computerUse.statusPaused'), ok: false, warn: true }
      : { label: t('settings.computerUse.statusActive'), ok: true, warn: false };

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs" style={{ backgroundColor: 'rgba(239,68,68,0.08)', borderColor: 'rgba(239,68,68,0.35)', color: '#dc2626' }}>
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label={t('settings.browserAutomation.dismissBtn')} className="cursor-pointer opacity-80 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <section
        className="space-y-4 rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              <MonitorCog className="h-4 w-4" style={{ color: 'var(--mo-accent-primary)' }} />
              <span>{t('settings.computerUse.title')}</span>
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor: cuPill.ok ? 'rgba(16,185,129,0.12)' : cuPill.warn ? 'rgba(245,158,11,0.14)' : 'rgba(107,114,128,0.14)',
                  color: cuPill.ok ? '#059669' : cuPill.warn ? '#d97706' : 'var(--mo-fg-muted)',
                }}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${cuPill.ok ? 'bg-emerald-500' : cuPill.warn ? 'bg-amber-500' : 'bg-zinc-400'}`} />
                {cuPill.label}
              </span>
              {platformLabel && (
                <span
                  className="rounded-full border px-2 py-0.5 text-[10px] font-medium"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)', backgroundColor: 'var(--mo-bg-surface)' }}
                >
                  {displayServer ? `${platformLabel} · ${displayServer}` : platformLabel}
                </span>
              )}
            </h3>
            <p className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>{t('settings.computerUse.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            {cuStatus?.enabled && (
              <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => void patchComputer({ paused: !cuStatus.paused })}>
                {cuStatus.paused ? <PlayCircle className="h-3.5 w-3.5 text-emerald-500" /> : <PauseCircle className="h-3.5 w-3.5 text-amber-500" />}
                <span>{cuStatus.paused ? t('settings.computerUse.resumeBtn') : t('settings.computerUse.pauseBtn')}</span>
              </UiButton>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(cuStatus?.enabled)}
              aria-label={t('settings.computerUse.title')}
              disabled={busy}
              onClick={() => void patchComputer({ enabled: !cuStatus?.enabled })}
              className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:opacity-50"
              style={{ backgroundColor: cuStatus?.enabled ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)' }}
            >
              <span className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform" style={{ left: cuStatus?.enabled ? '22px' : '2px' }} />
            </button>
          </div>
        </div>

        <div className="divide-y rounded-xl border" style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}>
          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>{inputPermLabel}</span>
              {renderPermissionBadge(cuStatus?.permissions?.accessibility)}
            </div>
            {platform === 'macos' && (
              <UiButton variant="secondary" size="sm" onClick={() => void openPermissionPane('accessibility')}>
                <ExternalLink className="h-3 w-3" />
                <span>{t('settings.computerUse.openSettingsBtn')}</span>
              </UiButton>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs" style={{ borderColor: 'var(--mo-border-default)' }}>
            <div className="flex items-center gap-2">
              <span className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>{capturePermLabel}</span>
              {renderPermissionBadge(cuStatus?.permissions?.screenRecording)}
            </div>
            {platform === 'macos' && (
              <UiButton variant="secondary" size="sm" onClick={() => void openPermissionPane('screen_recording')}>
                <ExternalLink className="h-3 w-3" />
                <span>{t('settings.computerUse.openSettingsBtn')}</span>
              </UiButton>
            )}
          </div>

          {installHint && (
            <div className="space-y-1.5 p-3.5 text-xs" style={{ borderColor: 'var(--mo-border-default)' }}>
              <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('settings.computerUse.installHintLabel')}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}>
                <code className="font-mono text-[11px]" style={{ color: 'var(--mo-fg-primary)' }}>{installHint}</code>
                <UiButton variant="secondary" size="sm" onClick={() => void handleCopyInstallHint()}>
                  {copiedHint ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedHint ? t('settings.computerUse.copiedHintBtn') : t('settings.computerUse.copyHintBtn')}</span>
                </UiButton>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs" style={{ borderColor: 'var(--mo-border-default)' }}>
            <div className="space-y-0.5">
              <div className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>{t('settings.computerUse.desktopPointerTitle')}</div>
              <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>{t('settings.computerUse.desktopPointerDesc')}</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(cuStatus?.allowDesktopPointer)}
              aria-label={t('settings.computerUse.desktopPointerTitle')}
              disabled={busy}
              onClick={() => void patchComputer({ allowDesktopPointer: !cuStatus?.allowDesktopPointer })}
              className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:opacity-50"
              style={{ backgroundColor: cuStatus?.allowDesktopPointer ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)' }}
            >
              <span className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform" style={{ left: cuStatus?.allowDesktopPointer ? '22px' : '2px' }} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {[
              'settings.computerUse.guardHotkeys',
              'settings.computerUse.guardHostPid',
              'settings.computerUse.guardSnapshot',
              'settings.computerUse.guardPassword',
            ].map((k) => (
              <span key={k} className="rounded-full border px-2 py-0.5 text-[10px]" style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)', backgroundColor: 'var(--mo-bg-surface)' }}>
                {t(k)}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => void loadAll()}>
              <RefreshCw className="h-3 w-3" />
              <span>{t('settings.computerUse.recheckBtn')}</span>
            </UiButton>
            <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => void handleListWindows()}>
              <span>{t('settings.computerUse.testWindowsBtn')}</span>
            </UiButton>
            <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => void handleCaptureDesktop()}>
              <Camera className="h-3 w-3" />
              <span>{t('settings.computerUse.testCaptureBtn')}</span>
            </UiButton>
          </div>
        </div>

        {windows && (
          <div className="space-y-1 rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}>
            <div className="flex items-center justify-between gap-2">
              <div className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>{t('settings.computerUse.windowsHeader', { count: windows.length })}</div>
              <button type="button" onClick={() => setWindows(null)} aria-label={t('settings.browserAutomation.dismissBtn')} className="cursor-pointer rounded p-0.5 hover:opacity-80" style={{ color: 'var(--mo-fg-muted)' }}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <ul className="max-h-36 space-y-0.5 overflow-auto text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {windows.slice(0, 8).map((w, idx) => (
                <li key={`${w.pid}-${w.windowId}-${idx}`} className="truncate">
                  <span className="font-mono text-[10px]">[{w.pid}]</span> {w.appName} — {w.title || '—'}
                </li>
              ))}
            </ul>
          </div>
        )}

        {capturePreview && (
          <div className="space-y-2 rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}>
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                captureId: {capturePreview.captureId} ({capturePreview.bytes} bytes)
              </div>
              <button type="button" onClick={() => setCapturePreview(null)} aria-label={t('settings.browserAutomation.dismissBtn')} className="cursor-pointer rounded p-0.5 hover:opacity-80" style={{ color: 'var(--mo-fg-muted)' }}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {capturePreview.dataBase64 && (
              <img
                src={`data:image/png;base64,${capturePreview.dataBase64}`}
                alt="Desktop capture preview"
                className="max-h-40 rounded-lg border"
                style={{ borderColor: 'var(--mo-border-default)' }}
              />
            )}
          </div>
        )}
      </section>

      <SettingsAndroidUseCard
        status={androidStatus}
        adbDraft={adbDraft}
        busy={busy}
        platform={platform}
        onAdbDraftChange={setAdbDraft}
        onPatch={(patch) => void patchAndroid(patch)}
        onRefresh={() => void loadAll()}
      />
    </div>
  );
}

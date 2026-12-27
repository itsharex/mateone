import { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ExternalLink,
  MonitorCog,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Smartphone,
  AlertTriangle,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { getConnectionConfig } from '../../lib/connection';
import { UiButton, UiInput } from '../../components/ui';

export interface ComputerPermissionsDto {
  platform: string;
  accessibility: string;
  screenRecording: string;
  driverReady: boolean;
  notes: string;
  accessibilitySettingsUrl?: string | null;
  screenRecordingSettingsUrl?: string | null;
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
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${base}${clean}`;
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
      if (cuResp.ok) {
        setCuStatus((await cuResp.json()) as ComputerUseStatusDto);
      }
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
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        windows?: DesktopWindowPreviewDto[];
        error?: string;
      };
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
      setCapturePreview({
        captureId: data.captureId || '',
        bytes: data.bytes || 0,
        dataBase64: data.dataBase64,
      });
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
        style={{
          backgroundColor: granted ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.14)',
          color: granted ? '#059669' : '#d97706',
        }}
      >
        {granted ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
        {granted ? t('settings.computerUse.permGranted') : t('settings.computerUse.permMissing')}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {error && (
        <div
          className="rounded-xl border px-3 py-2 text-xs"
          style={{
            backgroundColor: 'rgba(239,68,68,0.08)',
            borderColor: 'rgba(239,68,68,0.35)',
            color: '#dc2626',
          }}
        >
          {error}
        </div>
      )}

      {/* Card 1: Computer Use */}
      <section
        className="space-y-4 rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              <MonitorCog className="h-4 w-4" style={{ color: 'var(--mo-accent-primary)' }} />
              <span>{t('settings.computerUse.title')}</span>
            </h3>
            <p className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('settings.computerUse.subtitle')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {cuStatus?.enabled && (
              <UiButton
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void patchComputer({ paused: !cuStatus.paused })}
              >
                {cuStatus.paused ? (
                  <PlayCircle className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <PauseCircle className="h-3.5 w-3.5 text-amber-500" />
                )}
                <span>
                  {cuStatus.paused
                    ? t('settings.computerUse.resumeBtn')
                    : t('settings.computerUse.pauseBtn')}
                </span>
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
              style={{
                backgroundColor: cuStatus?.enabled ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
              }}
            >
              <span
                className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform"
                style={{ left: cuStatus?.enabled ? '22px' : '2px' }}
              />
            </button>
          </div>
        </div>

        <div
          className="divide-y rounded-xl border"
          style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
        >
          {/* Accessibility permission */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                {t('settings.computerUse.permAccessibility')}
              </span>
              {renderPermissionBadge(cuStatus?.permissions?.accessibility)}
            </div>
            {cuStatus?.permissions?.platform === 'macos' && (
              <UiButton variant="secondary" size="sm" onClick={() => void openPermissionPane('accessibility')}>
                <ExternalLink className="h-3 w-3" />
                <span>{t('settings.computerUse.openSettingsBtn')}</span>
              </UiButton>
            )}
          </div>

          {/* Screen Recording permission */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs"
            style={{ borderColor: 'var(--mo-border-default)' }}
          >
            <div className="flex items-center gap-2">
              <span className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                {t('settings.computerUse.permScreenRecording')}
              </span>
              {renderPermissionBadge(cuStatus?.permissions?.screenRecording)}
            </div>
            {cuStatus?.permissions?.platform === 'macos' && (
              <UiButton variant="secondary" size="sm" onClick={() => void openPermissionPane('screen_recording')}>
                <ExternalLink className="h-3 w-3" />
                <span>{t('settings.computerUse.openSettingsBtn')}</span>
              </UiButton>
            )}
          </div>

          {/* Desktop pointer opt-in */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs"
            style={{ borderColor: 'var(--mo-border-default)' }}
          >
            <div className="space-y-0.5">
              <div className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                {t('settings.computerUse.desktopPointerTitle')}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('settings.computerUse.desktopPointerDesc')}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(cuStatus?.allowDesktopPointer)}
              aria-label={t('settings.computerUse.desktopPointerTitle')}
              disabled={busy}
              onClick={() => void patchComputer({ allowDesktopPointer: !cuStatus?.allowDesktopPointer })}
              className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:opacity-50"
              style={{
                backgroundColor: cuStatus?.allowDesktopPointer ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
              }}
            >
              <span
                className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform"
                style={{ left: cuStatus?.allowDesktopPointer ? '22px' : '2px' }}
              />
            </button>
          </div>
        </div>

        {/* Diagnostics & safety badges */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {[
              'settings.computerUse.guardHotkeys',
              'settings.computerUse.guardHostPid',
              'settings.computerUse.guardSnapshot',
              'settings.computerUse.guardPassword',
            ].map((k) => (
              <span
                key={k}
                className="rounded-full border px-2 py-0.5 text-[10px]"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  color: 'var(--mo-fg-muted)',
                  backgroundColor: 'var(--mo-bg-surface)',
                }}
              >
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
          <div
            className="space-y-1 rounded-xl border p-3 text-xs"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
          >
            <div className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
              {t('settings.computerUse.windowsHeader', { count: windows.length })}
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
          <div
            className="space-y-2 rounded-xl border p-3 text-xs"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
          >
            <div className="font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
              captureId: {capturePreview.captureId} ({capturePreview.bytes} bytes)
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

      {/* Card 2: Android ADB */}
      <section
        className="space-y-4 rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              <Smartphone className="h-4 w-4" style={{ color: 'var(--mo-accent-primary)' }} />
              <span>{t('settings.androidUse.title')}</span>
            </h3>
            <p className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('settings.androidUse.subtitle')}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(androidStatus?.enabled)}
            aria-label={t('settings.androidUse.title')}
            disabled={busy}
            onClick={() => void patchAndroid({ enabled: !androidStatus?.enabled })}
            className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:opacity-50"
            style={{
              backgroundColor: androidStatus?.enabled ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
            }}
          >
            <span
              className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform"
              style={{ left: androidStatus?.enabled ? '22px' : '2px' }}
            />
          </button>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] flex-1 space-y-1 text-xs">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              {t('settings.androidUse.adbPathLabel')} ({androidStatus?.adbSource || 'missing'})
            </span>
            <UiInput
              value={adbDraft}
              onChange={(e) => setAdbDraft(e.target.value)}
              placeholder="/path/to/platform-tools/adb"
              className="font-mono"
            />
          </label>
          <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => void patchAndroid({ adbPath: adbDraft })}>
            <span>{t('settings.androidUse.saveAdbBtn')}</span>
          </UiButton>
          <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => void loadAll()}>
            <RefreshCw className="h-3 w-3" />
            <span>{t('settings.androidUse.refreshDevicesBtn')}</span>
          </UiButton>
        </div>

        <div
          className="rounded-xl border p-3 text-xs"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
        >
          {androidStatus?.devices?.length ? (
            <ul className="space-y-1">
              {androidStatus.devices.map((d) => (
                <li key={d.serial} className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px]" style={{ color: 'var(--mo-fg-primary)' }}>
                    {d.serial} {d.model ? `· ${d.model}` : ''}
                  </span>
                  <span className="rounded-full px-2 py-0.5 text-[10px]" style={{ backgroundColor: 'var(--mo-bg-elevated)', color: 'var(--mo-fg-muted)' }}>
                    {d.state}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {androidStatus?.adbAvailable
                ? t('settings.androidUse.noDevices')
                : t('settings.androidUse.adbMissing')}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

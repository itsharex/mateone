import { useState } from 'react';
import { Camera, RefreshCw, Smartphone, X } from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiButton, UiInput } from '../../components/ui';
import { buildAutomationApiUrl, type AndroidUseStatusDto } from './SettingsComputerUseSection';

interface SettingsAndroidUseCardProps {
  status: AndroidUseStatusDto | null;
  adbDraft: string;
  busy: boolean;
  platform?: string;
  onAdbDraftChange: (next: string) => void;
  onPatch: (patch: Partial<{ enabled: boolean; adbPath: string; defaultSerial: string }>) => void;
  onRefresh: () => void;
}

interface AndroidCapturePreview {
  serial: string;
  bytes: number;
  uiNodes: number;
  dataBase64?: string | null;
}

function defaultAdbPlaceholder(platform?: string): string {
  const p = (platform || (typeof navigator !== 'undefined' ? navigator.platform : '')).toLowerCase();
  if (p.includes('win')) return 'C:\\Users\\you\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe';
  if (p.includes('mac') || p.includes('darwin')) return '~/Library/Android/sdk/platform-tools/adb';
  return '~/Android/Sdk/platform-tools/adb';
}

export function SettingsAndroidUseCard({
  status,
  adbDraft,
  busy,
  platform,
  onAdbDraftChange,
  onPatch,
  onRefresh,
}: SettingsAndroidUseCardProps) {
  const { t } = useI18n();
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [preview, setPreview] = useState<AndroidCapturePreview | null>(null);

  const onlineDevice = status?.devices?.find((d) => d.state === 'device');

  const handleTestCapture = async () => {
    if (!onlineDevice) return;
    setTesting(true);
    setTestError(null);
    try {
      const resp = await fetch(buildAutomationApiUrl('/api/local/android-use/actions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_state', payload: { serial: onlineDevice.serial } }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        serial?: string;
        bytes?: number;
        uiTree?: unknown[];
        dataBase64?: string | null;
        error?: string;
      };
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setPreview({
        serial: data.serial || onlineDevice.serial,
        bytes: data.bytes || 0,
        uiNodes: Array.isArray(data.uiTree) ? data.uiTree.length : 0,
        dataBase64: data.dataBase64,
      });
    } catch (err) {
      setTestError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  return (
    <section
      className="space-y-4 rounded-2xl border p-5"
      style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
            <Smartphone className="h-4 w-4" style={{ color: 'var(--mo-accent-primary)' }} />
            <span>{t('settings.androidUse.title')}</span>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
              style={{
                backgroundColor: onlineDevice ? 'rgba(16,185,129,0.12)' : 'rgba(107,114,128,0.14)',
                color: onlineDevice ? '#059669' : 'var(--mo-fg-muted)',
              }}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${onlineDevice ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
              {onlineDevice ? onlineDevice.model || onlineDevice.serial : t('settings.androidUse.noOnlineBadge')}
            </span>
          </h3>
          <p className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('settings.androidUse.subtitle')}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(status?.enabled)}
          aria-label={t('settings.androidUse.title')}
          disabled={busy}
          onClick={() => onPatch({ enabled: !status?.enabled })}
          className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:opacity-50"
          style={{
            backgroundColor: status?.enabled ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
          }}
        >
          <span
            className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform"
            style={{ left: status?.enabled ? '22px' : '2px' }}
          />
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[220px] flex-1 space-y-1 text-xs">
          <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
            {t('settings.androidUse.adbPathLabel')} ({status?.adbSource || 'missing'})
          </span>
          <UiInput
            value={adbDraft}
            onChange={(e) => onAdbDraftChange(e.target.value)}
            placeholder={defaultAdbPlaceholder(platform)}
            className="font-mono"
          />
        </label>
        <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => onPatch({ adbPath: adbDraft })}>
          <span>{t('settings.androidUse.saveAdbBtn')}</span>
        </UiButton>
        <UiButton variant="secondary" size="sm" disabled={busy} onClick={onRefresh}>
          <RefreshCw className="h-3 w-3" />
          <span>{t('settings.androidUse.refreshDevicesBtn')}</span>
        </UiButton>
        {status?.enabled && onlineDevice && (
          <UiButton variant="secondary" size="sm" disabled={busy || testing} onClick={() => void handleTestCapture()}>
            <Camera className="h-3 w-3" />
            <span>{t('settings.androidUse.testCaptureBtn')}</span>
          </UiButton>
        )}
      </div>

      {testError && (
        <div className="rounded-xl border px-3 py-2 text-xs" style={{ backgroundColor: 'rgba(239,68,68,0.08)', borderColor: 'rgba(239,68,68,0.35)', color: '#dc2626' }}>
          {testError}
        </div>
      )}

      <div
        className="rounded-xl border p-3 text-xs"
        style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
      >
        {status?.devices?.length ? (
          <ul className="space-y-1">
            {status.devices.map((d) => (
              <li key={d.serial} className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px]" style={{ color: 'var(--mo-fg-primary)' }}>
                  {d.serial} {d.model ? `· ${d.model}` : ''}
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: d.state === 'device' ? 'rgba(16,185,129,0.12)' : 'var(--mo-bg-elevated)',
                    color: d.state === 'device' ? '#059669' : 'var(--mo-fg-muted)',
                  }}
                >
                  {d.state}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {status?.adbAvailable
              ? t('settings.androidUse.noDevices')
              : t('settings.androidUse.adbMissing')}
          </div>
        )}
      </div>

      {preview && (
        <div
          className="space-y-2 rounded-xl border p-3 text-xs"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {preview.serial} · {preview.bytes} bytes · {t('settings.androidUse.uiNodesBadge', { count: preview.uiNodes })}
            </div>
            <button
              type="button"
              onClick={() => setPreview(null)}
              aria-label={t('settings.browserAutomation.dismissBtn')}
              className="cursor-pointer rounded p-0.5 hover:opacity-80"
              style={{ color: 'var(--mo-fg-muted)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {preview.dataBase64 && (
            <img
              src={`data:image/png;base64,${preview.dataBase64}`}
              alt="Android capture preview"
              className="max-h-56 rounded-lg border"
              style={{ borderColor: 'var(--mo-border-default)' }}
            />
          )}
        </div>
      )}
    </section>
  );
}

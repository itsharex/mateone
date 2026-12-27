import { RefreshCw, Smartphone } from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiButton, UiInput } from '../../components/ui';
import type { AndroidUseStatusDto } from './SettingsComputerUseSection';

interface SettingsAndroidUseCardProps {
  status: AndroidUseStatusDto | null;
  adbDraft: string;
  busy: boolean;
  platform?: string;
  onAdbDraftChange: (next: string) => void;
  onPatch: (patch: Partial<{ enabled: boolean; adbPath: string; defaultSerial: string }>) => void;
  onRefresh: () => void;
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

  return (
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
      </div>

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
                  style={{ backgroundColor: 'var(--mo-bg-elevated)', color: 'var(--mo-fg-muted)' }}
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
    </section>
  );
}

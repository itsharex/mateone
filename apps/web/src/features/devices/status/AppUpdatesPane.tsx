import { useCallback, useState } from 'react';
import { ArrowDownToLine, CheckCircle2, ExternalLink, RefreshCw, Sparkles } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { getConnectionConfig, isTauriDesktop } from '../../../lib/connection';
import {
  checkDesktopAppUpdate,
  installDesktopAppUpdate,
  type DesktopAppUpdateInfo,
} from '../../../lib/localRuntime';
import { UiButton } from '../../../components/ui';

const GITHUB_RELEASES_URL = 'https://github.com/mateaix/mateone/releases';
const GITEE_RELEASES_URL = 'https://gitee.com/mateos/mateone/releases';

interface AppUpdatesPaneProps {
  appVersion: string;
  backendHealthy: boolean | null;
  updateInfo: DesktopAppUpdateInfo | null;
  onUpdateInfoChange: (info: DesktopAppUpdateInfo | null) => void;
}

export function AppUpdatesPane({
  appVersion,
  backendHealthy,
  updateInfo,
  onUpdateInfoChange,
}: AppUpdatesPaneProps) {
  const { t } = useI18n();
  const isDesktop = isTauriDesktop();
  const connCfg = getConnectionConfig();
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCheck = useCallback(async () => {
    if (!isDesktop || checking) return;
    setChecking(true);
    setError(null);
    try {
      const res = await checkDesktopAppUpdate();
      onUpdateInfoChange(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  }, [checking, isDesktop, onUpdateInfoChange]);

  const handleInstall = useCallback(async () => {
    if (!isDesktop || installing) return;
    setInstalling(true);
    setError(null);
    try {
      await installDesktopAppUpdate();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setInstalling(false);
    }
  }, [installing, isDesktop]);

  const notesExcerpt = updateInfo?.releaseNotes ? updateInfo.releaseNotes.trim().slice(0, 420) : '';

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
            <Sparkles className="h-6 w-6" style={{ color: 'var(--mo-accent-primary)' }} />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold">{t('statusDevices.updatesTitle')}</h3>
            <p className="font-mono text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('statusDevices.currentVersion')}: v{appVersion}
            </p>
          </div>
        </div>
      </div>

      {/* Update Action Card */}
      <section
        className="space-y-3 rounded-2xl border p-4"
        style={{
          backgroundColor: 'var(--mo-bg-surface)',
          borderColor: 'var(--mo-border-default)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold">MateOne v{appVersion}</span>
          <div className="flex flex-wrap items-center gap-2">
            {isDesktop && (
              <UiButton
                variant="secondary"
                size="sm"
                disabled={checking || installing}
                onClick={() => void handleCheck()}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                <span>
                  {checking ? t('statusDevices.checking') : t('statusDevices.checkUpdates')}
                </span>
              </UiButton>
            )}
            <a
              href={GITHUB_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="mo-hover inline-flex h-8 items-center gap-1 rounded-xl border px-3 text-xs"
              style={{
                backgroundColor: 'var(--mo-bg-elevated)',
                borderColor: 'var(--mo-border-default)',
                color: 'var(--mo-fg-secondary)',
              }}
            >
              <span>GitHub</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={GITEE_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="mo-hover inline-flex h-8 items-center gap-1 rounded-xl border px-3 text-xs"
              style={{
                backgroundColor: 'var(--mo-bg-elevated)',
                borderColor: 'var(--mo-border-default)',
                color: 'var(--mo-fg-secondary)',
              }}
            >
              <span>Gitee</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {!isDesktop && (
          <div
            className="rounded-xl border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--mo-bg-canvas)',
              borderColor: 'var(--mo-border-default)',
              color: 'var(--mo-fg-muted)',
            }}
          >
            {t('statusDevices.webUpdateHint')}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-500">
            {error}
          </div>
        )}

        {updateInfo && !updateInfo.updateAvailable && (
          <div
            className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs text-emerald-600 dark:text-emerald-400"
            style={{
              backgroundColor: 'var(--mo-bg-canvas)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{t('statusDevices.upToDate')}</span>
          </div>
        )}

        {updateInfo?.updateAvailable && (
          <div
            className="space-y-2.5 rounded-xl border p-3"
            style={{
              backgroundColor: 'rgba(59,130,246,0.08)',
              borderColor: 'rgba(59,130,246,0.3)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                {t('statusDevices.updateAvailable', { version: updateInfo.latestVersion ?? '' })}
              </span>
              <UiButton
                size="sm"
                variant="primary"
                disabled={installing}
                onClick={() => void handleInstall()}
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                <span>
                  {installing ? t('statusDevices.installing') : t('statusDevices.installRestart')}
                </span>
              </UiButton>
            </div>
            {notesExcerpt && (
              <p className="whitespace-pre-line text-[11px]" style={{ color: 'var(--mo-fg-secondary)' }}>
                {notesExcerpt}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Environment Summary */}
      <section
        className="divide-y rounded-2xl border px-4 py-1"
        style={{
          backgroundColor: 'var(--mo-bg-surface)',
          borderColor: 'var(--mo-border-default)',
        }}
      >
        <div className="py-2.5 text-xs font-semibold">{t('statusDevices.environmentTitle')}</div>
        <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
          <span style={{ color: 'var(--mo-fg-muted)' }}>{t('statusDevices.connectionMode')}</span>
          <span className="font-medium uppercase">{connCfg.mode}</span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
          <span style={{ color: 'var(--mo-fg-muted)' }}>{t('statusDevices.runtimeEndpoint')}</span>
          <span className="truncate font-mono text-[11px]">{connCfg.localRuntimeUrl}</span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
          <span style={{ color: 'var(--mo-fg-muted)' }}>{t('statusDevices.backendStatus')}</span>
          <span
            className="font-medium"
            style={{
              color:
                backendHealthy === null
                  ? 'var(--mo-fg-muted)'
                  : backendHealthy
                    ? '#10b981'
                    : '#ef4444',
            }}
          >
            {backendHealthy === null
              ? '—'
              : backendHealthy
                ? t('statusDevices.backendOnline')
                : t('statusDevices.backendOffline')}
          </span>
        </div>
      </section>
    </div>
  );
}

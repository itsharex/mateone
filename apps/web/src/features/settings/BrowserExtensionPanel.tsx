import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  Globe,
  PauseCircle,
  Puzzle,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiButton } from '../../components/ui';
import {
  buildBrowserExtApiUrl,
  formatHeartbeatAge,
  type BrowserExtStatusDto,
  type TestedTabPreview,
} from './SettingsBrowserAutomationSection';

interface BrowserExtensionPanelProps {
  status: BrowserExtStatusDto | null;
  busy: boolean;
  copiedCode: boolean;
  testedTabs: TestedTabPreview[] | null;
  onCopyCode: () => void;
  onRotateCode: () => void;
  onOpenDir: () => void;
  onTestReadTabs: () => void;
  onDismissTabs: () => void;
  onRevokeClient: (clientId: string) => void;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function BrowserExtensionPanel({
  status,
  busy,
  copiedCode,
  testedTabs,
  onCopyCode,
  onRotateCode,
  onOpenDir,
  onTestReadTabs,
  onDismissTabs,
  onRevokeClient,
}: BrowserExtensionPanelProps) {
  const { t } = useI18n();
  const [guideOpen, setGuideOpen] = useState(true);
  const [copiedDir, setCopiedDir] = useState(false);
  const [remainingSec, setRemainingSec] = useState<number>(status?.pairCode?.ttlSeconds ?? 0);

  useEffect(() => {
    const expiresAt = status?.pairCode?.expiresAt;
    if (!expiresAt) {
      setRemainingSec(status?.pairCode?.ttlSeconds ?? 0);
      return;
    }
    const update = () => {
      const diff = Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000);
      setRemainingSec(Math.max(0, diff));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [status?.pairCode?.expiresAt, status?.pairCode?.ttlSeconds]);

  const handleCopyDir = async () => {
    const dir = status?.extensionDir;
    if (!dir) return;
    try {
      await navigator.clipboard.writeText(dir);
      setCopiedDir(true);
      window.setTimeout(() => setCopiedDir(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const connectedCount = status?.connectedCount ?? 0;

  return (
    <div className="space-y-3 p-4" style={{ borderColor: 'var(--mo-border-default)' }}>
      {connectedCount === 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 basis-[260px] items-start gap-2.5">
              <Puzzle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--mo-fg-muted)' }} />
              <div className="space-y-0.5">
                <div className="text-xs font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                  {t('settings.browserAutomation.installTitle')}
                </div>
                <p className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {t('settings.browserAutomation.installDesc')}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <UiButton
                variant="secondary"
                size="sm"
                disabled={!status?.extensionDirExists}
                onClick={onOpenDir}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>{t('settings.browserAutomation.openDirBtn')}</span>
              </UiButton>
              {status?.extensionDir && (
                <UiButton variant="secondary" size="sm" onClick={() => void handleCopyDir()}>
                  {copiedDir ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>
                    {copiedDir
                      ? t('settings.browserAutomation.copied')
                      : t('settings.browserAutomation.copyDirBtn')}
                  </span>
                </UiButton>
              )}
              <a
                href={buildBrowserExtApiUrl('/api/local/browser-ext/download.zip')}
                download="mateone-chrome-extension.zip"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  color: 'var(--mo-fg-primary)',
                  backgroundColor: 'var(--mo-bg-elevated)',
                }}
              >
                <Download className="h-3.5 w-3.5" />
                <span>{t('settings.browserAutomation.downloadZipBtn')}</span>
              </a>
            </div>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                <span>{t('settings.browserAutomation.pairCodeLabel')}</span>
                <span className="rounded-full px-1.5 py-0.5 font-mono text-[10px]" style={{ backgroundColor: 'var(--mo-bg-surface)' }}>
                  {t('settings.browserAutomation.pairCodeTtl', { time: formatCountdown(remainingSec) })}
                </span>
              </div>
              <button
                type="button"
                onClick={onCopyCode}
                title={t('settings.browserAutomation.copyCodeBtn')}
                className="cursor-pointer font-mono text-lg font-semibold tracking-[0.22em] transition-opacity hover:opacity-80"
                style={{ color: 'var(--mo-fg-primary)' }}
              >
                {status?.pairCode?.code ?? '------'}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <UiButton variant="secondary" size="sm" onClick={onCopyCode}>
                {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                <span>
                  {copiedCode ? t('settings.browserAutomation.copied') : t('settings.browserAutomation.copyCodeBtn')}
                </span>
              </UiButton>
              <UiButton variant="secondary" size="sm" disabled={busy} onClick={onRotateCode}>
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{t('settings.browserAutomation.refreshCodeBtn')}</span>
              </UiButton>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setGuideOpen((v) => !v)}
            className="flex cursor-pointer items-center gap-1 text-[11px] font-medium"
            style={{ color: 'var(--mo-fg-secondary)' }}
          >
            {guideOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <span>{t('settings.browserAutomation.guideToggle')}</span>
          </button>
          {guideOpen && (
            <ol className="list-decimal space-y-1 pl-5 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              <li>{t('settings.browserAutomation.guideStep1')}</li>
              <li>{t('settings.browserAutomation.guideStep2')}</li>
              <li>{t('settings.browserAutomation.guideStep3')}</li>
            </ol>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-600">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{t('settings.browserAutomation.connectedBadge', { count: connectedCount })}</span>
            </div>
            <UiButton variant="secondary" size="sm" disabled={busy} onClick={onTestReadTabs}>
              <Globe className="h-3.5 w-3.5" />
              <span>{t('settings.browserAutomation.testTabsBtn')}</span>
            </UiButton>
          </div>

          <div className="space-y-2">
            {(status?.clients ?? []).map((client) => (
              <div
                key={client.clientId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                    <span>{client.profileLabel}</span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] uppercase"
                      style={{ backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-muted)' }}
                    >
                      {client.browser} v{client.version || '0.3.1'}
                    </span>
                    {client.paused && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-600">
                        <PauseCircle className="h-3 w-3" />
                        {t('settings.browserAutomation.pausedLabel')}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('settings.browserAutomation.clientMeta', {
                      status: client.connected
                        ? t('settings.browserAutomation.online')
                        : t('settings.browserAutomation.offline'),
                      tabs: client.agentTabCount,
                    })}
                    {client.connected && client.lastHeartbeatAgeMs != null && (
                      <span className="ml-2 font-mono text-[10px] opacity-80">
                        · {formatHeartbeatAge(client.lastHeartbeatAgeMs)}
                      </span>
                    )}
                  </div>
                </div>
                <UiButton
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => onRevokeClient(client.clientId)}
                >
                  <Trash2 className="h-3.5 w-3.5 text-red-500" />
                  <span>{t('settings.browserAutomation.revokeBtn')}</span>
                </UiButton>
              </div>
            ))}
          </div>

          {testedTabs && (
            <div
              className="space-y-1.5 rounded-xl border p-3 text-xs"
              style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                  {t('settings.browserAutomation.testedTabsHeader', { count: testedTabs.length })}
                </div>
                <button
                  type="button"
                  onClick={onDismissTabs}
                  aria-label={t('settings.browserAutomation.dismissBtn')}
                  className="cursor-pointer rounded p-0.5 transition-opacity hover:opacity-80"
                  style={{ color: 'var(--mo-fg-muted)' }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <ul className="max-h-40 space-y-1 overflow-auto text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {testedTabs.slice(0, 10).map((tab) => (
                  <li key={String(tab.id)} className="truncate">
                    <span className="font-mono text-[10px] opacity-70">[{tab.owner || 'user'}]</span>{' '}
                    {tab.title || tab.url}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 pt-1">
        {[
          'settings.browserAutomation.capNoDebugger',
          'settings.browserAutomation.capBackgroundWin',
          'settings.browserAutomation.capSnapshot',
          'settings.browserAutomation.capWaits',
          'settings.browserAutomation.capUpload',
          'settings.browserAutomation.capObservability',
        ].map((key) => (
          <span
            key={key}
            className="rounded-full border px-2 py-0.5 text-[10px]"
            style={{
              borderColor: 'var(--mo-border-default)',
              color: 'var(--mo-fg-muted)',
              backgroundColor: 'var(--mo-bg-elevated)',
            }}
          >
            {t(key)}
          </span>
        ))}
      </div>
    </div>
  );
}

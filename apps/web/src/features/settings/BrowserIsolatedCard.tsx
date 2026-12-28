import { useState } from 'react';
import { Camera, ExternalLink, Globe, Play, Square, X } from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiButton, UiInput, UiSegmentedControl } from '../../components/ui';
import type { IsolatedBrowserStatusDto, TestedTabPreview } from './SettingsBrowserAutomationSection';

interface BrowserIsolatedCardProps {
  isolated?: IsolatedBrowserStatusDto | null;
  busy: boolean;
  testedTabs: TestedTabPreview[] | null;
  screenshotDataUrl: string | null;
  onAction: (action: 'start' | 'stop', headless?: boolean) => void;
  onTestReadTabs: () => void;
  onDismissTabs: () => void;
  onQuickOpen: (url: string) => void;
  onCaptureScreenshot: () => void;
  onDismissScreenshot: () => void;
}

export function BrowserIsolatedCard({
  isolated,
  busy,
  testedTabs,
  screenshotDataUrl,
  onAction,
  onTestReadTabs,
  onDismissTabs,
  onQuickOpen,
  onCaptureScreenshot,
  onDismissScreenshot,
}: BrowserIsolatedCardProps) {
  const { t } = useI18n();
  const [launchMode, setLaunchMode] = useState<'visible' | 'headless'>('visible');
  const [quickUrl, setQuickUrl] = useState('https://example.com');

  const submitQuickOpen = () => {
    const trimmed = quickUrl.trim();
    if (!trimmed) return;
    onQuickOpen(trimmed);
  };

  return (
    <div className="space-y-3 p-4" style={{ borderColor: 'var(--mo-border-default)' }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
            <span>{isolated?.browserName || t('settings.browserAutomation.targetIsolated')}</span>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
              style={{
                backgroundColor: isolated?.running ? 'rgba(16,185,129,0.12)' : 'rgba(107,114,128,0.14)',
                color: isolated?.running ? '#059669' : 'var(--mo-fg-muted)',
              }}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${isolated?.running ? 'animate-pulse bg-emerald-500' : 'bg-zinc-400'}`}
              />
              {isolated?.running
                ? t('settings.browserAutomation.isolatedRunning', { tabs: isolated.tabCount })
                : t('settings.browserAutomation.isolatedStopped')}
            </span>
          </div>
          <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {isolated?.installed
              ? t('settings.browserAutomation.isolatedMeta', { port: isolated.cdpPort })
              : t('settings.browserAutomation.isolatedMissing')}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isolated?.running ? (
            <>
              <UiButton variant="secondary" size="sm" disabled={busy} onClick={onTestReadTabs}>
                <Globe className="h-3.5 w-3.5" />
                <span>{t('settings.browserAutomation.testTabsBtn')}</span>
              </UiButton>
              <UiButton variant="secondary" size="sm" disabled={busy} onClick={onCaptureScreenshot}>
                <Camera className="h-3.5 w-3.5" />
                <span>{t('settings.browserAutomation.isolatedScreenshotBtn')}</span>
              </UiButton>
              <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => onAction('stop')}>
                <Square className="h-3 w-3" />
                <span>{t('settings.browserAutomation.isolatedStopBtn')}</span>
              </UiButton>
            </>
          ) : (
            <>
              <UiSegmentedControl
                value={launchMode}
                onChange={(next) => setLaunchMode(next as 'visible' | 'headless')}
                options={[
                  { id: 'visible', label: t('settings.browserAutomation.isolatedVisible') },
                  { id: 'headless', label: t('settings.browserAutomation.isolatedHeadless') },
                ]}
              />
              <UiButton
                variant="primary"
                size="sm"
                disabled={busy || !isolated?.installed}
                onClick={() => onAction('start', launchMode === 'headless')}
              >
                <Play className="h-3 w-3" />
                <span>{t('settings.browserAutomation.isolatedStartBtn')}</span>
              </UiButton>
            </>
          )}
        </div>
      </div>

      {isolated?.running && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-xl border p-2.5"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
        >
          <UiInput
            value={quickUrl}
            onChange={(e) => setQuickUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitQuickOpen();
              }
            }}
            placeholder={t('settings.browserAutomation.quickOpenPlaceholder')}
            className="min-w-[200px] flex-1 font-mono text-xs"
          />
          <UiButton variant="secondary" size="sm" disabled={busy || !quickUrl.trim()} onClick={submitQuickOpen}>
            <ExternalLink className="h-3.5 w-3.5" />
            <span>{t('settings.browserAutomation.quickOpenBtn')}</span>
          </UiButton>
        </div>
      )}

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
                {tab.title || tab.url}
              </li>
            ))}
          </ul>
        </div>
      )}

      {screenshotDataUrl && (
        <div
          className="space-y-2 rounded-xl border p-3 text-xs"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
              {t('settings.browserAutomation.isolatedScreenshotBtn')}
            </span>
            <button
              type="button"
              onClick={onDismissScreenshot}
              aria-label={t('settings.browserAutomation.dismissBtn')}
              className="cursor-pointer rounded p-0.5 transition-opacity hover:opacity-80"
              style={{ color: 'var(--mo-fg-muted)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <img
            src={screenshotDataUrl}
            alt="Isolated browser preview"
            className="max-h-56 w-full rounded-lg border object-contain"
            style={{ borderColor: 'var(--mo-border-default)' }}
          />
        </div>
      )}
    </div>
  );
}

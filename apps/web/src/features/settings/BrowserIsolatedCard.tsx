import { Globe } from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiButton } from '../../components/ui';
import type { IsolatedBrowserStatusDto, TestedTabPreview } from './SettingsBrowserAutomationSection';

interface BrowserIsolatedCardProps {
  isolated?: IsolatedBrowserStatusDto | null;
  busy: boolean;
  testedTabs: TestedTabPreview[] | null;
  onAction: (action: 'start' | 'stop') => void;
  onTestReadTabs: () => void;
}

export function BrowserIsolatedCard({
  isolated,
  busy,
  testedTabs,
  onAction,
  onTestReadTabs,
}: BrowserIsolatedCardProps) {
  const { t } = useI18n();

  return (
    <div className="space-y-3 p-4" style={{ borderColor: 'var(--mo-border-default)' }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5 text-xs">
          <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
            <span>{isolated?.browserName || t('settings.browserAutomation.targetIsolated')}</span>
            <span
              className="rounded-full px-2 py-0.5 text-[10px] font-medium"
              style={{
                backgroundColor: isolated?.running ? 'rgba(16,185,129,0.12)' : 'rgba(107,114,128,0.14)',
                color: isolated?.running ? '#059669' : 'var(--mo-fg-muted)',
              }}
            >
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
              <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => onAction('stop')}>
                <span>{t('settings.browserAutomation.isolatedStopBtn')}</span>
              </UiButton>
            </>
          ) : (
            <UiButton
              variant="primary"
              size="sm"
              disabled={busy || !isolated?.installed}
              onClick={() => onAction('start')}
            >
              <span>{t('settings.browserAutomation.isolatedStartBtn')}</span>
            </UiButton>
          )}
        </div>
      </div>

      {testedTabs && (
        <div
          className="space-y-1.5 rounded-xl border p-3 text-xs"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
        >
          <div className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
            {t('settings.browserAutomation.testedTabsHeader', { count: testedTabs.length })}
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
    </div>
  );
}

import { Check, Copy, RefreshCw, Trash2 } from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiButton } from '../../components/ui';
import type { BrowserClipItemDto } from './SettingsBrowserAutomationSection';

interface BrowserClipsPanelProps {
  clips: BrowserClipItemDto[];
  copiedClipId: string | null;
  onRefresh: () => void;
  onCopy: (clip: BrowserClipItemDto) => void;
  onDelete: (id: string) => void;
}

export function BrowserClipsPanel({
  clips,
  copiedClipId,
  onRefresh,
  onCopy,
  onDelete,
}: BrowserClipsPanelProps) {
  const { t } = useI18n();

  if (clips.length === 0) return null;

  return (
    <div
      className="space-y-2 rounded-xl border p-4"
      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
          {t('settings.browserAutomation.clipsTitle', { count: clips.length })}
        </div>
        <UiButton variant="secondary" size="sm" onClick={onRefresh}>
          <RefreshCw className="h-3 w-3" />
          <span>{t('settings.browserAutomation.refreshClipsBtn')}</span>
        </UiButton>
      </div>
      <div className="space-y-1.5">
        {clips.slice(0, 6).map((clip) => (
          <div
            key={clip.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
          >
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                {clip.title || clip.url}
              </div>
              <div className="truncate text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {clip.url}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <UiButton variant="secondary" size="sm" onClick={() => onCopy(clip)}>
                {copiedClipId === clip.id ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>
                  {copiedClipId === clip.id
                    ? t('settings.browserAutomation.copied')
                    : t('settings.browserAutomation.copyClipBtn')}
                </span>
              </UiButton>
              <UiButton variant="secondary" size="sm" onClick={() => onDelete(clip.id)}>
                <Trash2 className="h-3 w-3 text-red-500" />
              </UiButton>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

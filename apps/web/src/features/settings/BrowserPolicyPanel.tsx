import { ChevronDown, ChevronRight, Shield } from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiButton, UiInput } from '../../components/ui';

interface BrowserPolicyPanelProps {
  open: boolean;
  busy: boolean;
  interactBlockDraft: string;
  readBlockDraft: string;
  onToggle: () => void;
  onInteractBlockChange: (next: string) => void;
  onReadBlockChange: (next: string) => void;
  onSave: () => void;
}

export function BrowserPolicyPanel({
  open,
  busy,
  interactBlockDraft,
  readBlockDraft,
  onToggle,
  onInteractBlockChange,
  onReadBlockChange,
  onSave,
}: BrowserPolicyPanelProps) {
  const { t } = useI18n();

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={onToggle}
        className="flex cursor-pointer items-center gap-1.5 text-xs font-medium"
        style={{ color: 'var(--mo-fg-secondary)' }}
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        <Shield className="h-3.5 w-3.5" />
        <span>{t('settings.browserAutomation.policyTitle')}</span>
      </button>

      {open && (
        <div
          className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
        >
          <label className="space-y-1 text-xs">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              {t('settings.browserAutomation.interactBlockLabel')}
            </span>
            <UiInput
              value={interactBlockDraft}
              onChange={(e) => onInteractBlockChange(e.target.value)}
              placeholder="bank.example.com, =admin.internal"
              className="font-mono"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              {t('settings.browserAutomation.readBlockLabel')}
            </span>
            <UiInput
              value={readBlockDraft}
              onChange={(e) => onReadBlockChange(e.target.value)}
              placeholder="internal.corp.local"
              className="font-mono"
            />
          </label>
          <div className="sm:col-span-2 flex justify-end">
            <UiButton variant="primary" size="sm" disabled={busy} onClick={onSave}>
              <span>{t('settings.browserAutomation.savePolicyBtn')}</span>
            </UiButton>
          </div>
        </div>
      )}
    </div>
  );
}

import { Monitor, Server, Terminal, Zap } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { UiButton } from '../../../components/ui';
import type { RemoteAccessConfig, UnattendedStartupStatus } from '../remoteAccessApi';
import { MiniSwitch } from './StatusPrimitives';

export type RemoteToggleKey =
  | 'remoteControlEnabled'
  | 'remoteDesktopEnabled'
  | 'remoteTerminalEnabled'
  | 'remotePowerEnabled'
  | 'remoteSshEnabled';

interface SelfRemoteControlsCardProps {
  cfg: RemoteAccessConfig;
  unattended?: UnattendedStartupStatus;
  savingKey: string | null;
  onToggle: (key: RemoteToggleKey) => void;
  onOpenDesktop: () => void;
  onOpenTerminal: () => void;
  onOpenPower: () => void;
  onOpenUnattended: () => void;
}

export function SelfRemoteControlsCard({
  cfg,
  unattended,
  savingKey,
  onToggle,
  onOpenDesktop,
  onOpenTerminal,
  onOpenPower,
  onOpenUnattended,
}: SelfRemoteControlsCardProps) {
  const { t } = useI18n();

  return (
    <section
      className="space-y-2 rounded-2xl border p-4"
      style={{
        backgroundColor: 'var(--mo-bg-surface)',
        borderColor: 'var(--mo-border-default)',
      }}
    >
      <h4 className="mb-1 text-xs font-semibold">{t('statusDevices.remoteControlsTitle')}</h4>

      <div className="divide-y" style={{ borderColor: 'var(--mo-border-default)' }}>
        <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
          <span className="font-medium">{t('statusDevices.remoteControlMaster')}</span>
          <MiniSwitch
            checked={cfg.remoteControlEnabled}
            disabled={savingKey === 'remoteControlEnabled'}
            ariaLabel={t('statusDevices.remoteControlMaster')}
            onToggle={() => onToggle('remoteControlEnabled')}
          />
        </div>

        <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
          <span className="flex items-center gap-2">
            <Monitor className="h-3.5 w-3.5" style={{ color: 'var(--mo-fg-muted)' }} />
            <span>{t('statusDevices.remoteDesktop')}</span>
          </span>
          <div className="flex items-center gap-2">
            <UiButton size="sm" variant="secondary" onClick={onOpenDesktop}>
              {t('statusDevices.previewDesktop')}
            </UiButton>
            <MiniSwitch
              checked={cfg.remoteDesktopEnabled}
              disabled={savingKey === 'remoteDesktopEnabled'}
              ariaLabel={t('statusDevices.remoteDesktop')}
              onToggle={() => onToggle('remoteDesktopEnabled')}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
          <span className="flex items-center gap-2">
            <Terminal className="h-3.5 w-3.5" style={{ color: 'var(--mo-fg-muted)' }} />
            <span>{t('statusDevices.remoteTerminal')}</span>
          </span>
          <div className="flex items-center gap-2">
            <UiButton size="sm" variant="secondary" onClick={onOpenTerminal}>
              {t('statusDevices.launchTerminal')}
            </UiButton>
            <MiniSwitch
              checked={cfg.remoteTerminalEnabled}
              disabled={savingKey === 'remoteTerminalEnabled'}
              ariaLabel={t('statusDevices.remoteTerminal')}
              onToggle={() => onToggle('remoteTerminalEnabled')}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
          <span className="flex items-center gap-2">
            <Zap className="h-3.5 w-3.5" style={{ color: 'var(--mo-fg-muted)' }} />
            <span>{t('statusDevices.remotePower')}</span>
          </span>
          <div className="flex items-center gap-2">
            <UiButton size="sm" variant="secondary" onClick={onOpenPower}>
              {t('statusDevices.powerWol')}
            </UiButton>
            <MiniSwitch
              checked={cfg.remotePowerEnabled}
              disabled={savingKey === 'remotePowerEnabled'}
              ariaLabel={t('statusDevices.remotePower')}
              onToggle={() => onToggle('remotePowerEnabled')}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
          <span className="flex items-center gap-2">
            <Server className="h-3.5 w-3.5" style={{ color: 'var(--mo-fg-muted)' }} />
            <span>{t('statusDevices.remoteSsh')}</span>
          </span>
          <MiniSwitch
            checked={cfg.remoteSshEnabled}
            disabled={savingKey === 'remoteSshEnabled'}
            ariaLabel={t('statusDevices.remoteSsh')}
            onToggle={() => onToggle('remoteSshEnabled')}
          />
        </div>

        <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
          <div>
            <div className="font-medium">{t('statusDevices.unattendedLabel')}</div>
            <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {unattended?.installed
                ? t('statusDevices.unattendedEnabled')
                : t('statusDevices.unattendedDisabled')}
            </div>
          </div>
          <UiButton size="sm" variant="secondary" onClick={onOpenUnattended}>
            {t('statusDevices.unattendedConfigure')}
          </UiButton>
        </div>
      </div>
    </section>
  );
}

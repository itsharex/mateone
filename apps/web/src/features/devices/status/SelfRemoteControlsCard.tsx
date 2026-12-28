import { useState } from 'react';
import { Check, Copy, Monitor, Server, Terminal, Zap } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { UiButton } from '../../../components/ui';
import type {
  LocalHardwareInfo,
  RemoteAccessConfig,
  UnattendedStartupStatus,
} from '../remoteAccessApi';
import { MiniSwitch } from './StatusPrimitives';

export type RemoteToggleKey =
  | 'remoteControlEnabled'
  | 'remoteDesktopEnabled'
  | 'remoteTerminalEnabled'
  | 'remotePowerEnabled'
  | 'remoteSshEnabled';

interface SelfRemoteControlsCardProps {
  cfg: RemoteAccessConfig;
  hardware?: LocalHardwareInfo;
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
  hardware,
  unattended,
  savingKey,
  onToggle,
  onOpenDesktop,
  onOpenTerminal,
  onOpenPower,
  onOpenUnattended,
}: SelfRemoteControlsCardProps) {
  const { t } = useI18n();
  const [copiedCmd, setCopiedCmd] = useState(false);

  const platform = hardware?.platform ?? 'macos';
  const sshdCmd =
    platform === 'windows'
      ? 'Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0; Start-Service sshd'
      : platform === 'linux'
        ? 'sudo systemctl enable --now ssh'
        : null;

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

        <div className="space-y-2 py-2.5 text-xs">
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <Server className="h-3.5 w-3.5" style={{ color: 'var(--mo-fg-muted)' }} />
              <span>{t('statusDevices.remoteSsh')}</span>
              {hardware && (
                <span
                  data-testid="sshd-status-badge"
                  className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: hardware.sshdListening
                      ? 'rgba(16,185,129,0.14)'
                      : 'rgba(245,158,11,0.14)',
                    color: hardware.sshdListening ? '#10b981' : '#d97706',
                  }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: hardware.sshdListening ? '#10b981' : '#d97706' }}
                  />
                  {hardware.sshdListening
                    ? t('statusDevices.sshdListening')
                    : t('statusDevices.sshdStopped')}
                </span>
              )}
            </span>
            <MiniSwitch
              checked={cfg.remoteSshEnabled}
              disabled={savingKey === 'remoteSshEnabled'}
              ariaLabel={t('statusDevices.remoteSsh')}
              onToggle={() => onToggle('remoteSshEnabled')}
            />
          </div>

          {hardware && !hardware.sshdListening && cfg.remoteSshEnabled && (
            <div
              className="rounded-xl border px-3 py-2 text-[11px]"
              style={{
                backgroundColor: 'var(--mo-bg-canvas)',
                borderColor: 'var(--mo-border-default)',
                color: 'var(--mo-fg-secondary)',
              }}
            >
              <div>
                {platform === 'windows'
                  ? t('statusDevices.sshdGuideWin')
                  : platform === 'linux'
                    ? t('statusDevices.sshdGuideLinux')
                    : t('statusDevices.sshdGuideMac')}
              </div>
              {sshdCmd && (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border px-2 py-1 font-mono text-[10px]" style={{ borderColor: 'var(--mo-border-default)' }}>
                  <code className="truncate">{sshdCmd}</code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(sshdCmd);
                      setCopiedCmd(true);
                      window.setTimeout(() => setCopiedCmd(false), 1400);
                    }}
                    className="mo-hover inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px]"
                  >
                    {copiedCmd ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedCmd ? t('statusDevices.copySuccess') : t('statusDevices.copyCmd')}</span>
                  </button>
                </div>
              )}
            </div>
          )}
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

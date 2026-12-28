import { useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Cpu,
  Globe,
  Laptop,
  Monitor,
  Pencil,
  Server,
  ShieldAlert,
  Terminal,
  Waypoints,
  Zap,
} from 'lucide-react';
import { useI18n } from '../../../i18n';
import type { NavSection } from '../../../lib/router';
import { UiButton, UiInput } from '../../../components/ui';
import type { ComputerUseStatusDto } from '../../settings/SettingsComputerUseSection';
import { buildAutomationApiUrl } from '../../settings/SettingsComputerUseSection';
import { remoteAccessApi, type RemoteOverview } from '../remoteAccessApi';

export interface BrowserExtStatusSummary {
  backend?: string;
  connectedClients?: number;
  clients?: Array<{ clientId?: string }>;
}

interface SelfDeviceDetailPaneProps {
  overview: RemoteOverview | null;
  runtimeOnline: boolean;
  harnessesCount: number;
  activeSessions: number;
  computerUse: ComputerUseStatusDto | null;
  browserExt: BrowserExtStatusSummary | null;
  onOverviewUpdated: (next: RemoteOverview) => void;
  onRefreshAll: () => void;
  onSelectNetwork: () => void;
  onNavigateSection: (section: NavSection) => void;
  onOpenUnattended: () => void;
  onOpenTerminal: () => void;
  onOpenDesktop: () => void;
  onOpenPower: () => void;
  onNotice: (msg: string) => void;
}

function MiniSwitch({
  checked,
  disabled,
  ariaLabel,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  ariaLabel: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onToggle}
      className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-45"
      style={{
        backgroundColor: checked ? '#2563eb' : 'rgba(120, 120, 128, 0.36)',
      }}
    >
      <span
        className="inline-block h-4 w-4 rounded-full bg-white shadow transition-transform"
        style={{ transform: checked ? 'translateX(18px)' : 'translateX(2px)' }}
      />
    </button>
  );
}

export function SelfDeviceDetailPane({
  overview,
  runtimeOnline,
  harnessesCount,
  activeSessions,
  computerUse,
  browserExt,
  onOverviewUpdated,
  onRefreshAll,
  onSelectNetwork,
  onNavigateSection,
  onOpenUnattended,
  onOpenTerminal,
  onOpenDesktop,
  onOpenPower,
  onNotice,
}: SelfDeviceDetailPaneProps) {
  const { t } = useI18n();
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const cfg = overview?.config;
  const hw = overview?.hardware;
  const onlinePeers = (overview?.peers ?? []).filter((p) => p.online && !p.revoked);

  const startRename = () => {
    setNameDraft(cfg?.deviceName ?? '');
    setEditingName(true);
  };

  const saveRename = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed || !cfg) {
      setEditingName(false);
      return;
    }
    setSavingKey('deviceName');
    try {
      const next = await remoteAccessApi.updateConfig({ deviceName: trimmed });
      onOverviewUpdated(next);
      setEditingName(false);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingKey(null);
    }
  };

  const toggleConfig = async (
    key:
      | 'remoteControlEnabled'
      | 'remoteDesktopEnabled'
      | 'remoteTerminalEnabled'
      | 'remotePowerEnabled'
      | 'remoteSshEnabled',
  ) => {
    if (!cfg) return;
    setSavingKey(key);
    try {
      const next = await remoteAccessApi.updateConfig({ [key]: !cfg[key] });
      onOverviewUpdated(next);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingKey(null);
    }
  };

  const openPermissions = async (target: 'accessibility' | 'screenRecording') => {
    try {
      await fetch(buildAutomationApiUrl('/api/local/computer-use/permissions/open'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permission: target }),
      });
    } catch {
      onNavigateSection('settings');
    }
  };

  const handleDisconnectAll = async () => {
    try {
      await remoteAccessApi.disconnectAll();
      onOverviewUpdated(await remoteAccessApi.overview());
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRevoke = async (peerId: string) => {
    try {
      await remoteAccessApi.revokePeer(peerId);
      onOverviewUpdated(await remoteAccessApi.overview());
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const cuPerms = computerUse?.permissions;
  const cuMissingAccessibility =
    Boolean(computerUse?.enabled) && cuPerms && cuPerms.accessibility !== 'granted' && cuPerms.platform === 'macos';
  const cuMissingScreen =
    Boolean(computerUse?.enabled) && cuPerms && cuPerms.screenRecording !== 'granted' && cuPerms.platform === 'macos';
  const cuPermGap = Boolean(
    computerUse?.enabled &&
      (cuMissingAccessibility || cuMissingScreen || (cuPerms && !cuPerms.driverReady)),
  );

  const extCount =
    typeof browserExt?.connectedClients === 'number'
      ? browserExt.connectedClients
      : (browserExt?.clients?.length ?? 0);

  const subtitle = hw
    ? [hw.osLabel, `MateOne ${hw.appVersion}`, hw.hardwareModel, hw.memoryGb ? `${hw.memoryGb} GB` : null]
        .filter(Boolean)
        .join(' · ')
    : runtimeOnline
      ? t('statusDevices.harnessesReady', { count: harnessesCount })
      : t('statusDevices.selfSummaryOffline');

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3.5">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            <Laptop className="h-6 w-6" />
          </div>
          <div className="min-w-0 space-y-1">
            {editingName ? (
              <div className="flex items-center gap-1.5">
                <UiInput
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void saveRename();
                    if (e.key === 'Escape') setEditingName(false);
                  }}
                  className="h-7 w-48 text-xs"
                  autoFocus
                />
                <UiButton
                  size="sm"
                  variant="primary"
                  disabled={savingKey === 'deviceName'}
                  onClick={() => void saveRename()}
                >
                  <Check className="h-3 w-3" />
                  <span>{t('statusDevices.renameSave')}</span>
                </UiButton>
                <UiButton size="sm" variant="secondary" onClick={() => setEditingName(false)}>
                  {t('statusDevices.renameCancel')}
                </UiButton>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <h3 className="truncate text-base font-semibold">
                  {cfg?.deviceName || t('statusDevices.thisDevice')}
                </h3>
                {cfg && (
                  <button
                    type="button"
                    onClick={startRename}
                    className="mo-hover inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg"
                    style={{ color: 'var(--mo-fg-muted)' }}
                    aria-label={t('statusDevices.renameAria')}
                    title={t('statusDevices.renameAria')}
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}
            <p className="truncate text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {subtitle}
            </p>
          </div>
        </div>

        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium"
          style={{
            borderColor: runtimeOnline ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)',
            backgroundColor: runtimeOnline ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.1)',
            color: runtimeOnline ? '#10b981' : '#ef4444',
          }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: runtimeOnline ? '#10b981' : '#ef4444' }}
          />
          {runtimeOnline ? t('statusDevices.runtimeOnline') : t('statusDevices.runtimeOffline')}
        </span>
      </div>

      {/* Active Remote Visitors */}
      {onlinePeers.length > 0 && (
        <section
          className="space-y-2.5 rounded-2xl border p-4"
          style={{
            backgroundColor: 'rgba(16,185,129,0.06)',
            borderColor: 'rgba(16,185,129,0.28)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <Activity className="h-3.5 w-3.5" />
              <span>{t('statusDevices.activeVisitorsTitle')}</span>
              <span className="tabular-nums">({onlinePeers.length})</span>
            </h4>
            <UiButton size="sm" variant="secondary" onClick={() => void handleDisconnectAll()}>
              {t('statusDevices.disconnectAll')}
            </UiButton>
          </div>
          <div className="space-y-1.5">
            {onlinePeers.map((peer) => (
              <div
                key={peer.peerId}
                className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--mo-bg-surface)',
                  borderColor: 'var(--mo-border-default)',
                }}
              >
                <div className="min-w-0">
                  <span className="font-medium">{peer.deviceName}</span>
                  <span className="ml-2 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {peer.remoteIp} · {peer.transport.toUpperCase()}
                  </span>
                </div>
                <UiButton size="sm" variant="secondary" onClick={() => void handleRevoke(peer.peerId)}>
                  {t('statusDevices.revoke')}
                </UiButton>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Local Runtime & Automation Health */}
      <section
        className="space-y-3 rounded-2xl border p-4"
        style={{
          backgroundColor: 'var(--mo-bg-surface)',
          borderColor: 'var(--mo-border-default)',
        }}
      >
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold">{t('statusDevices.localEngineTitle')}</h4>
          <button
            type="button"
            onClick={() => onNavigateSection('settings')}
            className="cursor-pointer text-[11px] font-medium hover:underline"
            style={{ color: 'var(--mo-accent-primary)' }}
          >
            {t('statusDevices.openSettings')}
          </button>
        </div>

        <div className="divide-y" style={{ borderColor: 'var(--mo-border-default)' }}>
          {/* Rust Runtime */}
          <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
            <div className="flex items-center gap-2.5">
              <Cpu className="h-4 w-4 shrink-0" style={{ color: 'var(--mo-fg-secondary)' }} />
              <div>
                <div className="font-medium">{t('statusDevices.runtimeLabel')}</div>
                <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {runtimeOnline
                    ? `${t('statusDevices.harnessesReady', { count: harnessesCount })} · ${t('statusDevices.activeSessions', { count: activeSessions })}`
                    : t('statusDevices.selfSummaryOffline')}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onRefreshAll}
              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{
                backgroundColor: runtimeOnline ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.12)',
                color: runtimeOnline ? '#10b981' : '#ef4444',
              }}
            >
              {runtimeOnline ? t('statusDevices.runtimeOnline') : t('statusDevices.runtimeOffline')}
            </button>
          </div>

          {/* Computer Use */}
          <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
            <div className="flex items-center gap-2.5">
              <Monitor className="h-4 w-4 shrink-0" style={{ color: 'var(--mo-fg-secondary)' }} />
              <div>
                <div className="font-medium">{t('statusDevices.computerUseLabel')}</div>
                <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {!computerUse
                    ? t('statusDevices.runtimeOffline')
                    : !computerUse.enabled
                      ? t('statusDevices.computerUseDisabled')
                      : computerUse.paused
                        ? t('statusDevices.computerUsePaused')
                        : cuPermGap
                          ? t('statusDevices.permissionsMissing')
                          : t('statusDevices.permissionsOk')}
                </div>
              </div>
            </div>
            {cuPermGap ? (
              <div className="flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
                <UiButton
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void openPermissions(cuMissingAccessibility ? 'accessibility' : 'screenRecording')
                  }
                >
                  {t('statusDevices.openPermissions')}
                </UiButton>
              </div>
            ) : (
              <span
                className="inline-flex items-center gap-1 text-[11px]"
                style={{ color: computerUse?.enabled ? '#10b981' : 'var(--mo-fg-muted)' }}
              >
                {computerUse?.enabled && <CheckCircle2 className="h-3.5 w-3.5" />}
                {computerUse?.enabled
                  ? t('statusDevices.computerUseEnabled')
                  : t('statusDevices.computerUseDisabled')}
              </span>
            )}
          </div>

          {/* Browser Use */}
          <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
            <div className="flex items-center gap-2.5">
              <Globe className="h-4 w-4 shrink-0" style={{ color: 'var(--mo-fg-secondary)' }} />
              <div>
                <div className="font-medium">{t('statusDevices.browserUseLabel')}</div>
                <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {extCount > 0
                    ? t('statusDevices.browserExtConnected', { count: extCount })
                    : t('statusDevices.browserExtNone')}
                  {browserExt?.backend ? ` · ${browserExt.backend}` : ''}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('settings')}
              className="cursor-pointer text-[11px] hover:underline"
              style={{ color: 'var(--mo-fg-secondary)' }}
            >
              {t('statusDevices.openSettings')}
            </button>
          </div>
        </div>
      </section>

      {/* Remote Control Switches */}
      {cfg && (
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
                onToggle={() => void toggleConfig('remoteControlEnabled')}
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
                  onToggle={() => void toggleConfig('remoteDesktopEnabled')}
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
                  onToggle={() => void toggleConfig('remoteTerminalEnabled')}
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
                  onToggle={() => void toggleConfig('remotePowerEnabled')}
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
                onToggle={() => void toggleConfig('remoteSshEnabled')}
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
              <div>
                <div className="font-medium">{t('statusDevices.unattendedLabel')}</div>
                <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {overview?.unattended.installed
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
      )}

      {/* Quick Start Cards when no peers paired */}
      {(overview?.peers.length ?? 0) === 0 && (
        <section className="space-y-2">
          <h4 className="text-xs font-semibold" style={{ color: 'var(--mo-fg-secondary)' }}>
            {t('statusDevices.quickStartTitle')}
          </h4>
          <div className="grid gap-2 sm:grid-cols-1">
            <div
              className="flex items-center justify-between gap-3 rounded-2xl border p-3.5"
              style={{
                backgroundColor: 'var(--mo-bg-surface)',
                borderColor: 'var(--mo-border-default)',
              }}
            >
              <div className="flex min-w-0 items-center gap-3">
                <Waypoints className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-medium">{t('statusDevices.quickPairTitle')}</div>
                  <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('statusDevices.quickPairDesc')}
                  </div>
                </div>
              </div>
              <UiButton size="sm" variant="primary" onClick={onSelectNetwork}>
                {t('statusDevices.quickPairAction')}
              </UiButton>
            </div>

            <div
              className="flex items-center justify-between gap-3 rounded-2xl border p-3.5"
              style={{
                backgroundColor: 'var(--mo-bg-surface)',
                borderColor: 'var(--mo-border-default)',
              }}
            >
              <div className="flex min-w-0 items-center gap-3">
                <Server className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-medium">{t('statusDevices.quickSshTitle')}</div>
                  <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('statusDevices.quickSshDesc')}
                  </div>
                </div>
              </div>
              <UiButton size="sm" variant="secondary" onClick={() => onNavigateSection('ssh')}>
                {t('statusDevices.quickSshAction')}
              </UiButton>
            </div>

            <div
              className="flex items-center justify-between gap-3 rounded-2xl border p-3.5"
              style={{
                backgroundColor: 'var(--mo-bg-surface)',
                borderColor: 'var(--mo-border-default)',
              }}
            >
              <div className="flex min-w-0 items-center gap-3">
                <Laptop className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-medium">{t('statusDevices.quickDevicesTitle')}</div>
                  <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('statusDevices.quickDevicesDesc')}
                  </div>
                </div>
              </div>
              <UiButton size="sm" variant="secondary" onClick={() => onNavigateSection('devices')}>
                {t('statusDevices.quickDevicesAction')}
              </UiButton>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import {
  Check,
  Cloud,
  Laptop,
  Monitor,
  Pencil,
  Play,
  Power,
  Server,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  Unplug,
} from 'lucide-react';
import { useI18n } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import type { NavSection } from '../../../lib/router';
import { UiButton, UiInput } from '../../../components/ui';
import { remoteAccessApi, type RemoteOverview } from '../remoteAccessApi';
import type { UnifiedDeviceItem } from './deviceStatusStore';

interface PeerDeviceDetailPaneProps {
  item: UnifiedDeviceItem;
  onOverviewUpdated: (next: RemoteOverview) => void;
  onRefreshAll: () => void;
  onOpenDesktop: () => void;
  onOpenTerminal: () => void;
  onNavigateSection: (section: NavSection) => void;
  onNotice: (msg: string) => void;
}

function formatTs(ms?: number | null): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return '—';
  }
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 text-xs">
      <span style={{ color: 'var(--mo-fg-muted)' }}>{label}</span>
      <span className="truncate font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
        {value}
      </span>
    </div>
  );
}

function PermissionSwitch({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={onToggle}
        className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-45"
        style={{
          backgroundColor: checked ? '#2563eb' : 'rgba(120, 120, 128, 0.36)',
        }}
      >
        <span
          className="inline-block h-4 w-4 rounded-full bg-white shadow transition-transform"
          style={{ transform: checked ? 'translateX(18px)' : 'translateX(2px)' }}
        />
      </button>
    </div>
  );
}

export function PeerDeviceDetailPane({
  item,
  onOverviewUpdated,
  onRefreshAll,
  onOpenDesktop,
  onOpenTerminal,
  onNavigateSection,
  onNotice,
}: PeerDeviceDetailPaneProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [macDraft, setMacDraft] = useState('');

  useEffect(() => {
    setMacDraft(item.rawPeer?.macAddress ?? '');
  }, [item.key, item.rawPeer?.macAddress]);

  const icon =
    item.kind === 'ssh' ? (
      <Server className="h-6 w-6" />
    ) : item.kind === 'android' ? (
      <Smartphone className="h-6 w-6" />
    ) : item.kind === 'cloud' ? (
      <Cloud className="h-6 w-6" />
    ) : item.kind === 'account' ? (
      <Laptop className="h-6 w-6" />
    ) : (
      <Monitor className="h-6 w-6" />
    );

  const statusLabel = item.revoked
    ? t('statusDevices.deviceRevoked')
    : item.active
      ? t('statusDevices.busyStatus')
      : item.online
        ? t('statusDevices.deviceOnline')
        : t('statusDevices.deviceOffline');

  const statusColor = item.revoked
    ? '#ef4444'
    : item.active
      ? '#f59e0b'
      : item.online
        ? '#10b981'
        : 'var(--mo-fg-muted)';

  const canRename = item.kind === 'peer' || item.kind === 'account';

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRename = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setEditingName(false);
      return;
    }
    await runAction(async () => {
      if (item.kind === 'peer' && item.rawPeer) {
        await remoteAccessApi.renamePeer(item.rawPeer.peerId, trimmed);
        onOverviewUpdated(await remoteAccessApi.overview());
      } else if (item.kind === 'account' && item.rawAccount) {
        await apiRequest(`/api/v1/devices/${encodeURIComponent(item.rawAccount.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ deviceName: trimmed }),
        });
        onRefreshAll();
      }
      setEditingName(false);
    });
  };

  const handleToggleAccountPerm = async (
    key: 'remoteControlEnabled' | 'remoteDesktopEnabled',
  ) => {
    if (!item.rawAccount) return;
    await runAction(async () => {
      await apiRequest(
        `/api/v1/devices/${encodeURIComponent(item.rawAccount!.id)}/permissions`,
        {
          method: 'PUT',
          body: JSON.stringify({ [key]: !item.rawAccount![key] }),
        },
      );
      onRefreshAll();
    });
  };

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
            {icon}
          </div>
          <div className="min-w-0 space-y-1">
            {editingName ? (
              <div className="flex items-center gap-1.5">
                <UiInput
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveRename();
                    if (e.key === 'Escape') setEditingName(false);
                  }}
                  className="h-7 w-44 text-xs"
                  autoFocus
                />
                <UiButton
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void handleSaveRename()}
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
                <h3 className="truncate text-base font-semibold">{item.name}</h3>
                {canRename && (
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(item.name);
                      setEditingName(true);
                    }}
                    className="mo-hover inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg"
                    style={{ color: 'var(--mo-fg-muted)' }}
                    aria-label={t('statusDevices.rename')}
                    title={t('statusDevices.rename')}
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}
            <p className="truncate text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {item.subtitle}
            </p>
          </div>
        </div>

        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium"
          style={{
            borderColor: item.online ? `${statusColor}55` : 'var(--mo-border-default)',
            backgroundColor: item.online ? `${statusColor}1A` : 'var(--mo-bg-surface)',
            color: statusColor,
          }}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${item.active ? 'animate-pulse' : ''}`}
            style={{ backgroundColor: statusColor }}
          />
          {statusLabel}
        </span>
      </div>

      {/* Details Card */}
      <section
        className="divide-y rounded-2xl border px-4 py-1"
        style={{
          backgroundColor: 'var(--mo-bg-surface)',
          borderColor: 'var(--mo-border-default)',
        }}
      >
        {item.kind === 'peer' && item.rawPeer && (
          <>
            <InfoRow label={t('statusDevices.transport')} value={item.rawPeer.transport.toUpperCase()} />
            <InfoRow label={t('statusDevices.remoteIp')} value={item.rawPeer.remoteIp || '—'} />
            <InfoRow label={t('statusDevices.pairedAt')} value={formatTs(item.rawPeer.createdAtMs)} />
            <InfoRow label={t('statusDevices.lastSeen')} value={formatTs(item.rawPeer.lastSeenAtMs)} />
            <InfoRow
              label={t('statusDevices.sshKeyAuthorized')}
              value={
                item.rawPeer.sshKeyInstalled
                  ? t('statusDevices.sshKeyYes')
                  : t('statusDevices.sshKeyNo')
              }
            />
            <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
              <span style={{ color: 'var(--mo-fg-muted)' }}>{t('statusDevices.macAddress')}</span>
              <div className="flex items-center gap-1.5">
                <UiInput
                  value={macDraft}
                  onChange={(e) => setMacDraft(e.target.value)}
                  placeholder={t('statusDevices.macPlaceholder')}
                  className="h-7 w-44 font-mono text-[11px]"
                />
                <UiButton
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      await remoteAccessApi.updatePeer(item.rawPeer!.peerId, {
                        macAddress: macDraft.trim(),
                      });
                      onOverviewUpdated(await remoteAccessApi.overview());
                      onNotice(t('statusDevices.saved'));
                    })
                  }
                >
                  {t('statusDevices.renameSave')}
                </UiButton>
              </div>
            </div>
          </>
        )}

        {item.kind === 'account' && item.rawAccount && (
          <>
            <InfoRow label={t('statusDevices.appVersion')} value={item.rawAccount.appVersion || '—'} />
            <InfoRow label={t('statusDevices.lastSeen')} value={formatTs(item.rawAccount.lastSeenAt)} />
            <PermissionSwitch
              checked={item.rawAccount.remoteControlEnabled}
              disabled={busy}
              label={t('statusDevices.allowControl')}
              onToggle={() => void handleToggleAccountPerm('remoteControlEnabled')}
            />
            <PermissionSwitch
              checked={item.rawAccount.remoteDesktopEnabled}
              disabled={busy}
              label={t('statusDevices.allowDesktop')}
              onToggle={() => void handleToggleAccountPerm('remoteDesktopEnabled')}
            />
          </>
        )}

        {item.kind === 'ssh' && item.rawSsh && (
          <>
            <InfoRow
              label={t('statusDevices.hostAddress')}
              value={`${item.rawSsh.username}@${item.rawSsh.hostname}:${item.rawSsh.port}`}
            />
            <InfoRow label={t('statusDevices.hostGroup')} value={item.rawSsh.group || 'default'} />
            <InfoRow label={t('statusDevices.hostAuth')} value={item.rawSsh.authMethod} />
            {item.rawSsh.jumpHostId && (
              <InfoRow label={t('statusDevices.hostJump')} value={item.rawSsh.jumpHostId} />
            )}
          </>
        )}

        {item.kind === 'android' && item.rawAndroid && (
          <>
            <InfoRow label={t('statusDevices.adbSerial')} value={item.rawAndroid.serial} />
            <InfoRow
              label={t('statusDevices.adbModel')}
              value={item.rawAndroid.model || item.rawAndroid.product || '—'}
            />
            <InfoRow label={t('statusDevices.adbState')} value={item.rawAndroid.state} />
          </>
        )}

        {item.kind === 'cloud' && item.rawCloud && (
          <>
            <InfoRow label={t('statusDevices.cloudRegion')} value={item.rawCloud.region || '—'} />
            <InfoRow label={t('statusDevices.cloudSpec')} value={item.rawCloud.spec || '—'} />
            <InfoRow
              label={t('statusDevices.cloudEndpoint')}
              value={item.rawCloud.endpointUrl || '—'}
            />
          </>
        )}
      </section>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2">
        {item.kind === 'peer' && item.rawPeer && (
          <>
            <UiButton variant="secondary" size="sm" onClick={onOpenDesktop}>
              <Monitor className="h-3.5 w-3.5" />
              <span>{t('statusDevices.openDesktop')}</span>
            </UiButton>
            <UiButton variant="secondary" size="sm" onClick={onOpenTerminal}>
              <Terminal className="h-3.5 w-3.5" />
              <span>{t('statusDevices.openTerminal')}</span>
            </UiButton>
            {item.rawPeer.macAddress && (
              <UiButton
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    await remoteAccessApi.sendWol(item.rawPeer!.macAddress!);
                    onNotice(t('statusDevices.wolSent'));
                  })
                }
              >
                <Power className="h-3.5 w-3.5" />
                <span>{t('statusDevices.wakeWol')}</span>
              </UiButton>
            )}
            {item.online && !item.rawPeer.revoked && (
              <UiButton
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    await remoteAccessApi.disconnectPeer(item.rawPeer!.peerId);
                    onOverviewUpdated(await remoteAccessApi.overview());
                  })
                }
              >
                <Unplug className="h-3.5 w-3.5" />
                <span>{t('statusDevices.disconnect')}</span>
              </UiButton>
            )}
            {!item.rawPeer.revoked && (
              <UiButton
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    await remoteAccessApi.revokePeer(item.rawPeer!.peerId);
                    onOverviewUpdated(await remoteAccessApi.overview());
                  })
                }
              >
                {t('statusDevices.revoke')}
              </UiButton>
            )}
            <UiButton
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  await remoteAccessApi.deletePeer(item.rawPeer!.peerId);
                  onOverviewUpdated(await remoteAccessApi.overview());
                })
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t('statusDevices.delete')}</span>
            </UiButton>
          </>
        )}

        {item.kind === 'account' && item.rawAccount && (
          <>
            {item.online && (
              <UiButton
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    await apiRequest(
                      `/api/v1/devices/${encodeURIComponent(item.rawAccount!.id)}/disconnect`,
                      { method: 'POST' },
                    );
                    onRefreshAll();
                  })
                }
              >
                <Unplug className="h-3.5 w-3.5" />
                <span>{t('statusDevices.disconnect')}</span>
              </UiButton>
            )}
            <UiButton
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  await apiRequest(`/api/v1/devices/${encodeURIComponent(item.rawAccount!.id)}`, {
                    method: 'DELETE',
                  });
                  onRefreshAll();
                })
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t('statusDevices.delete')}</span>
            </UiButton>
          </>
        )}

        {item.kind === 'ssh' && (
          <UiButton variant="primary" size="sm" onClick={() => onNavigateSection('ssh')}>
            <Terminal className="h-3.5 w-3.5" />
            <span>{t('statusDevices.openSshWorkbench')}</span>
          </UiButton>
        )}

        {item.kind === 'android' && (
          <UiButton variant="primary" size="sm" onClick={() => onNavigateSection('settings')}>
            <span>{t('statusDevices.openAndroidSettings')}</span>
          </UiButton>
        )}

        {item.kind === 'cloud' && item.rawCloud && (
          <>
            <UiButton
              variant={item.online ? 'secondary' : 'primary'}
              size="sm"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  const action = item.online ? 'stop' : 'start';
                  await apiRequest(
                    `/api/v1/cloud-computers/${encodeURIComponent(item.rawCloud!.id)}/${action}`,
                    { method: 'POST' },
                  );
                  onRefreshAll();
                })
              }
            >
              {item.online ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              <span>
                {item.online ? t('statusDevices.cloudStop') : t('statusDevices.cloudStart')}
              </span>
            </UiButton>
            <UiButton
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  await apiRequest(
                    `/api/v1/cloud-computers/${encodeURIComponent(item.rawCloud!.id)}`,
                    { method: 'DELETE' },
                  );
                  onRefreshAll();
                })
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t('statusDevices.delete')}</span>
            </UiButton>
            <UiButton variant="secondary" size="sm" onClick={() => onNavigateSection('devices')}>
              <span>{t('statusDevices.openFullPage')}</span>
            </UiButton>
          </>
        )}
      </div>
    </div>
  );
}

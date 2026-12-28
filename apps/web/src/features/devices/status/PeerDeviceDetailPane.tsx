import { Cloud, Monitor, Server, Smartphone, Terminal } from 'lucide-react';
import { useI18n } from '../../../i18n';
import type { NavSection } from '../../../lib/router';
import { UiButton } from '../../../components/ui';
import { remoteAccessApi, type RemoteOverview } from '../remoteAccessApi';
import type { UnifiedDeviceItem } from './deviceStatusStore';

interface PeerDeviceDetailPaneProps {
  item: UnifiedDeviceItem;
  onOverviewUpdated: (next: RemoteOverview) => void;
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

export function PeerDeviceDetailPane({
  item,
  onOverviewUpdated,
  onOpenDesktop,
  onOpenTerminal,
  onNavigateSection,
  onNotice,
}: PeerDeviceDetailPaneProps) {
  const { t } = useI18n();

  const icon =
    item.kind === 'ssh' ? (
      <Server className="h-6 w-6" />
    ) : item.kind === 'android' ? (
      <Smartphone className="h-6 w-6" />
    ) : item.kind === 'cloud' ? (
      <Cloud className="h-6 w-6" />
    ) : (
      <Monitor className="h-6 w-6" />
    );

  const statusLabel = item.revoked
    ? t('statusDevices.deviceRevoked')
    : item.online
      ? t('statusDevices.deviceOnline')
      : t('statusDevices.deviceOffline');

  const statusColor = item.revoked
    ? '#ef4444'
    : item.online
      ? '#10b981'
      : 'var(--mo-fg-muted)';

  const handleRevoke = async () => {
    if (!item.rawPeer) return;
    try {
      await remoteAccessApi.revokePeer(item.rawPeer.peerId);
      onOverviewUpdated(await remoteAccessApi.overview());
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    }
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
            <h3 className="truncate text-base font-semibold">{item.name}</h3>
            <p className="truncate text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {item.subtitle}
            </p>
          </div>
        </div>

        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium"
          style={{
            borderColor: item.online ? 'rgba(16,185,129,0.35)' : 'var(--mo-border-default)',
            backgroundColor: item.online ? 'rgba(16,185,129,0.1)' : 'var(--mo-bg-surface)',
            color: statusColor,
          }}
        >
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: statusColor }} />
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
            {!item.rawPeer.revoked && (
              <UiButton variant="danger" size="sm" onClick={() => void handleRevoke()}>
                {t('statusDevices.revoke')}
              </UiButton>
            )}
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

        {item.kind === 'cloud' && (
          <UiButton variant="primary" size="sm" onClick={() => onNavigateSection('devices')}>
            <span>{t('statusDevices.openFullPage')}</span>
          </UiButton>
        )}
      </div>
    </div>
  );
}

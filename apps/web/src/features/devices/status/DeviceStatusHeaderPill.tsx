import { useI18n } from '../../../i18n';
import { openDeviceStatusModal, useDeviceStatusSummary } from './deviceStatusStore';

export function DeviceStatusHeaderPill() {
  const { t } = useI18n();
  const summary = useDeviceStatusSummary();

  const hasActive = summary.activeTerminalCount > 0 || summary.activeControllers.length > 0;
  const dotColor = !summary.loading && !summary.runtimeOnline
    ? '#ef4444'
    : hasActive
      ? '#f59e0b'
      : summary.onlinePeersCount > 0 || summary.gatewayRunning
        ? '#10b981'
        : 'var(--mo-fg-muted)';

  const tooltip = hasActive
    ? summary.activeControllers.length > 0
      ? t('statusDevices.activeControlTooltip', { names: summary.activeControllers.join(', ') })
      : t('statusDevices.activeTerminalTooltip', { count: summary.activeTerminalCount })
    : !summary.loading && !summary.runtimeOnline
      ? t('statusDevices.pillTooltipOffline')
      : summary.onlinePeersCount > 0
        ? t('statusDevices.pillTooltipOnline', { count: summary.onlinePeersCount })
        : t('statusDevices.pillTooltipNone');

  return (
    <button
      type="button"
      data-testid="header-device-status-pill"
      onClick={() => openDeviceStatusModal({ tab: 'this-device' })}
      className="mo-hover inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium tabular-nums"
      style={{
        borderColor: 'var(--mo-border-default)',
        backgroundColor: 'var(--mo-bg-surface)',
        color: 'var(--mo-fg-secondary)',
      }}
      title={tooltip}
      aria-label={tooltip}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${hasActive ? 'animate-pulse' : ''}`}
        style={{ backgroundColor: dotColor }}
        aria-hidden="true"
      />
      <span>{summary.onlinePeersCount}</span>
    </button>
  );
}

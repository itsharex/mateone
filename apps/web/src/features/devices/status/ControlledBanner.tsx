import { useState } from 'react';
import { Eye, ShieldAlert } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { remoteAccessApi } from '../remoteAccessApi';
import {
  openDeviceStatusModal,
  refreshDeviceStatusSummary,
  useDeviceStatusSummary,
} from './deviceStatusStore';

export function ControlledBanner() {
  const { t } = useI18n();
  const summary = useDeviceStatusSummary();
  const [disconnecting, setDisconnecting] = useState(false);

  const hasControllers = summary.activeControllers.length > 0;
  const hasTerminals = summary.activeTerminalCount > 0;
  if (!hasControllers && !hasTerminals) return null;

  const text = hasControllers
    ? t('statusDevices.controlledBanner.viewing', {
        names: summary.activeControllers.join(', '),
      })
    : t('statusDevices.controlledBanner.terminal', {
        count: summary.activeTerminalCount,
      });

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      await remoteAccessApi.disconnectAll();
      await refreshDeviceStatusSummary();
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div
      role="status"
      data-testid="remote-controlled-banner"
      className="fixed left-1/2 top-3 z-40 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2.5 rounded-full border px-3.5 py-1.5 text-xs shadow-lg backdrop-blur-md"
      style={{
        backgroundColor: 'rgba(245, 158, 11, 0.16)',
        borderColor: 'rgba(245, 158, 11, 0.42)',
        color: 'var(--mo-fg-primary)',
      }}
    >
      <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-500" aria-hidden="true" />
      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
      <span className="truncate font-medium">{text}</span>
      <button
        type="button"
        onClick={() => openDeviceStatusModal({ tab: 'this-device' })}
        className="mo-hover inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 text-[11px] font-medium"
        style={{
          borderColor: 'rgba(245, 158, 11, 0.4)',
          backgroundColor: 'var(--mo-bg-surface)',
        }}
      >
        <Eye className="h-3 w-3" />
        <span>{t('statusDevices.controlledBanner.view')}</span>
      </button>
      <button
        type="button"
        disabled={disconnecting}
        onClick={() => void handleDisconnect()}
        className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-full bg-amber-500 px-2.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {t('statusDevices.controlledBanner.disconnect')}
      </button>
    </div>
  );
}

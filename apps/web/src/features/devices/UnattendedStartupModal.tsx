import { useEffect, useState } from 'react';
import { CheckCircle2, Power, Save } from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiInput, UiModal } from '../../components/ui';
import {
  remoteAccessApi,
  type RemoteOverview,
  type UnattendedStartupStatus,
} from './remoteAccessApi';

export function UnattendedStartupModal({
  open,
  overview,
  onClose,
  onUpdated,
}: {
  open: boolean;
  overview: RemoteOverview;
  onClose: () => void;
  onUpdated: (next: RemoteOverview) => void;
}) {
  const { t } = useI18n();
  const [status, setStatus] = useState<UnattendedStartupStatus>(overview.unattended);
  const [port, setPort] = useState(String(overview.config.gatewayPort || 19080));
  const [publicUrl, setPublicUrl] = useState(overview.config.customPublicUrl ?? '');
  const [relayUrl, setRelayUrl] = useState(overview.config.relayUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setStatus(overview.unattended);
    setPort(String(overview.config.gatewayPort || 19080));
    setPublicUrl(overview.config.customPublicUrl ?? '');
    setRelayUrl(overview.config.relayUrl ?? '');
  }, [overview, open]);

  const handleToggleAutostart = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const nextStatus = await remoteAccessApi.setUnattended(!status.installed, Number(port) || 19080);
      setStatus(nextStatus);
      const nextOverview = await remoteAccessApi.overview();
      onUpdated(nextOverview);
      setNotice(
        nextStatus.installed ? t('remote.unattended.enabledOk') : t('remote.unattended.disabledOk'),
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAdvanced = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const numPort = Math.max(1024, Math.min(65535, Number(port) || 19080));
      const nextOverview = await remoteAccessApi.updateConfig({
        gatewayPort: numPort,
        customPublicUrl: publicUrl.trim(),
        relayUrl: relayUrl.trim(),
      });
      onUpdated(nextOverview);
      setNotice(t('remote.unattended.savedOk'));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <UiModal
      open={open}
      onClose={onClose}
      title={t('remote.unattended.modalTitle')}
      size="md"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="mo-hover h-8 cursor-pointer rounded-full border px-3.5 text-xs font-medium"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            {t('common.close')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSaveAdvanced()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-medium disabled:opacity-50"
            style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
          >
            <Save className="h-3.5 w-3.5" />
            {t('common.save')}
          </button>
        </>
      }
    >
      <div data-testid="remote-unattended-modal" className="space-y-4 text-xs">
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4"
          style={{
            backgroundColor: 'var(--mo-bg-surface)',
            borderColor: 'var(--mo-border-default)',
          }}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-semibold">
              <Power className="h-4 w-4 text-emerald-500" />
              <span>{status.mechanism}</span>
              {status.installed && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  {t('remote.unattended.installed')}
                </span>
              )}
            </div>
            <div className="break-all text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {status.configPath}
            </div>
          </div>
          <button
            data-testid="remote-unattended-toggle"
            type="button"
            disabled={busy}
            onClick={() => void handleToggleAutostart()}
            className="mo-hover h-8 shrink-0 cursor-pointer rounded-full border px-3.5 text-xs font-medium disabled:opacity-50"
            style={{ borderColor: 'var(--mo-border-default)' }}
          >
            {status.installed ? t('remote.unattended.disableBtn') : t('remote.unattended.enableBtn')}
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              {t('remote.unattended.portLabel')}
            </span>
            <UiInput
              type="number"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="19080"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              {t('remote.unattended.publicUrlLabel')}
            </span>
            <UiInput
              value={publicUrl}
              onChange={(e) => setPublicUrl(e.target.value)}
              placeholder="https://home.example.com"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
            {t('remote.unattended.relayUrlLabel')}
          </span>
          <UiInput
            value={relayUrl}
            onChange={(e) => setRelayUrl(e.target.value)}
            placeholder="https://relay.example.com"
          />
          <span className="block text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('remote.unattended.relayUrlHint')}
          </span>
        </label>

        {notice && (
          <div
            className="rounded-xl border px-3 py-2 text-[11px]"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            {notice}
          </div>
        )}
      </div>
    </UiModal>
  );
}

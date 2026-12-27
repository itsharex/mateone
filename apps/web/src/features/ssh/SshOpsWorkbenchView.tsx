import { useCallback, useEffect, useMemo, useState } from 'react';
import { History, Layers, ShieldAlert, Terminal } from 'lucide-react';
import { UiPageHeader, UiSegmentedControl } from '../../components/ui';
import { useI18n } from '../../i18n';
import { sshTransport } from './sshTransport';
import {
  detectClientShortcuts,
  type ReviewProposal,
  type SshHostAsset,
} from './sshTypes';

type SshTab = 'terminal' | 'review' | 'audit' | 'batch';

export function SshOpsWorkbenchView() {
  const { t } = useI18n();
  const [tab, setTab] = useState<SshTab>('terminal');
  const [hosts, setHosts] = useState<SshHostAsset[]>([]);
  const [reviews, setReviews] = useState<ReviewProposal[]>([]);
  const shortcuts = useMemo(() => detectClientShortcuts(), []);

  const refreshAll = useCallback(async () => {
    try {
      const [h, r] = await Promise.all([
        sshTransport.listHosts(),
        sshTransport.listReviews(),
      ]);
      setHosts(Array.isArray(h) ? h : []);
      setReviews(Array.isArray(r) ? r : []);
    } catch {
      // keep existing state cleanly when runtime is starting
    }
  }, []);

  useEffect(() => {
    void refreshAll();
    const unsub = sshTransport.subscribeEvents(() => {
      void refreshAll();
    });
    return unsub;
  }, [refreshAll]);

  const pendingReviewCount = useMemo(
    () => reviews.filter((r) => r.status === 'pending_review').length,
    [reviews],
  );

  return (
    <div className="mx-auto flex h-full max-w-[1600px] flex-col gap-4 overflow-hidden p-4 sm:p-6">
      <UiPageHeader
        icon={<Terminal className="h-5 w-5 shrink-0" style={{ color: 'var(--mo-fg-primary)' }} />}
        title={t('ssh.pageTitle')}
        subtitle={t('ssh.pageSubtitle', {
          copy: shortcuts.copy,
          paste: shortcuts.paste,
          search: shortcuts.search,
        })}
        actions={
          <span
            className="rounded-full border px-2.5 py-1 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--mo-composer-bg)',
              borderColor: 'var(--mo-border-default)',
              color: 'var(--mo-fg-secondary)',
            }}
          >
            {sshTransport.isDesktopTauri() ? t('ssh.transportTauri') : t('ssh.transportRuntime')}
          </span>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <UiSegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { id: 'terminal', label: t('ssh.tabTerminal'), count: hosts.length, testId: 'ssh-tab-terminal' },
            { id: 'review', label: t('ssh.tabReview'), count: pendingReviewCount, testId: 'ssh-tab-review' },
            { id: 'audit', label: t('ssh.tabAudit'), testId: 'ssh-tab-audit' },
            { id: 'batch', label: t('ssh.tabBatch'), testId: 'ssh-tab-batch' },
          ]}
        />
      </div>

      <div
        className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border p-6 text-xs"
        style={{
          backgroundColor: 'var(--mo-composer-bg)',
          borderColor: 'var(--mo-border-default)',
          color: 'var(--mo-fg-muted)',
        }}
      >
        {tab === 'terminal' && (
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4" />
            <span>{t('ssh.loadingWorkbench')}</span>
          </div>
        )}
        {tab === 'review' && (
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4" />
            <span>{t('ssh.tabReview')} ({pendingReviewCount})</span>
          </div>
        )}
        {tab === 'audit' && (
          <div className="flex items-center gap-2">
            <History className="h-4 w-4" />
            <span>{t('ssh.tabAudit')}</span>
          </div>
        )}
        {tab === 'batch' && (
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4" />
            <span>{t('ssh.tabBatch')}</span>
          </div>
        )}
      </div>
    </div>
  );
}

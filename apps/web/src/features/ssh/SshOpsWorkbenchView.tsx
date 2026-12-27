import { useCallback, useEffect, useMemo, useState } from 'react';
import { Columns2, Plus, Square, Terminal, X } from 'lucide-react';
import { UiModal, UiPageHeader, UiSegmentedControl, UiTextarea } from '../../components/ui';
import { useI18n } from '../../i18n';
import { AdversarialReviewPanel } from './AdversarialReviewPanel';
import { SshAuditReplayPanel } from './SshAuditReplayPanel';
import { SshBatchOpsPanel } from './SshBatchOpsPanel';
import { SshHostModal } from './SshHostModal';
import { SshHostSidebar } from './SshHostSidebar';
import { SshSftpWorkspace } from './SshSftpWorkspace';
import { SshTerminalPane } from './SshTerminalPane';
import { sshTransport } from './sshTransport';
import {
  detectClientShortcuts,
  type ReviewDecision,
  type ReviewProposal,
  type SshHostAsset,
  type UpsertHostRequest,
} from './sshTypes';

type SshTab = 'terminal' | 'review' | 'audit' | 'batch';

interface TerminalTabItem {
  id: string;
  hostId: string;
  label: string;
  loopback: boolean;
}

export function SshOpsWorkbenchView() {
  const { t } = useI18n();
  const [tab, setTab] = useState<SshTab>('terminal');
  const [hosts, setHosts] = useState<SshHostAsset[]>([]);
  const [reviews, setReviews] = useState<ReviewProposal[]>([]);
  const [termTabs, setTermTabs] = useState<TerminalTabItem[]>([]);
  const [activeTermTabId, setActiveTermTabId] = useState<string | null>(null);
  const [splitMode, setSplitMode] = useState(false);
  const [sftpOpen, setSftpOpen] = useState(false);

  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<SshHostAsset | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const shortcuts = useMemo(() => detectClientShortcuts(), []);

  const refreshAll = useCallback(async () => {
    try {
      const [h, r] = await Promise.all([sshTransport.listHosts(), sshTransport.listReviews()]);
      setHosts(Array.isArray(h) ? h : []);
      setReviews(Array.isArray(r) ? r : []);
    } catch {
      // keep existing UI cleanly
    }
  }, []);

  useEffect(() => {
    void refreshAll();
    return sshTransport.subscribeEvents(() => {
      void refreshAll();
    });
  }, [refreshAll]);

  const pendingReviewCount = useMemo(
    () => reviews.filter((r) => r.status === 'pending_review').length,
    [reviews],
  );

  const openTermTab = (hostId: string, label: string, loopback: boolean) => {
    const id = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setTermTabs((prev) => [...prev, { id, hostId, label, loopback }]);
    setActiveTermTabId(id);
    setTab('terminal');
  };

  const closeTermTab = (id: string) => {
    setTermTabs((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (activeTermTabId === id) {
        setActiveTermTabId(next[next.length - 1]?.id ?? null);
      }
      return next;
    });
  };

  const handleSelectConnect = async (host: SshHostAsset, loopback = false) => {
    if (!loopback) {
      try {
        await sshTransport.connectHost(host.id);
        await refreshAll();
      } catch (e) {
        setNotice(e instanceof Error ? e.message : String(e));
      }
    }
    openTermTab(host.id, host.name, loopback);
  };

  const handleSaveHost = async (req: UpsertHostRequest) => {
    await sshTransport.upsertHost(req);
    await refreshAll();
  };

  const handleImportConfig = async () => {
    if (!importText.trim()) return;
    await sshTransport.importSshConfig(importText);
    setImportOpen(false);
    setImportText('');
    await refreshAll();
  };

  const handleProposeReview = async (hostIds: string[], title: string, command: string) => {
    await sshTransport.proposeReview(hostIds, title, command);
    await refreshAll();
    setTab('review');
  };

  const handleDecideReview = async (reviewId: string, decision: ReviewDecision) => {
    await sshTransport.decideReview(reviewId, decision);
    await refreshAll();
  };

  const activeTab = termTabs.find((item) => item.id === activeTermTabId) ?? null;
  const secondaryTab = splitMode
    ? termTabs.find((item) => item.id !== activeTermTabId) ?? null
    : null;

  return (
    <div className="mx-auto flex h-full max-w-[1600px] flex-col gap-3 overflow-hidden p-4 sm:p-5">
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
        {notice && (
          <div className="flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-[11px] text-amber-500">
            <span className="max-w-[320px] truncate">{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      <div
        className="flex min-h-0 flex-1 overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--mo-composer-bg)',
          borderColor: 'var(--mo-border-default)',
          boxShadow: 'var(--mo-composer-shadow)',
        }}
      >
        {tab === 'terminal' ? (
          <div className="flex min-h-0 w-full flex-col lg:flex-row">
            <SshHostSidebar
              hosts={hosts}
              activeHostId={activeTab?.hostId ?? null}
              onSelectConnect={(h, lb) => void handleSelectConnect(h, lb)}
              onDisconnect={(id) => {
                void sshTransport.disconnectHost(id).then(() => refreshAll());
              }}
              onAddHost={() => {
                setEditingHost(null);
                setHostModalOpen(true);
              }}
              onEditHost={(h) => {
                setEditingHost(h);
                setHostModalOpen(true);
              }}
              onDeleteHost={(id) => {
                void sshTransport.deleteHost(id).then(() => refreshAll());
              }}
              onOpenImport={() => setImportOpen(true)}
              onOpenLocalPreview={() => openTermTab('local-preview', t('ssh.tabs.newLocal'), true)}
            />

            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-2.5">
              {/* Multi-tab bar + split toggle */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {termTabs.map((item) => {
                    const active = item.id === activeTermTabId;
                    return (
                      <div
                        key={item.id}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px]"
                        style={{
                          borderColor: active ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                          backgroundColor: active ? 'var(--mo-bg-surface)' : 'transparent',
                          color: active ? 'var(--mo-fg-primary)' : 'var(--mo-fg-secondary)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveTermTabId(item.id)}
                          className="cursor-pointer font-medium"
                        >
                          {item.label}
                        </button>
                        <button
                          type="button"
                          onClick={() => closeTermTab(item.id)}
                          className="cursor-pointer opacity-60 hover:opacity-100"
                          aria-label={t('ssh.tabs.close')}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => openTermTab('local-preview', t('ssh.tabs.newLocal'), true)}
                    className="mo-hover inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg border"
                    style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setSplitMode((v) => !v)}
                  className="mo-hover inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11px]"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                >
                  {splitMode ? <Square className="h-3 w-3" /> : <Columns2 className="h-3 w-3" />}
                  <span>{splitMode ? t('ssh.tabs.splitOff') : t('ssh.tabs.splitOn')}</span>
                </button>
              </div>

              {activeTab ? (
                <div className="relative flex min-h-0 flex-1 gap-2">
                  <div className={`grid min-h-0 flex-1 gap-2 ${secondaryTab ? 'md:grid-cols-2' : ''}`}>
                    <SshTerminalPane
                      key={activeTab.id}
                      hostId={activeTab.hostId}
                      hostLabel={activeTab.label}
                      loopback={activeTab.loopback}
                      onToggleSftp={() => setSftpOpen((v) => !v)}
                      onProposeReview={(cmd) =>
                        void handleProposeReview([activeTab.hostId], cmd.slice(0, 48), cmd)
                      }
                    />
                    {secondaryTab && (
                      <SshTerminalPane
                        key={secondaryTab.id}
                        hostId={secondaryTab.hostId}
                        hostLabel={secondaryTab.label}
                        loopback={secondaryTab.loopback}
                        onProposeReview={(cmd) =>
                          void handleProposeReview([secondaryTab.hostId], cmd.slice(0, 48), cmd)
                        }
                      />
                    )}
                  </div>
                  {sftpOpen && (
                    <div
                      className="absolute inset-y-0 right-0 z-20 flex w-[310px] max-w-full shrink-0 flex-col overflow-hidden rounded-xl border shadow-xl xl:static xl:z-auto xl:border-0 xl:shadow-none"
                      style={{
                        backgroundColor: 'var(--mo-composer-bg)',
                        borderColor: 'var(--mo-border-default)',
                      }}
                    >
                      <div
                        className="flex items-center justify-end border-b px-2 py-1 xl:hidden"
                        style={{ borderColor: 'var(--mo-border-default)' }}
                      >
                        <button
                          type="button"
                          onClick={() => setSftpOpen(false)}
                          aria-label={t('ssh.tabs.close')}
                          className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] opacity-80 hover:opacity-100"
                          style={{ color: 'var(--mo-fg-secondary)' }}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="min-h-0 flex-1">
                        <SshSftpWorkspace
                          hostId={activeTab.hostId}
                          loopback={activeTab.loopback}
                          onProposeReview={(title, script) =>
                            void handleProposeReview([activeTab.hostId], title, script)
                          }
                        />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
                  <Terminal className="h-7 w-7 opacity-50" />
                  <span>{t('ssh.tabs.empty')}</span>
                </div>
              )}
            </div>
          </div>
        ) : tab === 'review' ? (
          <div className="min-h-0 flex-1">
            <AdversarialReviewPanel
              reviews={reviews}
              activeHostIds={activeTab ? [activeTab.hostId] : []}
              onPropose={handleProposeReview}
              onDecide={handleDecideReview}
            />
          </div>
        ) : tab === 'audit' ? (
          <div className="min-h-0 flex-1">
            <SshAuditReplayPanel />
          </div>
        ) : (
          <div className="min-h-0 flex-1">
            <SshBatchOpsPanel hosts={hosts} onProposeReview={handleProposeReview} />
          </div>
        )}
      </div>

      <SshHostModal
        open={hostModalOpen}
        editing={editingHost}
        allHosts={hosts}
        onClose={() => setHostModalOpen(false)}
        onSave={handleSaveHost}
      />

      <UiModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={t('ssh.hosts.importTitle')}
        subtitle={t('ssh.hosts.importHint')}
        footer={
          <>
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="mo-hover h-8 cursor-pointer rounded-full border px-3.5 text-xs"
              style={{ borderColor: 'var(--mo-border-default)' }}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={() => void handleImportConfig()}
              className="h-8 cursor-pointer rounded-full px-4 text-xs font-medium"
              style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
            >
              {t('ssh.hosts.import')}
            </button>
          </>
        }
      >
        <UiTextarea
          rows={8}
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder={'Host web-prod\n  HostName 10.0.1.10\n  User deploy\n  Port 22'}
          className="font-mono"
        />
      </UiModal>
    </div>
  );
}

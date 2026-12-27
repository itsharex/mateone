import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  Globe,
  PauseCircle,
  Puzzle,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { getConnectionConfig } from '../../lib/connection';
import { UiButton, UiInput, UiSegmentedControl } from '../../components/ui';

export type BrowserAutomationTarget = 'sidebar' | 'isolated' | 'my_browser';

export interface BrowserExtPolicyDto {
  readBlock: string[];
  interactAllow: string[];
  interactBlock: string[];
}

export interface BrowserClientViewDto {
  clientId: string;
  extensionId: string;
  browser: string;
  version: string;
  profileLabel: string;
  connected: boolean;
  paused: boolean;
  bootId?: string | null;
  agentTabCount: number;
  pairedAt: string;
  lastSeenAt: string;
  lastHeartbeatAgeMs?: number | null;
}

export interface IsolatedBrowserStatusDto {
  installed: boolean;
  executablePath?: string | null;
  browserName?: string | null;
  running: boolean;
  pid?: number | null;
  cdpPort: number;
  userDataDir: string;
  tabCount: number;
}

export interface BrowserExtStatusDto {
  enabled: boolean;
  target: BrowserAutomationTarget;
  policy: BrowserExtPolicyDto;
  clients: BrowserClientViewDto[];
  connectedCount: number;
  pairCode: {
    code: string;
    expiresAt: string;
    ttlSeconds: number;
  };
  extensionDir?: string | null;
  extensionDirExists: boolean;
  isolated?: IsolatedBrowserStatusDto | null;
}

export function buildBrowserExtApiUrl(path: string, runtimeBaseUrl?: string): string {
  const base = (runtimeBaseUrl ?? getConnectionConfig().localRuntimeUrl).replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${cleanPath}`;
}

export function parsePolicyHostsInput(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export function formatPolicyHosts(hosts: string[]): string {
  return hosts.join('\n');
}

interface TestedTabPreview {
  id: number;
  title: string;
  url: string;
  owner?: string;
}

export interface BrowserClipItemDto {
  id: string;
  clientId: string;
  op: string;
  title: string;
  url: string;
  selection: string;
  pageText: string;
  createdAt: string;
}

export function formatClipPrompt(clip: BrowserClipItemDto): string {
  const header = clip.title ? `${clip.title}\n${clip.url}` : clip.url;
  const body = clip.selection?.trim() || clip.pageText?.trim() || '';
  return body ? `${header}\n\n${body}` : header;
}

export function formatHeartbeatAge(ms?: number | null): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function SettingsBrowserAutomationSection() {
  const { t } = useI18n();
  const [status, setStatus] = useState<BrowserExtStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [guideOpen, setGuideOpen] = useState(true);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [interactBlockDraft, setInteractBlockDraft] = useState('');
  const [readBlockDraft, setReadBlockDraft] = useState('');
  const [testedTabs, setTestedTabs] = useState<TestedTabPreview[] | null>(null);
  const [clips, setClips] = useState<BrowserClipItemDto[]>([]);
  const [copiedClipId, setCopiedClipId] = useState<string | null>(null);

  const loadClips = useCallback(async () => {
    try {
      const resp = await fetch(buildBrowserExtApiUrl('/api/local/browser-ext/clips'));
      if (!resp.ok) return;
      const data = (await resp.json()) as { ok?: boolean; clips?: BrowserClipItemDto[] };
      if (data.ok && Array.isArray(data.clips)) {
        setClips(data.clips);
      }
    } catch {
      // Ignore optional clip polling errors
    }
  }, []);

  const loadStatus = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const resp = await fetch(buildBrowserExtApiUrl('/api/local/browser-ext/status'));
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as BrowserExtStatusDto;
      setStatus(data);
      if (!silent) {
        setInteractBlockDraft(formatPolicyHosts(data.policy?.interactBlock ?? []));
        setReadBlockDraft(formatPolicyHosts(data.policy?.readBlock ?? []));
      }
      setError(null);
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus(false);
    void loadClips();
  }, [loadStatus, loadClips]);

  // Gently poll while waiting for the user to pair Chrome/Edge extension
  useEffect(() => {
    if (!status || status.target !== 'my_browser' || status.connectedCount > 0) return;
    const timer = window.setInterval(() => {
      void loadStatus(true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [status?.target, status?.connectedCount, loadStatus]);

  const patchConfig = useCallback(
    async (patch: Partial<{ enabled: boolean; target: BrowserAutomationTarget; policy: BrowserExtPolicyDto }>) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const resp = await fetch(buildBrowserExtApiUrl('/api/local/browser-ext/config'), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        await loadStatus(true);
        setNotice(t('settings.browserAutomation.saved'));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [loadStatus, t],
  );

  const rotatePairCode = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const resp = await fetch(buildBrowserExtApiUrl('/api/local/browser-ext/pair-code'), {
        method: 'POST',
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      await loadStatus(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [loadStatus]);

  const copyPairCode = useCallback(async () => {
    const code = status?.pairCode?.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  }, [status?.pairCode?.code]);

  const handleOpenExtensionDir = useCallback(async () => {
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch(buildBrowserExtApiUrl('/api/local/browser-ext/open-dir'), {
        method: 'POST',
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; path?: string; message?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.message || `HTTP ${resp.status}`);
      }
      setNotice(t('settings.browserAutomation.dirOpened', { path: data.path ?? '' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [t]);

  const handleTestReadTabs = useCallback(async (clientId?: string) => {
    setBusy(true);
    setError(null);
    setTestedTabs(null);
    try {
      const resp = await fetch(buildBrowserExtApiUrl('/api/local/browser-ext/actions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'tabs',
          clientId,
          payload: {},
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        tabs?: TestedTabPreview[];
        message?: string;
      };
      if (!resp.ok || !data.ok) {
        throw new Error(data.message || `HTTP ${resp.status}`);
      }
      setTestedTabs(data.tabs ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const handleRevokeClient = useCallback(
    async (clientId: string) => {
      setBusy(true);
      setError(null);
      setTestedTabs(null);
      try {
        const resp = await fetch(
          buildBrowserExtApiUrl(`/api/local/browser-ext/clients/${encodeURIComponent(clientId)}`),
          { method: 'DELETE' },
        );
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        await loadStatus(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [loadStatus],
  );

  const handleDeleteClip = useCallback(
    async (id: string) => {
      try {
        await fetch(buildBrowserExtApiUrl(`/api/local/browser-ext/clips/${encodeURIComponent(id)}`), {
          method: 'DELETE',
        });
        setClips((prev) => prev.filter((c) => c.id !== id));
      } catch {
        // Ignore delete error
      }
    },
    [],
  );

  const handleCopyClip = useCallback(async (clip: BrowserClipItemDto) => {
    try {
      await navigator.clipboard.writeText(formatClipPrompt(clip));
      setCopiedClipId(clip.id);
      window.setTimeout(() => setCopiedClipId(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  }, []);

  const handleSavePolicy = useCallback(async () => {
    if (!status) return;
    await patchConfig({
      policy: {
        interactAllow: status.policy?.interactAllow?.length ? status.policy.interactAllow : ['*'],
        interactBlock: parsePolicyHostsInput(interactBlockDraft),
        readBlock: parsePolicyHostsInput(readBlockDraft),
      },
    });
  }, [interactBlockDraft, patchConfig, readBlockDraft, status]);

  const handleIsolatedAction = useCallback(
    async (action: 'start' | 'stop') => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const resp = await fetch(
          buildBrowserExtApiUrl(`/api/local/browser-ext/isolated/${action}`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: action === 'start' ? JSON.stringify({ headless: false }) : undefined,
          },
        );
        const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; message?: string };
        if (!resp.ok || !data.ok) {
          throw new Error(data.message || `HTTP ${resp.status}`);
        }
        await loadStatus(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [loadStatus],
  );

  const target = status?.target ?? 'isolated';
  const enabled = status?.enabled ?? true;
  const connectedCount = status?.connectedCount ?? 0;

  const targetHintKey =
    target === 'sidebar'
      ? 'settings.browserAutomation.targetSidebarDesc'
      : target === 'my_browser'
        ? 'settings.browserAutomation.targetMyBrowserDesc'
        : 'settings.browserAutomation.targetIsolatedDesc';

  return (
    <section
      className="space-y-4 rounded-2xl border p-5"
      style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
    >
      <div className="space-y-0.5">
        <h3 className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
          <Globe className="h-4 w-4" style={{ color: 'var(--mo-accent-primary)' }} />
          <span>{t('settings.browserAutomation.title')}</span>
        </h3>
        <p className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
          {t('settings.browserAutomation.subtitle')}
        </p>
      </div>

      {error && (
        <div
          className="rounded-xl border px-3 py-2 text-xs"
          style={{
            backgroundColor: 'rgba(239,68,68,0.08)',
            borderColor: 'rgba(239,68,68,0.35)',
            color: '#dc2626',
          }}
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          className="rounded-xl border px-3 py-2 text-xs"
          style={{
            backgroundColor: 'rgba(16,185,129,0.08)',
            borderColor: 'rgba(16,185,129,0.35)',
            color: '#059669',
          }}
        >
          {notice}
        </div>
      )}

      <div
        className="divide-y rounded-xl border"
        style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
      >
        {/* Row 1: Global toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-xs font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              {t('settings.browserAutomation.enableTitle')}
            </div>
            <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('settings.browserAutomation.enableDesc')}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={t('settings.browserAutomation.enableTitle')}
            disabled={loading || busy}
            onClick={() => void patchConfig({ enabled: !enabled })}
            className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:opacity-50"
            style={{
              backgroundColor: enabled ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
            }}
          >
            <span
              className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform"
              style={{ left: enabled ? '22px' : '2px' }}
            />
          </button>
        </div>

        {/* Row 2: Target selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-4" style={{ borderColor: 'var(--mo-border-default)' }}>
          <div className="min-w-0 flex-1 basis-[260px] space-y-0.5">
            <div className="text-xs font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              {t('settings.browserAutomation.targetTitle')}
            </div>
            <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t(targetHintKey)}
            </div>
          </div>
          <UiSegmentedControl
            value={target}
            onChange={(next) => void patchConfig({ target: next as BrowserAutomationTarget })}
            options={[
              { id: 'sidebar', label: t('settings.browserAutomation.targetSidebar') },
              { id: 'isolated', label: t('settings.browserAutomation.targetIsolated') },
              { id: 'my_browser', label: t('settings.browserAutomation.targetMyBrowser') },
            ]}
          />
        </div>

        {/* Row 3a: Isolated browser controls when "isolated" selected */}
        {target === 'isolated' && (
          <div className="space-y-3 p-4" style={{ borderColor: 'var(--mo-border-default)' }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-0.5 text-xs">
                <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                  <span>
                    {status?.isolated?.browserName || t('settings.browserAutomation.targetIsolated')}
                  </span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: status?.isolated?.running
                        ? 'rgba(16,185,129,0.12)'
                        : 'rgba(107,114,128,0.14)',
                      color: status?.isolated?.running ? '#059669' : 'var(--mo-fg-muted)',
                    }}
                  >
                    {status?.isolated?.running
                      ? t('settings.browserAutomation.isolatedRunning', {
                          tabs: status.isolated.tabCount,
                        })
                      : t('settings.browserAutomation.isolatedStopped')}
                  </span>
                </div>
                <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {status?.isolated?.installed
                    ? t('settings.browserAutomation.isolatedMeta', {
                        port: status.isolated.cdpPort,
                      })
                    : t('settings.browserAutomation.isolatedMissing')}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {status?.isolated?.running ? (
                  <>
                    <UiButton
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleTestReadTabs()}
                    >
                      <Globe className="h-3.5 w-3.5" />
                      <span>{t('settings.browserAutomation.testTabsBtn')}</span>
                    </UiButton>
                    <UiButton
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleIsolatedAction('stop')}
                    >
                      <span>{t('settings.browserAutomation.isolatedStopBtn')}</span>
                    </UiButton>
                  </>
                ) : (
                  <UiButton
                    variant="primary"
                    size="sm"
                    disabled={busy || !status?.isolated?.installed}
                    onClick={() => void handleIsolatedAction('start')}
                  >
                    <span>{t('settings.browserAutomation.isolatedStartBtn')}</span>
                  </UiButton>
                )}
              </div>
            </div>

            {testedTabs && (
              <div
                className="space-y-1.5 rounded-xl border p-3 text-xs"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
              >
                <div className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                  {t('settings.browserAutomation.testedTabsHeader', { count: testedTabs.length })}
                </div>
                <ul className="max-h-40 space-y-1 overflow-auto text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {testedTabs.slice(0, 10).map((tab) => (
                    <li key={tab.id} className="truncate">
                      {tab.title || tab.url}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Row 3b: Sidebar browser info */}
        {target === 'sidebar' && (
          <div className="p-4 text-[11px]" style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}>
            {t('settings.browserAutomation.sidebarReadyNote')}
          </div>
        )}

        {/* Row 3c: Chrome/Edge Extension pairing & status when "my_browser" selected */}
        {target === 'my_browser' && (
          <div className="space-y-3 p-4" style={{ borderColor: 'var(--mo-border-default)' }}>
            {connectedCount === 0 ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 basis-[260px] items-start gap-2.5">
                    <Puzzle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--mo-fg-muted)' }} />
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                        {t('settings.browserAutomation.installTitle')}
                      </div>
                      <p className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                        {t('settings.browserAutomation.installDesc')}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <UiButton
                      variant="secondary"
                      size="sm"
                      disabled={!status?.extensionDirExists}
                      onClick={() => void handleOpenExtensionDir()}
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>{t('settings.browserAutomation.openDirBtn')}</span>
                    </UiButton>
                    <a
                      href={buildBrowserExtApiUrl('/api/local/browser-ext/download.zip')}
                      download="mateone-chrome-extension.zip"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors"
                      style={{
                        borderColor: 'var(--mo-border-default)',
                        color: 'var(--mo-fg-primary)',
                        backgroundColor: 'var(--mo-bg-elevated)',
                      }}
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{t('settings.browserAutomation.downloadZipBtn')}</span>
                    </a>
                  </div>
                </div>

                {/* Live 6-digit pairing code box */}
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
                >
                  <div className="space-y-0.5">
                    <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      {t('settings.browserAutomation.pairCodeLabel')}
                    </div>
                    <div className="font-mono text-lg font-semibold tracking-[0.22em]" style={{ color: 'var(--mo-fg-primary)' }}>
                      {status?.pairCode?.code ?? '------'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <UiButton variant="secondary" size="sm" onClick={() => void copyPairCode()}>
                      {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedCode ? t('settings.browserAutomation.copied') : t('settings.browserAutomation.copyCodeBtn')}</span>
                    </UiButton>
                    <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => void rotatePairCode()}>
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{t('settings.browserAutomation.refreshCodeBtn')}</span>
                    </UiButton>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setGuideOpen((v) => !v)}
                  className="flex cursor-pointer items-center gap-1 text-[11px] font-medium"
                  style={{ color: 'var(--mo-fg-secondary)' }}
                >
                  {guideOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  <span>{t('settings.browserAutomation.guideToggle')}</span>
                </button>
                {guideOpen && (
                  <ol className="list-decimal space-y-1 pl-5 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    <li>{t('settings.browserAutomation.guideStep1')}</li>
                    <li>{t('settings.browserAutomation.guideStep2')}</li>
                    <li>{t('settings.browserAutomation.guideStep3')}</li>
                  </ol>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-emerald-600">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>{t('settings.browserAutomation.connectedBadge', { count: connectedCount })}</span>
                  </div>
                  <UiButton variant="secondary" size="sm" disabled={busy} onClick={() => void handleTestReadTabs()}>
                    <Globe className="h-3.5 w-3.5" />
                    <span>{t('settings.browserAutomation.testTabsBtn')}</span>
                  </UiButton>
                </div>

                <div className="space-y-2">
                  {(status?.clients ?? []).map((client) => (
                    <div
                      key={client.clientId}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                          <span>{client.profileLabel}</span>
                          <span className="rounded-full px-2 py-0.5 text-[10px] uppercase" style={{ backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-muted)' }}>
                            {client.browser} v{client.version || '0.3.1'}
                          </span>
                          {client.paused && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-600">
                              <PauseCircle className="h-3 w-3" />
                              {t('settings.browserAutomation.pausedLabel')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                          {t('settings.browserAutomation.clientMeta', {
                            status: client.connected
                              ? t('settings.browserAutomation.online')
                              : t('settings.browserAutomation.offline'),
                            tabs: client.agentTabCount,
                          })}
                          {client.connected && client.lastHeartbeatAgeMs != null && (
                            <span className="ml-2 font-mono text-[10px] opacity-80">
                              · {formatHeartbeatAge(client.lastHeartbeatAgeMs)}
                            </span>
                          )}
                        </div>
                      </div>
                      <UiButton
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleRevokeClient(client.clientId)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                        <span>{t('settings.browserAutomation.revokeBtn')}</span>
                      </UiButton>
                    </div>
                  ))}
                </div>

                {testedTabs && (
                  <div
                    className="space-y-1.5 rounded-xl border p-3 text-xs"
                    style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
                  >
                    <div className="font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                      {t('settings.browserAutomation.testedTabsHeader', { count: testedTabs.length })}
                    </div>
                    <ul className="max-h-40 space-y-1 overflow-auto text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      {testedTabs.slice(0, 10).map((tab) => (
                        <li key={tab.id} className="truncate">
                          <span className="font-mono text-[10px] opacity-70">[{tab.owner || 'user'}]</span>{' '}
                          {tab.title || tab.url}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* Compact capability badges */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {[
                'settings.browserAutomation.capNoDebugger',
                'settings.browserAutomation.capBackgroundWin',
                'settings.browserAutomation.capSnapshot',
                'settings.browserAutomation.capWaits',
                'settings.browserAutomation.capUpload',
                'settings.browserAutomation.capObservability',
              ].map((key) => (
                <span
                  key={key}
                  className="rounded-full border px-2 py-0.5 text-[10px]"
                  style={{
                    borderColor: 'var(--mo-border-default)',
                    color: 'var(--mo-fg-muted)',
                    backgroundColor: 'var(--mo-bg-elevated)',
                  }}
                >
                  {t(key)}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Recent webpage clips from Chrome/Edge context menu or popup */}
      {clips.length > 0 && (
        <div
          className="space-y-2 rounded-xl border p-4"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              {t('settings.browserAutomation.clipsTitle', { count: clips.length })}
            </div>
            <UiButton variant="secondary" size="sm" onClick={() => void loadClips()}>
              <RefreshCw className="h-3 w-3" />
              <span>{t('settings.browserAutomation.refreshClipsBtn')}</span>
            </UiButton>
          </div>
          <div className="space-y-1.5">
            {clips.slice(0, 6).map((clip) => (
              <div
                key={clip.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-elevated)' }}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                    {clip.title || clip.url}
                  </div>
                  <div className="truncate text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {clip.url}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <UiButton variant="secondary" size="sm" onClick={() => void handleCopyClip(clip)}>
                    {copiedClipId === clip.id ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>
                      {copiedClipId === clip.id
                        ? t('settings.browserAutomation.copied')
                        : t('settings.browserAutomation.copyClipBtn')}
                    </span>
                  </UiButton>
                  <UiButton variant="secondary" size="sm" onClick={() => void handleDeleteClip(clip.id)}>
                    <Trash2 className="h-3 w-3 text-red-500" />
                  </UiButton>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Collapsible Domain Policy */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setPolicyOpen((v) => !v)}
          className="flex cursor-pointer items-center gap-1.5 text-xs font-medium"
          style={{ color: 'var(--mo-fg-secondary)' }}
        >
          {policyOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          <Shield className="h-3.5 w-3.5" />
          <span>{t('settings.browserAutomation.policyTitle')}</span>
        </button>

        {policyOpen && (
          <div
            className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
          >
            <label className="space-y-1 text-xs">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('settings.browserAutomation.interactBlockLabel')}
              </span>
              <UiInput
                value={interactBlockDraft}
                onChange={(e) => setInteractBlockDraft(e.target.value)}
                placeholder="bank.example.com, =admin.internal"
                className="font-mono"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('settings.browserAutomation.readBlockLabel')}
              </span>
              <UiInput
                value={readBlockDraft}
                onChange={(e) => setReadBlockDraft(e.target.value)}
                placeholder="internal.corp.local"
                className="font-mono"
              />
            </label>
            <div className="sm:col-span-2 flex justify-end">
              <UiButton variant="primary" size="sm" disabled={busy} onClick={() => void handleSavePolicy()}>
                <span>{t('settings.browserAutomation.savePolicyBtn')}</span>
              </UiButton>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

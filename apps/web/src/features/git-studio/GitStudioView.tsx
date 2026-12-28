import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  History,
  Menu,
  PanelLeft,
  RefreshCw,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { DesktopWindowControls } from '../../components/DesktopWindowControls';
import { ThemeLanguageControls } from '../../components/ThemeLanguageControls';
import { getMainHeaderLeftPaddingClass, useDesktopChrome } from '../../lib/desktopChrome';
import { readManagedProjects, PROJECTS_UPDATED_EVENT } from '../projects/projectsStore';
import { WORKSPACE_ROOT_STORAGE_KEY } from '../workspace/workspaceTypes';
import { GitCommitPanel } from './GitCommitPanel';
import { GitLogPanel } from './GitLogPanel';
import { GitCodeReaderPanel } from './GitCodeReaderPanel';
import {
  fetchGitStatus,
  pullGitChanges,
  pushGitChanges,
  type GitStatusResponse,
  type GitStudioTab,
  type OpenGitStudioDetail,
} from './gitStudioApi';

export interface GitStudioViewProps {
  initialTarget?: OpenGitStudioDetail | null;
  onOpenMobileMenu?: () => void;
  desktopSidebarCollapsed?: boolean;
  onToggleDesktopSidebar?: () => void;
  onSendToChat?: (prompt: string) => void;
}

function resolveDefaultRoot(): string {
  try {
    const stored = window.localStorage.getItem(WORKSPACE_ROOT_STORAGE_KEY);
    if (stored && stored.trim() && stored.trim() !== '.') return stored.trim();
  } catch {
    // ignore
  }
  const projects = readManagedProjects();
  if (projects.length > 0 && projects[0].rootPath) {
    return projects[0].rootPath;
  }
  return '';
}

export function GitStudioView({
  initialTarget,
  onOpenMobileMenu,
  desktopSidebarCollapsed,
  onToggleDesktopSidebar,
  onSendToChat,
}: GitStudioViewProps) {
  const { t } = useI18n();
  const chrome = useDesktopChrome();
  const [projects, setProjects] = useState(() => readManagedProjects());
  const [rootPath, setRootPath] = useState<string>(() => initialTarget?.rootPath || resolveDefaultRoot());
  const [customPathInput, setCustomPathInput] = useState<string>('');
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [tab, setTab] = useState<GitStudioTab>(() => initialTarget?.tab || 'commit');
  const [focusCommitOid, setFocusCommitOid] = useState<string | null>(() => initialTarget?.commitOid ?? null);
  const [logPathFilter, setLogPathFilter] = useState<string | null>(null);
  const [readerFilePath, setReaderFilePath] = useState<string | null>(() => initialTarget?.path ?? null);
  const [status, setStatus] = useState<GitStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyNet, setBusyNet] = useState<'pull' | 'push' | null>(null);
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null);

  useEffect(() => {
    const sync = () => setProjects(readManagedProjects());
    window.addEventListener(PROJECTS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(PROJECTS_UPDATED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!initialTarget?.rootPath) return;
    setRootPath(initialTarget.rootPath);
    if (initialTarget.tab) setTab(initialTarget.tab);
    if (initialTarget.commitOid) setFocusCommitOid(initialTarget.commitOid);
    if (initialTarget.path) setReaderFilePath(initialTarget.path);
  }, [initialTarget]);

  const notify = useCallback((text: string, isError = false) => {
    setNotice({ text, isError });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 3800);
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!rootPath.trim()) {
      setStatus(null);
      return;
    }
    setLoading(true);
    try {
      const res = await fetchGitStatus(rootPath.trim());
      setStatus(res);
    } catch (err) {
      setStatus(null);
      notify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setLoading(false);
    }
  }, [rootPath, notify]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const handlePull = async () => {
    if (!rootPath || busyNet) return;
    setBusyNet('pull');
    try {
      await pullGitChanges(rootPath);
      notify(t('gitStudio.toast.pulled'));
      await refreshStatus();
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyNet(null);
    }
  };

  const handlePush = async () => {
    if (!rootPath || busyNet) return;
    setBusyNet('push');
    try {
      await pushGitChanges(rootPath);
      notify(t('gitStudio.toast.pushed'));
      await refreshStatus();
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyNet(null);
    }
  };

  const projectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      if (p.rootPath) map.set(p.rootPath, p.name || p.rootPath);
    }
    if (rootPath && !map.has(rootPath)) {
      const base = rootPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || rootPath;
      map.set(rootPath, base);
    }
    return Array.from(map.entries()).map(([path, label]) => ({ path, label }));
  }, [projects, rootPath]);

  const tabs: { id: GitStudioTab; label: string; icon: typeof GitCommitHorizontal; badge?: number }[] = [
    {
      id: 'commit',
      label: t('gitStudio.tab.commit'),
      icon: GitCommitHorizontal,
      badge: status?.totalChanges || undefined,
    },
    { id: 'log', label: t('gitStudio.tab.log'), icon: History },
    { id: 'reader', label: t('gitStudio.tab.reader'), icon: Code2 },
  ];

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--mo-bg-canvas)', color: 'var(--mo-fg-primary)' }}
      data-testid="git-studio-view"
    >
      {/* Top Header */}
      <header
        data-tauri-drag-region={chrome.dragRegion}
        className={`flex h-12 shrink-0 items-center justify-between gap-2 border-b pr-4 ${getMainHeaderLeftPaddingClass(chrome.isMacOverlay, Boolean(desktopSidebarCollapsed))}`}
        style={{
          backgroundColor: 'var(--mo-bg-canvas)',
          borderColor: 'var(--mo-border-default)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              className="mo-hover inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border lg:hidden"
              style={{ borderColor: 'var(--mo-border-default)' }}
              aria-label={t('headerBar.openNav')}
            >
              <Menu className="h-4 w-4" />
            </button>
          )}
          {desktopSidebarCollapsed && onToggleDesktopSidebar && (
            <button
              type="button"
              onClick={onToggleDesktopSidebar}
              className="mo-hover hidden h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border lg:inline-flex"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
              title={t('sidebar.expand')}
            >
              <PanelLeft className="h-4 w-4" />
            </button>
          )}
          <GitBranch className="h-4 w-4 shrink-0" style={{ color: 'var(--mo-fg-primary)' }} />
          <span className="truncate text-sm font-semibold">{t('gitStudio.title')}</span>

          <div data-tauri-drag-region="false" className="flex min-w-0 items-center gap-1.5">
            {showCustomInput ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const next = customPathInput.trim();
                  if (next) setRootPath(next);
                  setShowCustomInput(false);
                }}
                className="flex items-center gap-1"
              >
                <input
                  value={customPathInput}
                  onChange={(e) => setCustomPathInput(e.target.value)}
                  placeholder="/path/to/repo"
                  autoFocus
                  className="h-7 w-64 rounded-md border bg-transparent px-2 font-mono text-[11px] outline-none"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                />
                <button
                  type="submit"
                  className="h-7 cursor-pointer rounded-md px-2 text-[11px] font-medium"
                  style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
                >
                  {t('gitStudio.common.open')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCustomInput(false)}
                  className="mo-hover h-7 cursor-pointer rounded-md px-2 text-[11px]"
                  style={{ color: 'var(--mo-fg-muted)' }}
                >
                  {t('gitStudio.common.cancel')}
                </button>
              </form>
            ) : (
              <>
                <select
                  value={rootPath}
                  onChange={(e) => setRootPath(e.target.value)}
                  className="h-7 max-w-[220px] rounded-md border bg-transparent px-2 text-xs"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                  aria-label={t('gitStudio.selectProject')}
                >
                  {projectOptions.length === 0 && (
                    <option value="">{t('gitStudio.noProjectOption')}</option>
                  )}
                  {projectOptions.map((opt) => (
                    <option key={opt.path} value={opt.path}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setCustomPathInput(rootPath);
                    setShowCustomInput(true);
                  }}
                  className="mo-hover inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
                  title={t('gitStudio.openCustomPath')}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            {status?.isGitRepo && (
              <div
                className="hidden items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] sm:inline-flex"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-bg-surface)',
                  color: 'var(--mo-fg-secondary)',
                }}
              >
                <span className="max-w-[140px] truncate font-semibold">
                  {status.detached
                    ? status.headOid?.slice(0, 8) ?? 'HEAD'
                    : status.branch ?? 'HEAD'}
                </span>
                {status.ahead > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                    <ArrowUp className="h-2.5 w-2.5" />
                    {status.ahead}
                  </span>
                )}
                {status.behind > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                    <ArrowDown className="h-2.5 w-2.5" />
                    {status.behind}
                  </span>
                )}
              </div>
            )}
            {status?.inProgressOp && (
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                {status.inProgressOp}
              </span>
            )}
          </div>
        </div>

        <div data-tauri-drag-region="false" className="flex shrink-0 items-center gap-1.5">
          {status?.isGitRepo && (
            <>
              <button
                type="button"
                disabled={Boolean(busyNet)}
                onClick={() => void handlePull()}
                className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium disabled:opacity-50"
                style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                title="git pull"
              >
                <ArrowDown className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{t('gitStudio.action.pull')}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(busyNet)}
                onClick={() => void handlePush()}
                className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium disabled:opacity-50"
                style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                title="git push"
              >
                <ArrowUp className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{t('gitStudio.action.push')}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void refreshStatus()}
            className="mo-hover inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            title={t('gitStudio.action.refresh')}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <ThemeLanguageControls variant="icon" />
          <DesktopWindowControls chrome={chrome} />
        </div>
      </header>

      {/* Sub-navigation Tabs */}
      <div
        className="flex shrink-0 items-center justify-between border-b px-3"
        style={{
          borderColor: 'var(--mo-border-default)',
          backgroundColor: 'var(--mo-bg-surface)',
        }}
      >
        <div className="flex items-center gap-1">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`git-studio-tab-${item.id}`}
                onClick={() => setTab(item.id)}
                className="relative inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors"
                style={{
                  borderColor: active ? 'var(--mo-fg-primary)' : 'transparent',
                  color: active ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                }}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    className="rounded-full px-1.5 py-0 text-[10px] font-semibold"
                    style={{
                      backgroundColor: 'rgba(245, 158, 11, 0.16)',
                      color: '#d97706',
                    }}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {notice && (
          <div
            className={`truncate rounded-md px-2 py-0.5 text-[11px] font-medium ${
              notice.isError
                ? 'bg-red-500/12 text-red-600 dark:text-red-400'
                : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>

      {/* Main Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {!rootPath ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
            <FolderOpen className="h-10 w-10 opacity-35" />
            <p className="text-sm font-medium">{t('gitStudio.emptyNoProject')}</p>
            <button
              type="button"
              onClick={() => setShowCustomInput(true)}
              className="cursor-pointer rounded-full px-4 py-1.5 text-xs font-semibold"
              style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
            >
              {t('gitStudio.openCustomPath')}
            </button>
          </div>
        ) : status && !status.isGitRepo && tab !== 'reader' ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
            <GitBranch className="h-10 w-10 opacity-35" />
            <p className="text-sm font-medium">{t('gitStudio.notGitRepo')}</p>
            <p className="max-w-md font-mono text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {rootPath}
            </p>
            <button
              type="button"
              onClick={() => setTab('reader')}
              className="cursor-pointer rounded-full px-4 py-1.5 text-xs font-semibold"
              style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
            >
              {t('gitStudio.openCodeReaderInstead')}
            </button>
          </div>
        ) : tab === 'commit' ? (
          <GitCommitPanel
            rootPath={rootPath}
            status={status}
            onRefresh={refreshStatus}
            onNotify={notify}
          />
        ) : tab === 'log' ? (
          <GitLogPanel
            rootPath={rootPath}
            focusCommitOid={focusCommitOid}
            pathFilter={logPathFilter}
            onClearPathFilter={() => setLogPathFilter(null)}
            onRefreshParent={refreshStatus}
            onNotify={notify}
          />
        ) : (
          <GitCodeReaderPanel
            rootPath={rootPath}
            initialFilePath={readerFilePath}
            onOpenFileHistory={(path) => {
              setLogPathFilter(path);
              setFocusCommitOid(null);
              setTab('log');
            }}
            onJumpToCommit={(oid) => {
              setLogPathFilter(null);
              setFocusCommitOid(oid);
              setTab('log');
            }}
            onSendToChat={onSendToChat}
            onNotify={notify}
          />
        )}
      </div>
    </div>
  );
}

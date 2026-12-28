import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  ChevronRight,
  Cloud,
  Laptop,
  Monitor,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  Smartphone,
  Sparkles,
  Terminal,
  Waypoints,
  X,
} from 'lucide-react';
import { useI18n } from '../../../i18n';
import type { NavSection } from '../../../lib/router';
import type { RemoteOverview } from '../remoteAccessApi';
import {
  filterUnifiedDeviceItems,
  groupUnifiedDeviceItems,
  type DeviceStatusTab,
  type UnifiedDeviceItem,
} from './deviceStatusStore';

interface DeviceStatusSidebarProps {
  activeTab: DeviceStatusTab;
  selectedDeviceKey: string | null;
  items: UnifiedDeviceItem[];
  overview: RemoteOverview | null;
  runtimeOnline: boolean;
  loading?: boolean;
  harnessesCount: number;
  permissionGap: boolean;
  appVersion: string;
  updateAvailableVersion: string | null;
  refreshing: boolean;
  onSelectTab: (tab: DeviceStatusTab, deviceKey?: string | null) => void;
  onRefresh: () => void;
  onNavigateSection: (section: NavSection) => void;
  onOpenDesktop: () => void;
  onOpenTerminal: () => void;
  onWakePeer?: (macAddress: string) => void;
}

function ItemIcon({ item }: { item: UnifiedDeviceItem }) {
  if (item.kind === 'ssh') return <Server className="h-4 w-4 shrink-0" />;
  if (item.kind === 'android') return <Smartphone className="h-4 w-4 shrink-0" />;
  if (item.kind === 'cloud') return <Cloud className="h-4 w-4 shrink-0" />;
  const p = (item.rawPeer?.platform ?? '').toLowerCase();
  if (p.includes('ios') || p.includes('android') || p.includes('phone')) {
    return <Smartphone className="h-4 w-4 shrink-0" />;
  }
  return <Monitor className="h-4 w-4 shrink-0" />;
}

export function DeviceStatusSidebar({
  activeTab,
  selectedDeviceKey,
  items,
  overview,
  runtimeOnline,
  loading = false,
  harnessesCount,
  permissionGap,
  appVersion,
  updateAvailableVersion,
  refreshing,
  onSelectTab,
  onRefresh,
  onNavigateSection,
  onOpenDesktop,
  onOpenTerminal,
  onWakePeer,
}: DeviceStatusSidebarProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [offlineExpanded, setOfflineExpanded] = useState<boolean | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!addMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [addMenuOpen]);

  const showSearch = items.length >= 5 || query.length > 0;
  const filtered = filterUnifiedDeviceItems(items, query);
  const grouped = groupUnifiedDeviceItems(filtered);
  const isSearching = query.trim().length > 0;
  const hasAnyResult =
    grouped.attention.length +
      grouped.active.length +
      grouped.online.length +
      grouped.sshHosts.length +
      grouped.androidDevices.length +
      grouped.clouds.length +
      grouped.offline.length >
    0;

  const selfName = overview?.config.deviceName || t('statusDevices.thisDevice');
  const selfDotColor = !runtimeOnline
    ? '#ef4444'
    : permissionGap
      ? '#f59e0b'
      : '#10b981';

  const selfSubtitle = !runtimeOnline
    ? t('statusDevices.selfSummaryOffline')
    : permissionGap
      ? t('statusDevices.selfSummaryPermGap')
      : overview?.gateway.running
        ? t('statusDevices.selfSummaryGateway', { port: overview.gateway.port })
        : t('statusDevices.selfSummaryRunning', { count: harnessesCount });

  const offlineOpen =
    isSearching ||
    (offlineExpanded ?? grouped.offline.length < 4) ||
    grouped.offline.some((it) => it.key === selectedDeviceKey);

  const handleRowKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-status-row]'));
    const idx = rows.indexOf(e.target as HTMLElement);
    if (idx < 0) return;
    e.preventDefault();
    const next = rows[idx + (e.key === 'ArrowDown' ? 1 : -1)];
    next?.focus();
  };

  const renderDeviceRow = (item: UnifiedDeviceItem, showQuickActions = false) => {
    const active = activeTab === 'device' && selectedDeviceKey === item.key;
    const dotColor = item.attention
      ? '#ef4444'
      : item.online
        ? '#10b981'
        : 'var(--mo-fg-muted)';

    return (
      <div
        key={item.key}
        className={`group relative flex items-center rounded-xl transition-colors ${
          active ? '' : 'mo-hover'
        }`}
        style={{
          backgroundColor: active ? 'var(--mo-bg-elevated)' : 'transparent',
        }}
      >
        <button
          type="button"
          data-status-row=""
          data-testid={`status-device-row-${item.key}`}
          onClick={() => onSelectTab('device', item.key)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-2.5 py-2 text-left"
        >
          <span
            className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-lg"
            style={{
              backgroundColor: 'var(--mo-bg-canvas)',
              color: item.online ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
            }}
          >
            <ItemIcon item={item} />
            <span
              className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2"
              style={{
                backgroundColor: dotColor,
                ['--tw-ring-color' as string]: active
                  ? 'var(--mo-bg-elevated)'
                  : 'var(--mo-bg-surface)',
              }}
              aria-hidden="true"
            />
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="flex items-center gap-1.5">
              <span
                className="truncate text-[13px] font-medium"
                style={{
                  color: item.online ? 'var(--mo-fg-primary)' : 'var(--mo-fg-secondary)',
                }}
              >
                {item.name}
              </span>
              {item.badge && (
                <span
                  className="shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-medium"
                  style={{
                    backgroundColor: item.revoked
                      ? 'rgba(239,68,68,0.14)'
                      : 'var(--mo-pill-bg)',
                    color: item.revoked ? '#ef4444' : 'var(--mo-fg-muted)',
                  }}
                >
                  {item.badge}
                </span>
              )}
            </span>
            <span
              className="block truncate text-[11px]"
              style={{ color: 'var(--mo-fg-muted)' }}
            >
              {item.subtitle}
            </span>
          </span>
        </button>

        {showQuickActions && item.online && (
          <div className="flex shrink-0 items-center gap-0.5 pr-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenDesktop();
              }}
              className="mo-hover inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg"
              style={{ color: 'var(--mo-fg-secondary)' }}
              title={t('statusDevices.openDesktop')}
              aria-label={t('statusDevices.openDesktop')}
            >
              <Monitor className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenTerminal();
              }}
              className="mo-hover inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg"
              style={{ color: 'var(--mo-fg-secondary)' }}
              title={t('statusDevices.openTerminal')}
              aria-label={t('statusDevices.openTerminal')}
            >
              <Terminal className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {!item.online && !item.revoked && item.rawPeer?.macAddress && onWakePeer && (
          <div className="flex shrink-0 items-center pr-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onWakePeer(item.rawPeer!.macAddress!);
              }}
              className="mo-hover inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg"
              style={{ color: 'var(--mo-fg-secondary)' }}
              title={t('statusDevices.wakeWol')}
              aria-label={t('statusDevices.wakeWol')}
            >
              <Power className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderGroup = (
    label: string,
    list: UnifiedDeviceItem[],
    quickActions = false,
  ) => {
    if (list.length === 0) return null;
    return (
      <section className="mt-3">
        <div
          className="mb-1 flex items-center gap-1.5 px-2.5 text-[11px] font-medium"
          style={{ color: 'var(--mo-fg-muted)' }}
        >
          <span>{label}</span>
          <span className="tabular-nums opacity-70">{list.length}</span>
        </div>
        <div className="space-y-0.5">
          {list.map((it) => renderDeviceRow(it, quickActions))}
        </div>
      </section>
    );
  };

  const gatewayStatusText = overview?.gateway.running
    ? `:${overview.gateway.port}`
    : t('statusDevices.gatewayStopped');

  return (
    <aside
      onKeyDown={handleRowKeyDown}
      className="flex h-full min-h-0 flex-col border-r-0 md:border-r"
      style={{
        backgroundColor: 'var(--mo-bg-surface)',
        borderColor: 'var(--mo-border-default)',
      }}
    >
      {/* Header */}
      <div className="flex h-13 shrink-0 items-center justify-between gap-2 pl-3.5 pr-11 md:pr-3.5">
        <h2 className="truncate text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
          {t('statusDevices.title')}
        </h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="mo-hover inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg disabled:opacity-50"
            style={{ color: 'var(--mo-fg-secondary)' }}
            aria-label={t('common.refresh')}
            title={t('common.refresh')}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          <div className="relative" ref={addMenuRef}>
            <button
              type="button"
              onClick={() => setAddMenuOpen((v) => !v)}
              className="mo-hover inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg"
              style={{ color: 'var(--mo-fg-secondary)' }}
              aria-label={t('statusDevices.addLabel')}
              title={t('statusDevices.addLabel')}
            >
              <Plus className="h-4 w-4" />
            </button>

            {addMenuOpen && (
              <div className="mo-popover-panel absolute right-0 top-8 z-30 w-60 rounded-2xl p-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onSelectTab('network');
                  }}
                  className="mo-hover flex w-full cursor-pointer items-start gap-2.5 rounded-xl px-2.5 py-2 text-left"
                >
                  <Waypoints className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--mo-fg-secondary)' }} />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium">{t('statusDevices.addPairDevice')}</span>
                    <span className="block text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      {t('statusDevices.addPairDeviceDesc')}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onNavigateSection('ssh');
                  }}
                  className="mo-hover flex w-full cursor-pointer items-start gap-2.5 rounded-xl px-2.5 py-2 text-left"
                >
                  <Server className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--mo-fg-secondary)' }} />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium">{t('statusDevices.addSshHost')}</span>
                    <span className="block text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      {t('statusDevices.addSshHostDesc')}
                    </span>
                  </span>
                </button>
                <div className="my-1 border-t" style={{ borderColor: 'var(--mo-border-default)' }} />
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onNavigateSection('devices');
                  }}
                  className="mo-hover flex w-full cursor-pointer items-start gap-2.5 rounded-xl px-2.5 py-2 text-left"
                >
                  <Laptop className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--mo-fg-secondary)' }} />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium">{t('statusDevices.openFullPage')}</span>
                    <span className="block text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      {t('statusDevices.openFullPageDesc')}
                    </span>
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Optional search */}
      {showSearch && (
        <div className="px-2.5 pb-2">
          <div
            className="flex h-8 items-center gap-1.5 rounded-xl border px-2.5"
            style={{
              backgroundColor: 'var(--mo-bg-canvas)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--mo-fg-muted)' }} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
              placeholder={t('statusDevices.searchPlaceholder')}
              aria-label={t('statusDevices.searchPlaceholder')}
              className="min-w-0 flex-1 bg-transparent text-xs outline-none"
              style={{ color: 'var(--mo-fg-primary)' }}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="mo-hover inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full"
                style={{ color: 'var(--mo-fg-muted)' }}
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Update ready strip */}
      {updateAvailableVersion && (
        <button
          type="button"
          onClick={() => onSelectTab('updates')}
          className="mx-2.5 mb-2 flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-colors"
          style={{
            borderColor: 'rgba(59,130,246,0.35)',
            backgroundColor: 'rgba(59,130,246,0.1)',
            color: 'var(--mo-fg-primary)',
          }}
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-500" />
          <span className="min-w-0 flex-1 truncate font-medium">
            {t('statusDevices.updateAvailable', { version: updateAvailableVersion })}
          </span>
        </button>
      )}

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {/* This Device */}
        <button
          type="button"
          data-status-row=""
          data-testid="status-tab-this-device"
          onClick={() => onSelectTab('this-device')}
          className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
            activeTab === 'this-device' ? '' : 'mo-hover'
          }`}
          style={{
            backgroundColor: activeTab === 'this-device' ? 'var(--mo-bg-elevated)' : 'transparent',
          }}
        >
          <span
            className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
            style={{ backgroundColor: 'var(--mo-bg-canvas)', color: 'var(--mo-fg-primary)' }}
          >
            <Laptop className="h-4 w-4" />
            <span
              className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2"
              style={{
                backgroundColor: selfDotColor,
                ['--tw-ring-color' as string]:
                  activeTab === 'this-device' ? 'var(--mo-bg-elevated)' : 'var(--mo-bg-surface)',
              }}
              aria-hidden="true"
            />
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                {selfName}
              </span>
              <span
                className="shrink-0 rounded px-1 py-0.5 text-[9px] font-medium"
                style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
              >
                {t('statusDevices.thisDevice')}
              </span>
            </span>
            <span
              className="block truncate text-[11px]"
              style={{ color: !runtimeOnline ? '#ef4444' : 'var(--mo-fg-muted)' }}
            >
              {selfSubtitle}
            </span>
          </span>
        </button>

        {renderGroup(t('statusDevices.groupAttention'), grouped.attention)}
        {renderGroup(t('statusDevices.groupActive'), grouped.active, true)}
        {renderGroup(t('statusDevices.groupOnline'), grouped.online, true)}
        {renderGroup(t('statusDevices.groupSsh'), grouped.sshHosts)}
        {renderGroup(t('statusDevices.groupAndroid'), grouped.androidDevices)}
        {renderGroup(t('statusDevices.groupCloud'), grouped.clouds)}

        {grouped.offline.length > 0 && (
          <section className="mt-3">
            <button
              type="button"
              onClick={() => setOfflineExpanded(!offlineOpen)}
              disabled={isSearching}
              className="mo-hover mb-1 flex h-6 w-full cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium disabled:cursor-default"
              style={{ color: 'var(--mo-fg-muted)' }}
            >
              <span>{t('statusDevices.groupOffline')}</span>
              <span className="tabular-nums opacity-70">{grouped.offline.length}</span>
              {!isSearching && (
                <ChevronRight
                  className={`ml-auto h-3.5 w-3.5 transition-transform ${
                    offlineOpen ? 'rotate-90' : ''
                  }`}
                />
              )}
            </button>
            {offlineOpen && (
              <div className="space-y-0.5">
                {grouped.offline.map((it) => renderDeviceRow(it))}
              </div>
            )}
          </section>
        )}

        {isSearching && !hasAnyResult && (
          <div className="px-3 py-6 text-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('statusDevices.noMatches', { query: query.trim() })}
          </div>
        )}

        {!isSearching && loading && !overview && (
          <div className="mt-3 space-y-2 px-2.5" role="status" aria-label="Loading">
            {['w-3/4', 'w-2/3', 'w-1/2'].map((w) => (
              <div key={w} className="flex items-center gap-2.5 py-1.5">
                <span className="h-6 w-6 animate-pulse rounded-lg" style={{ backgroundColor: 'var(--mo-bg-elevated)' }} />
                <span className={`h-2.5 animate-pulse rounded-full ${w}`} style={{ backgroundColor: 'var(--mo-bg-elevated)' }} />
              </div>
            ))}
          </div>
        )}

        {!isSearching && !loading && !runtimeOnline && (
          <div
            className="mx-1 mt-3 flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-[11px]"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.1)',
              borderColor: 'rgba(245, 158, 11, 0.3)',
              color: 'var(--mo-fg-secondary)',
            }}
          >
            <span className="min-w-0 truncate">{t('statusDevices.staleBanner')}</span>
            <button
              type="button"
              onClick={onRefresh}
              className="shrink-0 cursor-pointer font-medium text-amber-600 hover:underline dark:text-amber-400"
            >
              {t('statusDevices.retry')}
            </button>
          </div>
        )}

        {!isSearching && items.length === 0 && (!loading || overview) && (
          <div className="px-3 py-5 text-center text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('statusDevices.noOtherDevices')}
          </div>
        )}
      </div>

      {/* Bottom Pinned Tabs */}
      <div
        className="shrink-0 space-y-0.5 border-t p-2"
        style={{ borderColor: 'var(--mo-border-default)' }}
      >
        <button
          type="button"
          data-status-row=""
          data-testid="status-tab-network"
          onClick={() => onSelectTab('network')}
          className={`flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[13px] font-medium transition-colors ${
            activeTab === 'network' ? '' : 'mo-hover'
          }`}
          style={{
            backgroundColor: activeTab === 'network' ? 'var(--mo-bg-elevated)' : 'transparent',
            color: activeTab === 'network' ? 'var(--mo-fg-primary)' : 'var(--mo-fg-secondary)',
          }}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Waypoints className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('statusDevices.network')}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums" style={{ color: 'var(--mo-fg-muted)' }}>
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor: overview?.gateway.running ? '#10b981' : 'var(--mo-fg-muted)',
              }}
            />
            {gatewayStatusText}
          </span>
        </button>

        <button
          type="button"
          data-status-row=""
          data-testid="status-tab-updates"
          onClick={() => onSelectTab('updates')}
          className={`flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[13px] font-medium transition-colors ${
            activeTab === 'updates' ? '' : 'mo-hover'
          }`}
          style={{
            backgroundColor: activeTab === 'updates' ? 'var(--mo-bg-elevated)' : 'transparent',
            color: activeTab === 'updates' ? 'var(--mo-fg-primary)' : 'var(--mo-fg-secondary)',
          }}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('statusDevices.updates')}</span>
          </span>
          <span className="shrink-0 font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
            v{appVersion}
          </span>
        </button>
      </div>
    </aside>
  );
}

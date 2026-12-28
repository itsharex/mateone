import { useEffect, useSyncExternalStore } from 'react';
import { CONNECTION_CHANGED_EVENT, getConnectionConfig } from '../../../lib/connection';
import type { SshHostAsset } from '../../ssh/sshTypes';
import type { AndroidDeviceDto } from '../../settings/SettingsComputerUseSection';
import { remoteAccessApi, type PairedPeerView, type RemoteOverview } from '../remoteAccessApi';

export type DeviceStatusTab = 'this-device' | 'device' | 'network' | 'updates';

export interface DeviceStatusModalState {
  open: boolean;
  tab: DeviceStatusTab;
  selectedDeviceKey: string | null;
  pane: 'list' | 'detail';
}

export type UnifiedDeviceKind = 'peer' | 'account' | 'ssh' | 'android' | 'cloud';

export interface AccountDeviceStatusView {
  id: string;
  deviceName: string;
  platform: string;
  appVersion: string;
  remoteControlEnabled: boolean;
  remoteDesktopEnabled: boolean;
  online: boolean;
  effectiveOnline?: boolean;
  busy?: boolean;
  lastSeenAt?: number;
  staleSeconds?: number;
}

export interface CloudComputerSummary {
  id: string;
  name: string;
  region: string;
  spec: string;
  status: string;
  endpointUrl: string | null;
}

export interface UnifiedDeviceItem {
  key: string;
  kind: UnifiedDeviceKind;
  name: string;
  subtitle: string;
  online: boolean;
  revoked?: boolean;
  attention?: boolean;
  active?: boolean;
  badge?: string;
  rawPeer?: PairedPeerView;
  rawAccount?: AccountDeviceStatusView;
  rawSsh?: SshHostAsset;
  rawAndroid?: AndroidDeviceDto;
  rawCloud?: CloudComputerSummary;
}

export interface GroupedUnifiedDevices {
  attention: UnifiedDeviceItem[];
  active: UnifiedDeviceItem[];
  online: UnifiedDeviceItem[];
  sshHosts: UnifiedDeviceItem[];
  androidDevices: UnifiedDeviceItem[];
  clouds: UnifiedDeviceItem[];
  offline: UnifiedDeviceItem[];
}

export interface LocalRuntimeHealthSnapshot {
  status: string;
  service?: string;
  active_sessions?: number;
  harnesses?: number;
}

export interface DeviceStatusSummary {
  runtimeOnline: boolean;
  harnessesCount: number;
  activeSessions: number;
  activeTerminalCount: number;
  activeControllers: string[];
  onlinePeersCount: number;
  totalPeersCount: number;
  gatewayRunning: boolean;
  tunnelRunning: boolean;
  overview: RemoteOverview | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

// ---------------------------------------------------------------------------
// 1. Modal State External Store
// ---------------------------------------------------------------------------

const INITIAL_MODAL_STATE: DeviceStatusModalState = {
  open: false,
  tab: 'this-device',
  selectedDeviceKey: null,
  pane: 'list',
};

let modalState: DeviceStatusModalState = { ...INITIAL_MODAL_STATE };
const modalListeners = new Set<() => void>();

function emitModal() {
  for (const l of modalListeners) l();
}

export function openDeviceStatusModal(opts?: {
  tab?: DeviceStatusTab;
  deviceKey?: string | null;
}): void {
  const tab = opts?.tab ?? 'this-device';
  const selectedDeviceKey = opts?.deviceKey ?? null;
  modalState = {
    open: true,
    tab,
    selectedDeviceKey,
    pane: opts?.deviceKey || (opts?.tab && opts.tab !== 'this-device') ? 'detail' : 'list',
  };
  emitModal();
}

export function closeDeviceStatusModal(): void {
  if (!modalState.open) return;
  modalState = { ...INITIAL_MODAL_STATE };
  emitModal();
}

export function selectDeviceStatusTab(
  tab: DeviceStatusTab,
  deviceKey?: string | null,
): void {
  modalState = {
    ...modalState,
    tab,
    selectedDeviceKey: tab === 'device' ? (deviceKey ?? modalState.selectedDeviceKey) : null,
    pane: 'detail',
  };
  emitModal();
}

export function setDeviceStatusPane(pane: 'list' | 'detail'): void {
  if (modalState.pane === pane) return;
  modalState = { ...modalState, pane };
  emitModal();
}

function subscribeModal(listener: () => void): () => void {
  modalListeners.add(listener);
  return () => {
    modalListeners.delete(listener);
  };
}

function getModalSnapshot(): DeviceStatusModalState {
  return modalState;
}

export function useDeviceStatusModalState(): DeviceStatusModalState {
  return useSyncExternalStore(subscribeModal, getModalSnapshot, getModalSnapshot);
}

// ---------------------------------------------------------------------------
// 2. Pure Unified Device Helpers
// ---------------------------------------------------------------------------

export function buildUnifiedDeviceItems(input: {
  peers?: readonly PairedPeerView[];
  accountDevices?: readonly AccountDeviceStatusView[];
  selfDeviceId?: string | null;
  selfDeviceName?: string | null;
  sshHosts?: readonly SshHostAsset[];
  androidDevices?: readonly AndroidDeviceDto[];
  clouds?: readonly CloudComputerSummary[];
}): UnifiedDeviceItem[] {
  const seenKeys = new Set<string>();
  const items: UnifiedDeviceItem[] = [];

  const pushUnique = (item: UnifiedDeviceItem) => {
    if (seenKeys.has(item.key)) return;
    seenKeys.add(item.key);
    items.push(item);
  };

  for (const peer of input.peers ?? []) {
    const isOnline = peer.online && !peer.revoked;
    const isActive = isOnline && (peer.activity === 'viewing' || peer.activity === 'executing');
    pushUnique({
      key: `peer:${peer.peerId}`,
      kind: 'peer',
      name: peer.deviceName || peer.remoteIp || peer.peerId,
      subtitle: [peer.platform, peer.remoteIp].filter(Boolean).join(' · '),
      online: isOnline,
      revoked: peer.revoked,
      attention: peer.revoked,
      active: isActive,
      badge: peer.revoked
        ? 'REVOKED'
        : isActive
          ? peer.activity!.toUpperCase()
          : peer.transport.toUpperCase(),
      rawPeer: peer,
    });
  }

  const selfIdNorm = input.selfDeviceId?.trim().toLowerCase() ?? '';
  const selfNameNorm = input.selfDeviceName?.trim().toLowerCase() ?? '';
  for (const dev of input.accountDevices ?? []) {
    const idNorm = dev.id.trim().toLowerCase();
    const nameNorm = dev.deviceName.trim().toLowerCase();
    if ((selfIdNorm && idNorm === selfIdNorm) || (selfNameNorm && nameNorm === selfNameNorm)) {
      continue;
    }
    const isOnline = typeof dev.effectiveOnline === 'boolean' ? dev.effectiveOnline : dev.online;
    pushUnique({
      key: `account:${dev.id}`,
      kind: 'account',
      name: dev.deviceName,
      subtitle: [dev.platform, dev.appVersion ? `v${dev.appVersion}` : null].filter(Boolean).join(' · '),
      online: isOnline,
      active: Boolean(isOnline && dev.busy),
      badge: dev.busy && isOnline ? 'BUSY' : dev.platform.toUpperCase(),
      rawAccount: dev,
    });
  }

  for (const host of input.sshHosts ?? []) {
    const isOnline = host.status === 'connected';
    const hasErr = host.status === 'error';
    pushUnique({
      key: `ssh:${host.id}`,
      kind: 'ssh',
      name: host.name || host.hostname,
      subtitle: `${host.username ? `${host.username}@` : ''}${host.hostname}:${host.port}`,
      online: isOnline,
      attention: hasErr,
      badge: host.group && host.group !== 'default' ? host.group : 'SSH',
      rawSsh: host,
    });
  }

  for (const dev of input.androidDevices ?? []) {
    const isOnline = dev.state === 'device';
    pushUnique({
      key: `android:${dev.serial}`,
      kind: 'android',
      name: dev.model || dev.product || dev.serial,
      subtitle: `${dev.serial} · ${dev.state}`,
      online: isOnline,
      attention: dev.state === 'unauthorized' || dev.state === 'offline',
      badge: 'ADB',
      rawAndroid: dev,
    });
  }

  for (const cloud of input.clouds ?? []) {
    const normalized = cloud.status.toLowerCase();
    const isOnline = normalized === 'running' || normalized === 'ready' || normalized === 'online';
    pushUnique({
      key: `cloud:${cloud.id}`,
      kind: 'cloud',
      name: cloud.name,
      subtitle: [cloud.region, cloud.spec].filter(Boolean).join(' · '),
      online: isOnline,
      badge: cloud.status.toUpperCase(),
      rawCloud: cloud,
    });
  }

  return items;
}

export function filterUnifiedDeviceItems(
  items: readonly UnifiedDeviceItem[],
  query: string,
): UnifiedDeviceItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  return items.filter(
    (item) =>
      item.name.toLowerCase().includes(q) ||
      item.subtitle.toLowerCase().includes(q) ||
      (item.badge ?? '').toLowerCase().includes(q),
  );
}

export function groupUnifiedDeviceItems(
  items: readonly UnifiedDeviceItem[],
): GroupedUnifiedDevices {
  const attention: UnifiedDeviceItem[] = [];
  const active: UnifiedDeviceItem[] = [];
  const online: UnifiedDeviceItem[] = [];
  const sshHosts: UnifiedDeviceItem[] = [];
  const androidDevices: UnifiedDeviceItem[] = [];
  const clouds: UnifiedDeviceItem[] = [];
  const offline: UnifiedDeviceItem[] = [];

  for (const item of items) {
    if (item.attention) {
      attention.push(item);
    } else if (item.active && item.online) {
      active.push(item);
    } else if (item.kind === 'peer' || item.kind === 'account') {
      if (item.online) online.push(item);
      else offline.push(item);
    } else if (item.kind === 'ssh') {
      sshHosts.push(item);
    } else if (item.kind === 'android') {
      androidDevices.push(item);
    } else if (item.kind === 'cloud') {
      clouds.push(item);
    }
  }

  const byName = (a: UnifiedDeviceItem, b: UnifiedDeviceItem) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  const byOnlineThenName = (a: UnifiedDeviceItem, b: UnifiedDeviceItem) =>
    Number(Boolean(b.active)) - Number(Boolean(a.active)) ||
    Number(b.online) - Number(a.online) ||
    byName(a, b);

  attention.sort(byName);
  active.sort(byName);
  online.sort(byName);
  sshHosts.sort(byOnlineThenName);
  androidDevices.sort(byOnlineThenName);
  clouds.sort(byOnlineThenName);
  offline.sort(byName);

  return { attention, active, online, sshHosts, androidDevices, clouds, offline };
}

export function diffNewPeerArrivals(
  peers: readonly PairedPeerView[],
  seenIds: ReadonlySet<string>,
): PairedPeerView[] {
  return peers.filter((p) => !p.revoked && p.online && !seenIds.has(p.peerId));
}

// ---------------------------------------------------------------------------
// 3. Shared Singleton Summary Polling Store
// ---------------------------------------------------------------------------

interface SummaryData {
  runtimeOnline: boolean;
  harnessesCount: number;
  activeSessions: number;
  activeTerminalCount: number;
  activeControllers: string[];
  onlinePeersCount: number;
  totalPeersCount: number;
  gatewayRunning: boolean;
  tunnelRunning: boolean;
  overview: RemoteOverview | null;
  loading: boolean;
}

const DEFAULT_SUMMARY_DATA: SummaryData = {
  runtimeOnline: false,
  harnessesCount: 0,
  activeSessions: 0,
  activeTerminalCount: 0,
  activeControllers: [],
  onlinePeersCount: 0,
  totalPeersCount: 0,
  gatewayRunning: false,
  tunnelRunning: false,
  overview: null,
  loading: true,
};

let summaryData: SummaryData = { ...DEFAULT_SUMMARY_DATA };
const summaryListeners = new Set<() => void>();
let pollTimer: number | null = null;
let subscriberCount = 0;
let inflightRefresh: Promise<void> | null = null;
let lifecycleBound = false;
let sseSource: EventSource | null = null;
let sseDebounceTimer: number | null = null;

function emitSummary() {
  for (const l of summaryListeners) l();
}

export async function refreshDeviceStatusSummary(): Promise<void> {
  if (inflightRefresh) return inflightRefresh;

  const task = (async () => {
    const base = getConnectionConfig().localRuntimeUrl.replace(/\/+$/, '');
    const [healthRes, overviewRes] = await Promise.allSettled([
      fetch(`${base}/health`).then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as LocalRuntimeHealthSnapshot;
      }),
      remoteAccessApi.overview(),
    ]);

    const health = healthRes.status === 'fulfilled' ? healthRes.value : null;
    const overview = overviewRes.status === 'fulfilled' ? overviewRes.value : null;
    const peers = overview?.peers ?? [];
    const onlinePeers = peers.filter((p) => p.online && !p.revoked);
    const activeControllers = onlinePeers
      .filter((p) => p.activity === 'viewing' || p.activity === 'executing')
      .map((p) => p.deviceName);

    summaryData = {
      runtimeOnline: health?.status === 'ok',
      harnessesCount: typeof health?.harnesses === 'number' ? health.harnesses : 0,
      activeSessions: typeof health?.active_sessions === 'number' ? health.active_sessions : 0,
      activeTerminalCount: overview?.activeTerminalCount ?? 0,
      activeControllers,
      onlinePeersCount: onlinePeers.length,
      totalPeersCount: peers.length,
      gatewayRunning: Boolean(overview?.gateway.running),
      tunnelRunning:
        overview?.tunnel.status === 'running' || overview?.tunnel.status === 'starting',
      overview,
      loading: false,
    };
    emitSummary();
  })().finally(() => {
    inflightRefresh = null;
  });

  inflightRefresh = task;
  return task;
}

function openSseStream() {
  closeSseStream();
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
  try {
    const base = getConnectionConfig().localRuntimeUrl.replace(/\/+$/, '');
    const es = new EventSource(`${base}/v1/remote/stream`);
    es.addEventListener('remote_update', () => {
      if (sseDebounceTimer !== null) return;
      sseDebounceTimer = window.setTimeout(() => {
        sseDebounceTimer = null;
        void refreshDeviceStatusSummary();
      }, 120);
    });
    sseSource = es;
  } catch {
    // fallback to 15s polling
  }
}

function closeSseStream() {
  if (sseDebounceTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(sseDebounceTimer);
    sseDebounceTimer = null;
  }
  if (sseSource) {
    sseSource.close();
    sseSource = null;
  }
}

function handleVisibilityOrConnectionChange(ev?: Event) {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
    void refreshDeviceStatusSummary();
    if (ev?.type === CONNECTION_CHANGED_EVENT || !sseSource) {
      openSseStream();
    }
  }
}

function startSummaryPolling() {
  if (pollTimer !== null || typeof window === 'undefined') return;
  void refreshDeviceStatusSummary();
  openSseStream();
  pollTimer = window.setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void refreshDeviceStatusSummary();
    }
  }, 15_000);
  if (!lifecycleBound) {
    lifecycleBound = true;
    document.addEventListener('visibilitychange', handleVisibilityOrConnectionChange);
    window.addEventListener(CONNECTION_CHANGED_EVENT, handleVisibilityOrConnectionChange);
  }
}

function stopSummaryPolling() {
  closeSseStream();
  if (pollTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  if (lifecycleBound && typeof window !== 'undefined') {
    lifecycleBound = false;
    document.removeEventListener('visibilitychange', handleVisibilityOrConnectionChange);
    window.removeEventListener(CONNECTION_CHANGED_EVENT, handleVisibilityOrConnectionChange);
  }
}

function subscribeSummary(listener: () => void): () => void {
  summaryListeners.add(listener);
  subscriberCount += 1;
  if (subscriberCount === 1) {
    startSummaryPolling();
  }
  return () => {
    summaryListeners.delete(listener);
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount === 0) {
      stopSummaryPolling();
    }
  };
}

function getSummarySnapshot(): SummaryData {
  return summaryData;
}

export function useDeviceStatusSummary(): DeviceStatusSummary {
  const snap = useSyncExternalStore(subscribeSummary, getSummarySnapshot, getSummarySnapshot);
  useEffect(() => {
    // Ensure a quick initial refresh if cached data is still in loading state
    if (snap.loading && subscriberCount > 0) {
      void refreshDeviceStatusSummary();
    }
  }, [snap.loading]);
  return {
    ...snap,
    refresh: refreshDeviceStatusSummary,
  };
}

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

export type UnifiedDeviceKind = 'peer' | 'ssh' | 'android' | 'cloud';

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
  badge?: string;
  rawPeer?: PairedPeerView;
  rawSsh?: SshHostAsset;
  rawAndroid?: AndroidDeviceDto;
  rawCloud?: CloudComputerSummary;
}

export interface GroupedUnifiedDevices {
  onlinePeers: UnifiedDeviceItem[];
  sshHosts: UnifiedDeviceItem[];
  androidDevices: UnifiedDeviceItem[];
  clouds: UnifiedDeviceItem[];
  offlinePeers: UnifiedDeviceItem[];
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
    pushUnique({
      key: `peer:${peer.peerId}`,
      kind: 'peer',
      name: peer.deviceName || peer.remoteIp || peer.peerId,
      subtitle: [peer.platform, peer.remoteIp].filter(Boolean).join(' · '),
      online: isOnline,
      revoked: peer.revoked,
      attention: peer.revoked,
      badge: peer.revoked ? 'REVOKED' : peer.transport.toUpperCase(),
      rawPeer: peer,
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
  const onlinePeers: UnifiedDeviceItem[] = [];
  const offlinePeers: UnifiedDeviceItem[] = [];
  const sshHosts: UnifiedDeviceItem[] = [];
  const androidDevices: UnifiedDeviceItem[] = [];
  const clouds: UnifiedDeviceItem[] = [];

  for (const item of items) {
    if (item.kind === 'peer') {
      if (item.online) onlinePeers.push(item);
      else offlinePeers.push(item);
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
    Number(b.online) - Number(a.online) || byName(a, b);

  onlinePeers.sort(byName);
  offlinePeers.sort((a, b) => Number(Boolean(a.revoked)) - Number(Boolean(b.revoked)) || byName(a, b));
  sshHosts.sort(byOnlineThenName);
  androidDevices.sort(byOnlineThenName);
  clouds.sort(byOnlineThenName);

  return { onlinePeers, sshHosts, androidDevices, clouds, offlinePeers };
}

// ---------------------------------------------------------------------------
// 3. Shared Singleton Summary Polling Store
// ---------------------------------------------------------------------------

interface SummaryData {
  runtimeOnline: boolean;
  harnessesCount: number;
  activeSessions: number;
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
    const onlinePeersCount = peers.filter((p) => p.online && !p.revoked).length;

    summaryData = {
      runtimeOnline: health?.status === 'ok',
      harnessesCount: typeof health?.harnesses === 'number' ? health.harnesses : 0,
      activeSessions: typeof health?.active_sessions === 'number' ? health.active_sessions : 0,
      onlinePeersCount,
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

function handleVisibilityOrConnectionChange() {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
    void refreshDeviceStatusSummary();
  }
}

function startSummaryPolling() {
  if (pollTimer !== null || typeof window === 'undefined') return;
  void refreshDeviceStatusSummary();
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

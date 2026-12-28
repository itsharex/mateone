import { getConnectionConfig } from '../../lib/connection';

export interface RemoteAccessConfig {
  deviceId: string;
  deviceName: string;
  remoteControlEnabled: boolean;
  remoteDesktopEnabled: boolean;
  remoteTerminalEnabled: boolean;
  remotePowerEnabled: boolean;
  remoteSshEnabled: boolean;
  gatewayEnabled: boolean;
  gatewayBindHost: string;
  gatewayPort: number;
  customPublicUrl: string | null;
  relayUrl: string | null;
  accessToken: string;
}

export interface LocalHardwareInfo {
  platform: string;
  osLabel: string;
  appVersion: string;
  hardwareModel: string | null;
  memoryGb: number | null;
  localNetworkAuthorized: boolean;
  lanIpv4s: string[];
  tailscaleIp: string | null;
  tailscaleDns: string | null;
  cloudflaredAvailable: boolean;
  sshdListening: boolean;
  localUsername: string;
}

export interface GatewayStatus {
  running: boolean;
  bindAddr: string | null;
  port: number;
  webDir: string | null;
}

export interface TunnelStatus {
  status: string;
  publicUrl: string | null;
  error: string | null;
  reverseSshCommand: string;
}

export interface UnattendedStartupStatus {
  installed: boolean;
  platform: string;
  mechanism: string;
  configPath: string;
  binaryPath: string;
}

export interface PairingCodeRecord {
  code: string;
  expiresAtMs: number;
  used: boolean;
}

export type PeerActivity = 'idle' | 'viewing' | 'executing';

export interface PairedPeerView {
  peerId: string;
  deviceName: string;
  platform: string;
  remoteIp: string;
  transport: string;
  createdAtMs: number;
  lastSeenAtMs: number;
  online: boolean;
  revoked: boolean;
  sshKeyInstalled: boolean;
  activity?: PeerActivity;
  activityAtMs?: number;
  macAddress?: string | null;
}

export interface RemotePresenceEvent {
  id: string;
  kind: string;
  peerId?: string | null;
  deviceName?: string | null;
  detail?: string | null;
  atMs: number;
}

export interface RemoteProbeResult {
  gatewayRttMs: number | null;
  relayReachable: boolean;
  relayRttMs: number | null;
  activeTerminalCount: number;
  probedAtMs: number;
}

export interface TrafficSummaryRow {
  transport: string;
  txBytes: number;
  rxBytes: number;
  totalBytes: number;
}

export interface AccessUrlsView {
  lanUrls: string[];
  tailscaleUrl: string | null;
  tunnelUrl: string | null;
  customPublicUrl: string | null;
}

export interface RemoteOverview {
  config: RemoteAccessConfig;
  hardware: LocalHardwareInfo;
  gateway: GatewayStatus;
  tunnel: TunnelStatus;
  unattended: UnattendedStartupStatus;
  pairCode: PairingCodeRecord;
  peers: PairedPeerView[];
  traffic: TrafficSummaryRow[];
  accessUrls: AccessUrlsView;
  activeTerminalCount?: number;
  recentEvents?: RemotePresenceEvent[];
}

export interface DesktopSnapshot {
  mimeType: string;
  base64Data: string;
  sizeBytes: number;
  capturedAtMs: number;
}

export interface PowerChallenge {
  challengeId: string;
  action: 'sleep' | 'restart' | 'shutdown';
  expiresAtMs: number;
}

export interface PowerExecuteResult {
  executed: boolean;
  dryRun: boolean;
  action: string;
  commandPreview: string;
  message: string;
}

function runtimeBase(): string {
  return getConnectionConfig().localRuntimeUrl.replace(/\/+$/, '');
}

async function remoteJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${runtimeBase()}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    let msg = raw || `HTTP ${res.status}`;
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { error?: string; message?: string };
        msg = parsed.message || parsed.error || msg;
      } catch {
        // keep plain text
      }
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export function remoteTerminalWsUrl(): string {
  return `${runtimeBase().replace(/^http/i, 'ws')}/v1/remote/terminal/ws`;
}

export const remoteAccessApi = {
  overview: () => remoteJson<RemoteOverview>('/v1/remote/overview'),
  updateConfig: (patch: Partial<{
    deviceName: string;
    remoteControlEnabled: boolean;
    remoteDesktopEnabled: boolean;
    remoteTerminalEnabled: boolean;
    remotePowerEnabled: boolean;
    remoteSshEnabled: boolean;
    gatewayPort: number;
    gatewayBindHost: string;
    customPublicUrl: string;
    relayUrl: string;
  }>) =>
    remoteJson<RemoteOverview>('/v1/remote/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  startGateway: (port?: number) =>
    remoteJson<RemoteOverview>('/v1/remote/gateway/start', {
      method: 'POST',
      body: JSON.stringify(port ? { port } : {}),
    }),
  stopGateway: () =>
    remoteJson<RemoteOverview>('/v1/remote/gateway/stop', { method: 'POST' }),
  issuePairCode: () =>
    remoteJson<PairingCodeRecord>('/v1/remote/pair-code', { method: 'POST' }),
  rotateToken: () =>
    remoteJson<{ accessToken: string }>('/v1/remote/token/rotate', { method: 'POST' }),
  disconnectPeer: (peerId: string) =>
    remoteJson<{ disconnected: boolean; peer?: PairedPeerView }>(
      `/v1/remote/peers/${encodeURIComponent(peerId)}/disconnect`,
      { method: 'POST' },
    ),
  renamePeer: (peerId: string, deviceName: string) =>
    remoteJson<{ peer: PairedPeerView }>(
      `/v1/remote/peers/${encodeURIComponent(peerId)}`,
      { method: 'PATCH', body: JSON.stringify({ deviceName }) },
    ),
  updatePeer: (peerId: string, patch: { deviceName?: string; macAddress?: string }) =>
    remoteJson<{ peer: PairedPeerView }>(
      `/v1/remote/peers/${encodeURIComponent(peerId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    ),
  deletePeer: (peerId: string) =>
    remoteJson<{ deleted: boolean }>(
      `/v1/remote/peers/${encodeURIComponent(peerId)}`,
      { method: 'DELETE' },
    ),
  revokePeer: (peerId: string) =>
    remoteJson<{ revoked: boolean }>(`/v1/remote/peers/${encodeURIComponent(peerId)}/revoke`, {
      method: 'POST',
    }),
  events: () =>
    remoteJson<{ events: RemotePresenceEvent[] }>('/v1/remote/events'),
  probe: () => remoteJson<RemoteProbeResult>('/v1/remote/probe'),
  disconnectAll: () =>
    remoteJson<{ disconnected: number }>('/v1/remote/disconnect-all', { method: 'POST' }),
  setUnattended: (enabled: boolean, gatewayPort?: number) =>
    remoteJson<UnattendedStartupStatus>('/v1/remote/unattended', {
      method: 'POST',
      body: JSON.stringify({ enabled, gatewayPort }),
    }),
  startTunnel: () =>
    remoteJson<TunnelStatus>('/v1/remote/tunnel/start', { method: 'POST' }),
  stopTunnel: () =>
    remoteJson<TunnelStatus>('/v1/remote/tunnel/stop', { method: 'POST' }),
  traffic: (window: '5m' | '1h' | '24h') =>
    remoteJson<{ window: string; rows: TrafficSummaryRow[] }>(
      `/v1/remote/traffic?window=${encodeURIComponent(window)}`,
    ),
  desktopSnapshot: () => remoteJson<DesktopSnapshot>('/v1/remote/desktop/snapshot'),
  powerChallenge: (action: 'sleep' | 'restart' | 'shutdown') =>
    remoteJson<PowerChallenge>('/v1/remote/power/challenge', {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  powerExecute: (challengeId: string, action: 'sleep' | 'restart' | 'shutdown', dryRun = false) =>
    remoteJson<PowerExecuteResult>('/v1/remote/power/execute', {
      method: 'POST',
      body: JSON.stringify({ challengeId, action, dryRun }),
    }),
  sendWol: (macAddress: string, broadcastAddr?: string) =>
    remoteJson<{ sent: boolean; target: string }>('/v1/remote/wol', {
      method: 'POST',
      body: JSON.stringify({ macAddress, broadcastAddr }),
    }),
  authorizeSshKey: (peerId: string, publicKey: string) =>
    remoteJson<{ authorized: boolean; peerId: string }>('/v1/remote/ssh/authorize-key', {
      method: 'POST',
      body: JSON.stringify({ peerId, publicKey }),
    }),
  revokeSshKey: (peerId: string) =>
    remoteJson<{ removed: boolean; peerId: string }>(
      `/v1/remote/ssh/authorize-key/${encodeURIComponent(peerId)}`,
      { method: 'DELETE' },
    ),
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

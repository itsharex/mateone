import { describe, expect, it, beforeEach } from 'vitest';
import type { SshHostAsset } from '../../../ssh/sshTypes';
import type { PairedPeerView } from '../../remoteAccessApi';
import {
  buildUnifiedDeviceItems,
  closeDeviceStatusModal,
  filterUnifiedDeviceItems,
  groupUnifiedDeviceItems,
  openDeviceStatusModal,
  selectDeviceStatusTab,
  setDeviceStatusPane,
  useDeviceStatusModalState,
} from '../deviceStatusStore';

// Minimal snapshot reader outside React for store lifecycle tests
function readModalState() {
  let state: ReturnType<typeof useDeviceStatusModalState> | undefined;
  // Re-trigger via exported actions directly isn't readable without hook; test through a small helper
  return state;
}

describe('deviceStatusStore pure aggregation & filtering', () => {
  const samplePeers: PairedPeerView[] = [
    {
      peerId: 'p-online',
      deviceName: 'iPhone 16 Pro',
      platform: 'iOS',
      remoteIp: '192.168.1.42',
      transport: 'lan',
      createdAtMs: 1_700_000_000_000,
      lastSeenAtMs: 1_700_000_100_000,
      online: true,
      revoked: false,
      sshKeyInstalled: false,
    },
    {
      peerId: 'p-offline',
      deviceName: 'Office Mac mini',
      platform: 'macOS',
      remoteIp: '100.64.0.9',
      transport: 'relay',
      createdAtMs: 1_700_000_000_000,
      lastSeenAtMs: 1_700_000_050_000,
      online: false,
      revoked: false,
      sshKeyInstalled: true,
    },
    {
      peerId: 'p-revoked',
      deviceName: 'Old Tablet',
      platform: 'Android',
      remoteIp: '192.168.1.99',
      transport: 'lan',
      createdAtMs: 1_700_000_000_000,
      lastSeenAtMs: 1_700_000_010_000,
      online: true,
      revoked: true,
      sshKeyInstalled: false,
    },
  ];

  const sampleSsh: SshHostAsset[] = [
    {
      id: 'ssh-1',
      name: 'prod-web-01',
      group: 'production',
      tags: ['web'],
      hostname: '10.0.0.10',
      port: 22,
      username: 'deploy',
      authMethod: 'private-key',
      hasPasswordSecret: false,
      hasPrivateKeySecret: false,
      hasPassphraseSecret: false,
      portForwards: [],
      keepaliveSecs: 30,
      connectTimeoutSecs: 10,
      strictHostKey: true,
      envVars: {},
      notes: '',
      status: 'connected',
      createdAtMs: 1,
      updatedAtMs: 1,
    },
  ];

  beforeEach(() => {
    closeDeviceStatusModal();
    void readModalState;
  });

  it('builds deduplicated unified device items across peers, ssh, android, and cloud', () => {
    const items = buildUnifiedDeviceItems({
      peers: [...samplePeers, samplePeers[0]],
      sshHosts: sampleSsh,
      androidDevices: [{ serial: 'EMULATOR-5554', state: 'device', model: 'Pixel 9' }],
      clouds: [{ id: 'c-1', name: 'Cloud Box', region: 'ap-east', spec: '4C8G', status: 'running', endpointUrl: null }],
    });

    expect(items).toHaveLength(6);
    const revoked = items.find((i) => i.key === 'peer:p-revoked');
    expect(revoked?.online).toBe(false);
    expect(revoked?.revoked).toBe(true);
    expect(revoked?.badge).toBe('REVOKED');
    expect(revoked?.attention).toBe(true);

    const android = items.find((i) => i.key === 'android:EMULATOR-5554');
    expect(android?.online).toBe(true);
    expect(android?.name).toBe('Pixel 9');
  });

  it('groups items cleanly with revoked peers ordered after normal offline peers', () => {
    const items = buildUnifiedDeviceItems({
      peers: samplePeers,
      sshHosts: sampleSsh,
      androidDevices: [{ serial: 'EMU-1', state: 'unauthorized', model: 'Phone X' }],
      clouds: [{ id: 'c-1', name: 'Dev Cloud', region: 'us-west', spec: '2C4G', status: 'stopped', endpointUrl: null }],
    });

    const grouped = groupUnifiedDeviceItems(items);
    expect(grouped.onlinePeers.map((i) => i.key)).toEqual(['peer:p-online']);
    expect(grouped.offlinePeers.map((i) => i.key)).toEqual(['peer:p-offline', 'peer:p-revoked']);
    expect(grouped.sshHosts.map((i) => i.key)).toEqual(['ssh:ssh-1']);
    expect(grouped.androidDevices.map((i) => i.key)).toEqual(['android:EMU-1']);
    expect(grouped.androidDevices[0].attention).toBe(true);
    expect(grouped.clouds.map((i) => i.key)).toEqual(['cloud:c-1']);
    expect(grouped.clouds[0].online).toBe(false);
  });

  it('filters case-insensitively across name, subtitle, and badge', () => {
    const items = buildUnifiedDeviceItems({ peers: samplePeers, sshHosts: sampleSsh });
    expect(filterUnifiedDeviceItems(items, '').length).toBe(4);
    expect(filterUnifiedDeviceItems(items, 'iphone').map((i) => i.key)).toEqual(['peer:p-online']);
    expect(filterUnifiedDeviceItems(items, '10.0.0.10').map((i) => i.key)).toEqual(['ssh:ssh-1']);
    expect(filterUnifiedDeviceItems(items, 'production').map((i) => i.key)).toEqual(['ssh:ssh-1']);
    expect(filterUnifiedDeviceItems(items, 'revoked').map((i) => i.key)).toEqual(['peer:p-revoked']);
  });

  it('handles modal state transitions without throwing', () => {
    expect(() => {
      openDeviceStatusModal({ tab: 'this-device' });
      selectDeviceStatusTab('network');
      setDeviceStatusPane('list');
      selectDeviceStatusTab('device', 'peer:p-online');
      closeDeviceStatusModal();
    }).not.toThrow();
  });
});

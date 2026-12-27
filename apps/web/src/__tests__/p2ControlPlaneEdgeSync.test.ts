import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOOTSTRAP_UPDATED_EVENT,
  HARNESS_CAPABILITIES_UPDATED_EVENT,
  getCachedClientBootstrap,
  getCachedHarnessCapabilities,
  pollAndExecuteDeviceCommands,
  setActiveDeviceId,
  syncClientBootstrapIfNeeded,
  syncHarnessCapabilitiesIfNeeded,
  type ClientBootstrapBundle,
  type EffectiveHarnessCapabilityBundle,
} from '../lib/harnessControlSync';
import { getStoredRefreshToken, getStoredToken, logoutSession } from '../lib/api';
import { startEnterpriseEventStream } from '../lib/enterpriseEventStream';

function makeLocalStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
  };
}

describe('P2 Control-Plane to Edge Sync Integration', () => {
  const origStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;
  const origWindow = globalThis.window;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: makeLocalStorage() });
    const target = new EventTarget();
    const fakeWindow = {
      location: { origin: 'http://127.0.0.1:5173' },
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      dispatchEvent: target.dispatchEvent.bind(target),
      setTimeout: ((...args: Parameters<typeof globalThis.setTimeout>) => globalThis.setTimeout(...args)) as typeof window.setTimeout,
      clearTimeout: ((id: ReturnType<typeof globalThis.setTimeout>) => globalThis.clearTimeout(id)) as typeof window.clearTimeout,
    } as unknown as Window;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });

    localStorage.setItem('mateone.accessToken', 'tok-edge-sync');
    localStorage.setItem('mateone.refreshToken', 'rt-edge-sync');
    localStorage.setItem(
      'mateone.connection.v1',
      JSON.stringify({
        mode: 'hybrid',
        backendUrl: 'https://cloud.mate.vip',
        localRuntimeUrl: 'http://127.0.0.1:8082',
        localBridgeUrl: 'http://127.0.0.1:8081',
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: origStorage });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: origFetch });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow });
  });

  it('caches client bootstrap bundle with ETag and handles 304 Not Modified', async () => {
    const sampleBundle: ClientBootstrapBundle = {
      configVersion: 'v1-abcd1234',
      etag: '"abcd1234"',
      gatewayBaseUrl: 'https://cloud.mate.vip/v1',
      supportedProtocols: ['openai-chat', 'openai-responses', 'anthropic'],
      wallet: { planTier: 'pro', balanceUsdMicros: 5000000, totalSpentUsdMicros: 0 },
      models: [],
      governance: {
        organizationName: 'Acme',
        policyVersion: 1,
        updatedAtMs: 1000,
        autopilot: {
          enabled: true,
          mode: 'balanced',
          monthlyBudgetUsd: 100,
          budgetWarningPct: 80,
          budgetHardAction: 'downgrade',
          preferLocalForSimple: true,
          privacyPinLocal: true,
          semanticCacheEnabled: true,
          baselineModel: 'gpt-5.4',
        },
        dlp: {
          enabled: true,
          action: 'redact',
          reversibleRedaction: true,
          strictLocalOnly: false,
          exemptLocalUpstreams: true,
          detectApiKeys: true,
          detectPrivateKeys: true,
          detectCredentialsAndJwts: true,
          detectPrivateIps: true,
          detectPii: true,
          customTerms: [],
        },
      },
      generatedAtMs: 1000,
    };

    const seenIfNoneMatch: Array<string | null> = [];
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/v1/client/bootstrap')) {
        const headers = new Headers(init?.headers);
        const inm = headers.get('If-None-Match');
        seenIfNoneMatch.push(inm);
        if (inm === '"abcd1234"') {
          return new Response(null, { status: 304, headers: { ETag: '"abcd1234"' } });
        }
        return new Response(
          JSON.stringify({ success: true, code: 'OK', message: 'OK', data: sampleBundle, timestamp: 1000 }),
          { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"abcd1234"' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: mockFetch });

    const events: ClientBootstrapBundle[] = [];
    const onBoot = (ev: Event) => events.push((ev as CustomEvent<ClientBootstrapBundle>).detail);
    window.addEventListener(BOOTSTRAP_UPDATED_EVENT, onBoot);

    const first = await syncClientBootstrapIfNeeded('tenant-1');
    const second = await syncClientBootstrapIfNeeded('tenant-1');
    window.removeEventListener(BOOTSTRAP_UPDATED_EVENT, onBoot);

    expect(first.changed).toBe(true);
    expect(second.changed).toBe(false);
    expect(seenIfNoneMatch).toEqual([null, '"abcd1234"']);
    expect(events).toHaveLength(1);
    expect(getCachedClientBootstrap()?.configVersion).toBe('v1-abcd1234');
  });

  it('syncs harness capabilities to local Rust runtime and reports sync-ack', async () => {
    const sampleHarness: EffectiveHarnessCapabilityBundle = {
      tenantId: 'tenant-1',
      effectiveRole: 'MEMBER',
      requestedHarness: null,
      sourceBundleId: 'hcb_1',
      bundleName: 'Corp Bundle',
      bundleVersion: 2,
      effectiveVersion: 'hb-v2-deadbeef',
      etag: '"deadbeef"',
      defaultHarness: 'claude-code',
      allowedHarnesses: ['claude-code', 'codex'],
      blockedHarnesses: ['aider'],
      defaultModelByHarness: { 'claude-code': 'claude-sonnet-4-6' },
      toolPolicy: {
        workspaceAllowlist: ['/workspace'],
        pathDenylist: ['.env'],
        commandDenylist: ['rm -rf /'],
        egressDomainAllowlist: ['api.anthropic.com'],
        requireApprovalTools: ['git_push'],
      },
      systemRules: [],
      skills: [{ slug: 'sec-rule', name: 'Sec Rule', summary: 's', contentMarkdown: '# Sec', mandatory: true }],
      managedMcpServers: [{ id: 'm1', name: 'GitHub', transport: 'stdio', endpointOrCommand: 'npx mcp', required: true, allowedHarnesses: [] }],
      maxStepsPerTurn: 20,
      turnTimeoutSeconds: 120,
      approvalMode: 'strict',
      updatedAtMs: 2000,
    };

    const calls: string[] = [];
    let ackBody: Record<string, unknown> | null = null;
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      calls.push(`${init?.method ?? 'GET'} ${urlStr}`);
      if (urlStr.includes('/api/v1/harness/capabilities')) {
        return new Response(
          JSON.stringify({ success: true, code: 'OK', message: 'OK', data: sampleHarness, timestamp: 2000 }),
          { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"deadbeef"' } },
        );
      }
      if (urlStr.includes('/v1/harness/capabilities/apply')) {
        return new Response(JSON.stringify({ applied: true, policyUpdated: true, syncedSkillsCount: 1 }), { status: 200 });
      }
      if (urlStr.includes('/api/v1/harness/devices/dev_1/sync-ack')) {
        ackBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(JSON.stringify({ success: true, code: 'OK', message: 'OK', data: {}, timestamp: 2000 }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: mockFetch });

    const seen: EffectiveHarnessCapabilityBundle[] = [];
    const onCap = (ev: Event) => seen.push((ev as CustomEvent<EffectiveHarnessCapabilityBundle>).detail);
    window.addEventListener(HARNESS_CAPABILITIES_UPDATED_EVENT, onCap);

    const res = await syncHarnessCapabilitiesIfNeeded({ tenantId: 'tenant-1', deviceId: 'dev_1' });
    window.removeEventListener(HARNESS_CAPABILITIES_UPDATED_EVENT, onCap);

    expect(res.changed).toBe(true);
    expect(res.runtimeApplied).toBe(true);
    expect(seen).toHaveLength(1);
    expect(getCachedHarnessCapabilities()?.effectiveVersion).toBe('hb-v2-deadbeef');
    expect(calls.some((c) => c.includes('POST http://127.0.0.1:8082/v1/harness/capabilities/apply'))).toBe(true);
    expect(ackBody).toMatchObject({
      appliedBundleVersion: 'hb-v2-deadbeef',
      appliedBundleEtag: '"deadbeef"',
      syncStatus: 'synced',
      installedSkills: ['sec-rule'],
      installedMcpServers: ['m1'],
    });
  });

  it('polls pending device commands, executes sync_bundle, and sends ack', async () => {
    setActiveDeviceId('dev_99');
    let ackStatus: string | null = null;
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('/commands/pending')) {
        return new Response(
          JSON.stringify({
            success: true,
            code: 'OK',
            message: 'OK',
            data: [
              {
                id: 'dcmd_1',
                deviceId: 'dev_99',
                accountId: 'acc_1',
                tenantId: 't_1',
                commandType: 'sync_bundle',
                payloadJson: '{}',
                status: 'pending',
                createdAt: 1,
                expiresAt: Date.now() + 60_000,
              },
            ],
            timestamp: 1,
          }),
          { status: 200 },
        );
      }
      if (urlStr.includes('/api/v1/harness/capabilities')) {
        return new Response(null, { status: 304 });
      }
      if (urlStr.includes('/commands/dcmd_1/ack')) {
        ackStatus = (JSON.parse(String(init?.body ?? '{}')) as { status: string }).status;
        return new Response(JSON.stringify({ success: true, code: 'OK', message: 'OK', data: {}, timestamp: 1 }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: mockFetch });

    const count = await pollAndExecuteDeviceCommands();
    expect(count).toBe(1);
    expect(ackStatus).toBe('completed');
  });

  it('calls POST /api/v1/auth/logout and clears local tokens on logoutSession', async () => {
    let logoutBody: Record<string, unknown> | null = null;
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes('/api/v1/auth/logout')) {
        logoutBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: mockFetch });

    await logoutSession(true);
    expect(logoutBody).toEqual({ refreshToken: 'rt-edge-sync', allSessions: true });
    expect(getStoredToken()).toBeNull();
    expect(getStoredRefreshToken()).toBeNull();
  });

  it('sends Last-Event-ID on SSE reconnect and triggers harness sync on bundle updates', async () => {
    vi.useFakeTimers();
    try {
      const encoder = new TextEncoder();
      const sseHeaders: Array<string | null> = [];
      let streamCount = 0;
      let triggeredHarnessSync = false;

      const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/v1/events/stream')) {
          streamCount += 1;
          sseHeaders.push(new Headers(init?.headers).get('Last-Event-ID'));
          const payload =
            streamCount === 1
              ? 'id: evt_10\nevent: enterprise.harness.bundle.updated\ndata: {"id":"evt_10","payloadJson":"{\\"tenantId\\":\\"t1\\"}","timestamp":1}\n\n'
              : '';
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              if (payload) controller.enqueue(encoder.encode(payload));
              controller.close();
            },
          });
          return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
        }
        if (urlStr.includes('/api/v1/harness/capabilities')) {
          triggeredHarnessSync = true;
          return new Response(null, { status: 304 });
        }
        return new Response('{}', { status: 200 });
      });
      Object.defineProperty(globalThis, 'fetch', { configurable: true, value: mockFetch });

      const stop = startEnterpriseEventStream();
      await vi.advanceTimersByTimeAsync(100);
      await vi.advanceTimersByTimeAsync(1600);
      stop();

      expect(sseHeaders[0]).toBeNull();
      expect(sseHeaders[1]).toBe('evt_10');
      expect(triggeredHarnessSync).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

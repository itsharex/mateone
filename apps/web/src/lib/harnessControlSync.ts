import {
  apiRequest,
  clearStoredAuthTokens,
  getStoredToken,
  type ApiEnvelope,
} from './api';
import { getConnectionConfig, resolveBackendUrl } from './connection';
import { costAutopilotApi, type AutopilotMode, type BudgetHardAction } from './costAutopilot';
import { dlpGuardApi, type DlpAction } from './dlpGuard';
import { shouldUseLocalWorkspaceStore } from './localWorkspaceStore';

const BOOTSTRAP_KEY = 'mateone.clientBootstrap.v1';
const BOOTSTRAP_ETAG_KEY = 'mateone.clientBootstrapEtag.v1';
const HARNESS_BUNDLE_KEY = 'mateone.harnessBundle.v1';
const HARNESS_ETAG_KEY = 'mateone.harnessBundleEtag.v1';
const ACTIVE_DEVICE_ID_KEY = 'mateone.activeDeviceId.v1';

export const BOOTSTRAP_UPDATED_EVENT = 'mateone:bootstrap-updated';
export const HARNESS_CAPABILITIES_UPDATED_EVENT = 'mateone:harness-capabilities-updated';
export const DEVICE_COMMAND_EVENT = 'mateone:device-command';

export interface AccessibleCloudModelView {
  modelId: string;
  displayName: string;
  vendor: string;
  protocolType: string;
  contextWindow: number;
  supportsThinking: boolean;
  supportsVision: boolean;
  inputCostPerMtokMicros: number;
  outputCostPerMtokMicros: number;
  priceMultiplierBps: number;
  rpmLimit: number;
  dailyTokenLimit: number;
  fallbackModelId: string | null;
  routingStrategy: string;
  healthyChannels: number;
  totalChannels: number;
  sortOrder: number;
}

export interface HarnessBootstrapSummary {
  effectiveVersion: string;
  etag: string;
  defaultHarness: string | null;
  allowedHarnesses: string[];
  blockedHarnesses: string[];
  approvalMode: string;
  maxStepsPerTurn: number;
  turnTimeoutSeconds: number;
  deliveredSkillsCount: number;
  managedMcpServersCount: number;
}

export interface ClientBootstrapBundle {
  configVersion: string;
  etag: string;
  gatewayBaseUrl: string;
  supportedProtocols: string[];
  wallet: {
    planTier: string;
    balanceUsdMicros: number;
    totalSpentUsdMicros: number;
  };
  models: AccessibleCloudModelView[];
  governance: {
    organizationName: string;
    policyVersion: number;
    updatedAtMs: number;
    autopilot: {
      enabled: boolean;
      mode: AutopilotMode;
      monthlyBudgetUsd: number;
      budgetWarningPct: number;
      budgetHardAction: BudgetHardAction;
      preferLocalForSimple: boolean;
      privacyPinLocal: boolean;
      semanticCacheEnabled: boolean;
      baselineModel: string;
    };
    dlp: {
      enabled: boolean;
      action: DlpAction;
      reversibleRedaction: boolean;
      strictLocalOnly: boolean;
      exemptLocalUpstreams: boolean;
      detectApiKeys: boolean;
      detectPrivateKeys: boolean;
      detectCredentialsAndJwts: boolean;
      detectPrivateIps: boolean;
      detectPii: boolean;
      customTerms: string[];
    };
  };
  harness?: HarnessBootstrapSummary | null;
  generatedAtMs: number;
}

export interface HarnessToolPolicySpec {
  workspaceAllowlist: string[];
  pathDenylist: string[];
  commandDenylist: string[];
  egressDomainAllowlist: string[];
  requireApprovalTools: string[];
}

export interface HarnessSystemRuleSpec {
  id: string;
  title: string;
  content: string;
  mandatory: boolean;
  appliesToHarnesses: string[];
}

export interface HarnessDeliveredSkill {
  slug: string;
  name: string;
  summary: string;
  contentMarkdown: string;
  mandatory: boolean;
}

export interface HarnessManagedMcpServerSpec {
  id: string;
  name: string;
  transport: string;
  endpointOrCommand: string;
  required: boolean;
  allowedHarnesses: string[];
}

export interface EffectiveHarnessCapabilityBundle {
  tenantId: string;
  effectiveRole: string;
  requestedHarness: string | null;
  sourceBundleId: string;
  bundleName: string;
  bundleVersion: number;
  effectiveVersion: string;
  etag: string;
  defaultHarness: string | null;
  allowedHarnesses: string[];
  blockedHarnesses: string[];
  defaultModelByHarness: Record<string, string>;
  toolPolicy: HarnessToolPolicySpec;
  systemRules: HarnessSystemRuleSpec[];
  skills: HarnessDeliveredSkill[];
  managedMcpServers: HarnessManagedMcpServerSpec[];
  maxStepsPerTurn: number;
  turnTimeoutSeconds: number;
  approvalMode: string;
  updatedAtMs: number;
}

export interface DeviceControlCommand {
  id: string;
  deviceId: string;
  accountId: string;
  tenantId: string;
  commandType: string;
  payloadJson: string;
  status: string;
  createdAt: number;
  expiresAt: number;
}

function safeReadStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteStorage(key: string, value: string | null): void {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage errors
  }
}

function dispatchWindowEvent<T>(name: string, detail: T): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<T>(name, { detail }));
  }
}

function runtimeBaseUrl(): string {
  return (getConnectionConfig().localRuntimeUrl || 'http://127.0.0.1:8082').replace(/\/+$/, '');
}

export function getActiveDeviceId(): string | null {
  const id = safeReadStorage(ACTIVE_DEVICE_ID_KEY);
  return id && id.trim() ? id.trim() : null;
}

export function setActiveDeviceId(deviceId: string | null): void {
  safeWriteStorage(ACTIVE_DEVICE_ID_KEY, deviceId && deviceId.trim() ? deviceId.trim() : null);
}

export function getCachedClientBootstrap(): ClientBootstrapBundle | null {
  const raw = safeReadStorage(BOOTSTRAP_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ClientBootstrapBundle;
  } catch {
    return null;
  }
}

export function getCachedHarnessCapabilities(): EffectiveHarnessCapabilityBundle | null {
  const raw = safeReadStorage(HARNESS_BUNDLE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as EffectiveHarnessCapabilityBundle;
  } catch {
    return null;
  }
}

async function applyBundleToLocalRuntime(
  bundle: EffectiveHarnessCapabilityBundle,
): Promise<{ applied: boolean; error: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${runtimeBaseUrl()}/v1/harness/capabilities/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bundle),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { applied: false, error: `HTTP ${res.status}` };
    }
    return { applied: true, error: null };
  } catch (err) {
    return {
      applied: false,
      error: err instanceof Error ? err.message : 'Local runtime unreachable',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function syncClientBootstrapIfNeeded(
  tenantId?: string,
  force = false,
): Promise<{ changed: boolean; bundle: ClientBootstrapBundle | null }> {
  if (shouldUseLocalWorkspaceStore() || !getStoredToken()) {
    return { changed: false, bundle: getCachedClientBootstrap() };
  }
  const scopeKey = tenantId?.trim() || 'org-default';
  const etagKey = `${BOOTSTRAP_ETAG_KEY}:${scopeKey}`;
  const cachedEtag = force ? null : safeReadStorage(etagKey);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${getStoredToken()}`,
  };
  if (tenantId?.trim()) {
    headers['X-Tenant-Id'] = tenantId.trim();
  }
  if (cachedEtag) {
    headers['If-None-Match'] = cachedEtag;
  }

  try {
    const res = await fetch(resolveBackendUrl('/api/v1/client/bootstrap'), {
      method: 'GET',
      headers,
    });
    if (res.status === 304) {
      return { changed: false, bundle: getCachedClientBootstrap() };
    }
    if (!res.ok) {
      return { changed: false, bundle: getCachedClientBootstrap() };
    }
    const envelope = (await res.json()) as ApiEnvelope<ClientBootstrapBundle>;
    if (!envelope.success || !envelope.data) {
      return { changed: false, bundle: getCachedClientBootstrap() };
    }
    const bundle = envelope.data;
    const etag = res.headers.get('ETag') || bundle.etag;
    safeWriteStorage(BOOTSTRAP_KEY, JSON.stringify(bundle));
    if (etag) {
      safeWriteStorage(etagKey, etag);
    }

    if (bundle.governance) {
      await Promise.allSettled([
        costAutopilotApi.updateConfig({
          ...bundle.governance.autopilot,
          enterprisePolicySource: bundle.governance.organizationName,
          enterprisePolicySyncedAtMs: Date.now(),
        }),
        dlpGuardApi.updateConfig({ ...bundle.governance.dlp }),
      ]);
    }

    dispatchWindowEvent(BOOTSTRAP_UPDATED_EVENT, bundle);
    return { changed: true, bundle };
  } catch {
    return { changed: false, bundle: getCachedClientBootstrap() };
  }
}

export async function syncHarnessCapabilitiesIfNeeded(opts?: {
  tenantId?: string;
  deviceId?: string | null;
  harness?: string;
  force?: boolean;
}): Promise<{
  changed: boolean;
  bundle: EffectiveHarnessCapabilityBundle | null;
  runtimeApplied: boolean;
}> {
  if (shouldUseLocalWorkspaceStore() || !getStoredToken()) {
    return {
      changed: false,
      bundle: getCachedHarnessCapabilities(),
      runtimeApplied: false,
    };
  }
  const tenantId = opts?.tenantId?.trim() || undefined;
  const scopeKey = `${tenantId || 'org-default'}:${opts?.harness?.trim() || '*'}`;
  const etagKey = `${HARNESS_ETAG_KEY}:${scopeKey}`;
  const cachedEtag = opts?.force ? null : safeReadStorage(etagKey);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${getStoredToken()}`,
  };
  if (tenantId) {
    headers['X-Tenant-Id'] = tenantId;
  }
  if (cachedEtag) {
    headers['If-None-Match'] = cachedEtag;
  }

  const query = opts?.harness?.trim()
    ? `?harness=${encodeURIComponent(opts.harness.trim())}`
    : '';

  try {
    const res = await fetch(resolveBackendUrl(`/api/v1/harness/capabilities${query}`), {
      method: 'GET',
      headers,
    });
    if (res.status === 304) {
      return {
        changed: false,
        bundle: getCachedHarnessCapabilities(),
        runtimeApplied: false,
      };
    }
    if (!res.ok) {
      return {
        changed: false,
        bundle: getCachedHarnessCapabilities(),
        runtimeApplied: false,
      };
    }
    const envelope = (await res.json()) as ApiEnvelope<EffectiveHarnessCapabilityBundle>;
    if (!envelope.success || !envelope.data) {
      return {
        changed: false,
        bundle: getCachedHarnessCapabilities(),
        runtimeApplied: false,
      };
    }
    const bundle = envelope.data;
    const etag = res.headers.get('ETag') || bundle.etag;
    safeWriteStorage(HARNESS_BUNDLE_KEY, JSON.stringify(bundle));
    if (etag) {
      safeWriteStorage(etagKey, etag);
    }

    const applyResult = await applyBundleToLocalRuntime(bundle);
    dispatchWindowEvent(HARNESS_CAPABILITIES_UPDATED_EVENT, bundle);

    const effectiveDeviceId = opts?.deviceId !== undefined ? opts.deviceId : getActiveDeviceId();
    if (effectiveDeviceId && effectiveDeviceId.trim()) {
      const ackHeaders: Record<string, string> = {};
      if (tenantId) {
        ackHeaders['X-Tenant-Id'] = tenantId;
      }
      try {
        await apiRequest(`/api/v1/harness/devices/${encodeURIComponent(effectiveDeviceId.trim())}/sync-ack`, {
          method: 'POST',
          headers: ackHeaders,
          body: JSON.stringify({
            appliedBundleVersion: bundle.effectiveVersion,
            appliedBundleEtag: etag,
            syncStatus: applyResult.applied ? 'synced' : 'error',
            installedHarnesses: bundle.allowedHarnesses,
            installedSkills: bundle.skills.map((s) => s.slug),
            installedMcpServers: bundle.managedMcpServers.map((m) => m.id),
            runtimeVersion: 'web-desktop',
            lastError: applyResult.error,
          }),
        });
      } catch {
        // non-blocking ACK failure
      }
    }

    return { changed: true, bundle, runtimeApplied: applyResult.applied };
  } catch {
    return {
      changed: false,
      bundle: getCachedHarnessCapabilities(),
      runtimeApplied: false,
    };
  }
}

export async function pollAndExecuteDeviceCommands(opts?: {
  deviceId?: string | null;
  tenantId?: string;
}): Promise<number> {
  if (shouldUseLocalWorkspaceStore() || !getStoredToken()) {
    return 0;
  }
  const deviceId = opts?.deviceId !== undefined ? opts.deviceId : getActiveDeviceId();
  if (!deviceId || !deviceId.trim()) {
    return 0;
  }

  let commands: DeviceControlCommand[];
  try {
    commands = await apiRequest<DeviceControlCommand[]>(
      `/api/v1/harness/devices/${encodeURIComponent(deviceId.trim())}/commands/pending`,
    );
  } catch {
    return 0;
  }
  if (!Array.isArray(commands) || commands.length === 0) {
    return 0;
  }

  let processed = 0;
  for (const cmd of commands) {
    let status: 'completed' | 'failed' = 'completed';
    let resultPayload: Record<string, unknown> = { ok: true };
    let revokeAfterAck = false;

    try {
      switch (cmd.commandType) {
        case 'sync_bundle':
        case 'apply_tool_policy': {
          const synced = await syncHarnessCapabilitiesIfNeeded({
            tenantId: opts?.tenantId || cmd.tenantId,
            deviceId: deviceId.trim(),
            force: true,
          });
          resultPayload = {
            changed: synced.changed,
            runtimeApplied: synced.runtimeApplied,
            effectiveVersion: synced.bundle?.effectiveVersion ?? null,
          };
          break;
        }
        case 'run_harness_probe': {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          try {
            const probeRes = await fetch(`${runtimeBaseUrl()}/v1/cli-harnesses?refresh=true`, {
              signal: controller.signal,
            });
            const data = probeRes.ok ? await probeRes.json() : null;
            resultPayload = { ok: probeRes.ok, count: Array.isArray(data) ? data.length : 0 };
          } finally {
            clearTimeout(timer);
          }
          break;
        }
        case 'revoke_credentials': {
          resultPayload = { revoked: true };
          revokeAfterAck = true;
          break;
        }
        default: {
          dispatchWindowEvent(DEVICE_COMMAND_EVENT, cmd);
          resultPayload = { dispatchedToUi: true, commandType: cmd.commandType };
          break;
        }
      }
    } catch (err) {
      status = 'failed';
      resultPayload = {
        ok: false,
        error: err instanceof Error ? err.message : 'Command execution failed',
      };
    }

    try {
      await apiRequest(
        `/api/v1/harness/devices/${encodeURIComponent(deviceId.trim())}/commands/${encodeURIComponent(cmd.id)}/ack`,
        {
          method: 'POST',
          body: JSON.stringify({
            status,
            resultJson: JSON.stringify(resultPayload),
          }),
        },
      );
      processed += 1;
    } catch {
      // leave pending if ACK transport failed
    }

    if (revokeAfterAck) {
      clearStoredAuthTokens();
      setActiveDeviceId(null);
      dispatchWindowEvent('mateone:auth-expired', { reason: 'remote_revoke' });
      break;
    }
  }
  return processed;
}

export async function syncAllControlPlaneState(opts?: {
  tenantId?: string;
  deviceId?: string | null;
  force?: boolean;
}): Promise<void> {
  if (shouldUseLocalWorkspaceStore() || !getStoredToken()) {
    return;
  }
  if (opts?.deviceId !== undefined) {
    setActiveDeviceId(opts.deviceId);
  }
  await Promise.allSettled([
    syncClientBootstrapIfNeeded(opts?.tenantId, opts?.force),
    syncHarnessCapabilitiesIfNeeded({
      tenantId: opts?.tenantId,
      deviceId: opts?.deviceId,
      force: opts?.force,
    }),
  ]);
  await pollAndExecuteDeviceCommands({
    tenantId: opts?.tenantId,
    deviceId: opts?.deviceId,
  });
}

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  plan: string;
  status: string;
}

export interface WorkspaceMember {
  id: string;
  tenantId: string;
  accountId: string;
  role: string;
}

export interface ApiKeyView {
  id: string;
  name: string;
  keyPrefix: string;
  scopesJson: string;
  revoked: boolean;
}

export interface AuditLog {
  id: string;
  action: string;
  resourceType: string;
  outcome: string;
  entryHash: string;
  createdAt: number;
}

export interface AuditVerificationResult {
  tenantId: string;
  entryCount: number;
  chainValid: boolean;
}

export interface MemoryNode {
  id: string;
  title: string;
  scope: string;
}

export interface MemoryEdge {
  id: string;
  sourceMemoryId: string;
  targetMemoryId: string;
  relation: string;
  weight: number;
}

export const SCOPE_PRESETS = [
  '["sessions:*","workflows:read"]',
  '["sessions:*","models:use","memory:read"]',
  '["*"]',
] as const;

export interface UpstreamChannelView {
  id: string;
  modelId: string;
  channelName: string;
  vendor: string;
  protocolType: string;
  upstreamBaseUrl: string;
  upstreamModelId: string;
  configured: boolean;
  apiKeyMasked: string | null;
  weight: number;
  priority: number;
  region: string | null;
  rpmLimit: number;
  enabled: boolean;
  healthStatus: string;
  consecutiveFailures: number;
  cooldownUntil: number;
  lastError: string | null;
  lastUsedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ModelDistributionPolicyView {
  id: string;
  tenantId: string;
  planTier: string;
  modelId: string;
  allowed: boolean;
  rpmLimit: number;
  dailyTokenLimit: number;
  priceMultiplierBps: number;
  fallbackModelId: string | null;
  routingStrategy: string;
  version: number;
  updatedAt: number;
}

export interface ToolPolicySpec {
  workspaceAllowlist: string[];
  pathDenylist: string[];
  commandDenylist: string[];
  egressDomainAllowlist: string[];
  requireApprovalTools: string[];
}

export interface SystemRuleSpec {
  id: string;
  title: string;
  content: string;
  mandatory: boolean;
  appliesToHarnesses?: string[];
}

export interface ManagedMcpServerSpec {
  id: string;
  name: string;
  transport: string;
  endpointOrCommand: string;
  required: boolean;
  allowedHarnesses?: string[];
}

export interface HarnessBundleView {
  id: string;
  tenantId: string;
  targetRole: string;
  targetHarness: string;
  name: string;
  description: string;
  allowedHarnesses: string[];
  blockedHarnesses: string[];
  defaultHarness: string | null;
  defaultModelByHarness: Record<string, string>;
  toolPolicy: ToolPolicySpec;
  systemRules: SystemRuleSpec[];
  mandatorySkillSlugs: string[];
  recommendedSkillSlugs: string[];
  managedMcpServers: ManagedMcpServerSpec[];
  maxStepsPerTurn: number;
  turnTimeoutSeconds: number;
  approvalMode: string;
  enabled: boolean;
  bundleVersion: number;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
}

export interface DeviceSyncStateView {
  deviceId: string;
  accountId: string;
  tenantId: string;
  appliedBundleVersion: string;
  appliedBundleEtag: string;
  syncStatus: string;
  complianceStatus: string;
  installedHarnesses: string[];
  installedSkills: string[];
  installedMcpServers: string[];
  runtimeVersion: string;
  lastError: string | null;
  lastSyncedAt: number;
  updatedAt: number;
}

export interface FleetComplianceSummary {
  tenantId: string;
  latestBundleVersion: number;
  totalDevices: number;
  syncedDevices: number;
  driftedDevices: number;
  errorDevices: number;
  devices: DeviceSyncStateView[];
}

export interface DeviceControlCommandView {
  id: string;
  tenantId: string;
  deviceId: string;
  commandType: string;
  payloadJson: string;
  status: string;
  createdAt: number;
  expiresAt: number;
}

export const DEFAULT_TOOL_POLICY: ToolPolicySpec = {
  workspaceAllowlist: [],
  pathDenylist: ['.ssh', '.aws', '/etc/shadow', '.env'],
  commandDenylist: ['rm -rf /', 'mkfs', 'dd if=', '| sh', '| bash'],
  egressDomainAllowlist: ['api.github.com', 'api.openai.com', 'api.anthropic.com', 'localhost', '127.0.0.1'],
  requireApprovalTools: ['shell_exec', 'git_push', 'deploy_worker'],
};

export const HARNESS_OPTIONS = [
  '*',
  'claude-code',
  'codex',
  'opencode',
  'pi',
  'acp',
  'agentscope',
  'gemini-cli',
  'cursor-agent',
  'aider',
  'cline',
] as const;

export const ROLE_OPTIONS = ['*', 'OWNER', 'ADMIN', 'MEMBER', 'VIEWER', 'BOT'] as const;

export const APPROVAL_MODE_OPTIONS = ['strict', 'balanced', 'auto_safe'] as const;

export const PROTOCOL_OPTIONS = [
  'openai-responses',
  'openai-chat',
  'anthropic-messages',
  'gemini',
] as const;

export const PLAN_TIER_OPTIONS = ['*', 'free', 'starter', 'pro', 'enterprise'] as const;

export const ROUTING_STRATEGY_OPTIONS = [
  'priority_weighted',
  'weighted_random',
  'lowest_latency',
] as const;

export const DEVICE_COMMAND_TYPES = [
  'sync_bundle',
  'apply_tool_policy',
  'run_harness_probe',
  'install_skill',
  'stop_session',
  'revoke_credentials',
] as const;

export function parseListInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n]/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function formatPriceMultiplier(bps: number): string {
  const safe = Number.isFinite(bps) && bps >= 0 ? bps : 10_000;
  return `${(safe / 10_000).toFixed(2)}x`;
}

export function getCooldownRemainingSeconds(cooldownUntilMs: number, nowMs = Date.now()): number {
  if (!Number.isFinite(cooldownUntilMs) || cooldownUntilMs <= nowMs) {
    return 0;
  }
  return Math.max(0, Math.ceil((cooldownUntilMs - nowMs) / 1000));
}

export interface DiscoveredUpstreamModel {
  modelId: string;
  displayName: string;
  vendor: string;
  protocolType: string;
  contextWindow: number;
  supportsThinking: boolean;
  supportsVision: boolean;
  suggestedInputCostPerMtokMicros: number;
  suggestedOutputCostPerMtokMicros: number;
}

export interface DiscoverModelsResult {
  success: boolean;
  httpStatus: number;
  normalizedBaseUrl: string;
  endpointTried: string;
  models: DiscoveredUpstreamModel[];
  errorMessage: string | null;
}

export interface ProbeModelResult {
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  normalizedBaseUrl: string;
  resolvedModel: string | null;
  replyPreview: string | null;
  errorMessage: string | null;
}

export interface BatchImportProviderResult {
  importedModels: number;
  createdChannels: number;
  updatedChannels: number;
  normalizedBaseUrl: string;
}

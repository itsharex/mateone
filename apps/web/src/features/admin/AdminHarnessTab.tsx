import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Boxes,
  Laptop,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { ENTERPRISE_EVENT_NAME, type EnterpriseRealtimeEvent } from '../../lib/enterpriseEventStream';
import { useI18n } from '../../i18n';
import {
  UiButton,
  UiEmptyState,
  UiInput,
  UiModal,
  UiSelect,
  UiTextarea,
} from '../../components/ui';
import {
  APPROVAL_MODE_OPTIONS,
  DEFAULT_TOOL_POLICY,
  DEVICE_COMMAND_TYPES,
  HARNESS_OPTIONS,
  ROLE_OPTIONS,
  parseListInput,
  type DeviceControlCommandView,
  type FleetComplianceSummary,
  type HarnessBundleView,
  type ManagedMcpServerSpec,
  type SystemRuleSpec,
} from './adminTypes';

export interface AdminHarnessTabProps {
  selectedTenantId?: string;
  isLocalOffline: boolean;
  refreshToken?: number;
}

export function AdminHarnessTab({
  selectedTenantId,
  isLocalOffline,
  refreshToken = 0,
}: AdminHarnessTabProps) {
  const { t } = useI18n();
  const [bundles, setBundles] = useState<HarnessBundleView[]>([]);
  const [compliance, setCompliance] = useState<FleetComplianceSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Bundle modal state
  const [bundleModalOpen, setBundleModalOpen] = useState(false);
  const [editingBundle, setEditingBundle] = useState<HarnessBundleView | null>(null);
  const [bName, setBName] = useState('');
  const [bDesc, setBDesc] = useState('');
  const [bTargetRole, setBTargetRole] = useState('*');
  const [bTargetHarness, setBTargetHarness] = useState('*');
  const [bDefaultHarness, setBDefaultHarness] = useState('');
  const [bAllowedHarnesses, setBAllowedHarnesses] = useState('');
  const [bBlockedHarnesses, setBBlockedHarnesses] = useState('');
  const [bApprovalMode, setBApprovalMode] = useState('balanced');
  const [bMaxSteps, setBMaxSteps] = useState('32');
  const [bTimeoutSec, setBTimeoutSec] = useState('300');
  const [bEnabled, setBEnabled] = useState(true);
  const [bWorkspaceAllow, setBWorkspaceAllow] = useState('');
  const [bPathDeny, setBPathDeny] = useState('');
  const [bCommandDeny, setBCommandDeny] = useState('');
  const [bEgressAllow, setBEgressAllow] = useState('');
  const [bApprovalTools, setBApprovalTools] = useState('');
  const [bMandatorySkills, setBMandatorySkills] = useState('');
  const [bRecommendedSkills, setBRecommendedSkills] = useState('');
  const [bRules, setBRules] = useState<SystemRuleSpec[]>([]);
  const [bMcpServers, setBMcpServers] = useState<ManagedMcpServerSpec[]>([]);

  // Remote command modal state
  const [cmdModalOpen, setCmdModalOpen] = useState(false);
  const [cmdDeviceId, setCmdDeviceId] = useState('');
  const [cmdType, setCmdType] = useState<string>('sync_bundle');
  const [cmdPayloadJson, setCmdPayloadJson] = useState('{}');
  const [cmdTtlSeconds, setCmdTtlSeconds] = useState('300');

  const tenantHeaders = useCallback((): Record<string, string> => {
    const clean = selectedTenantId?.trim();
    return clean ? { 'X-Tenant-Id': clean } : {};
  }, [selectedTenantId]);

  const loadAll = useCallback(async () => {
    if (isLocalOffline) {
      setBundles([]);
      setCompliance(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const headers = tenantHeaders();
      const [bundleList, fleet] = await Promise.all([
        apiRequest<HarnessBundleView[]>('/api/v1/harness/bundles', { headers }),
        apiRequest<FleetComplianceSummary>('/api/v1/harness/fleet/compliance', { headers }),
      ]);
      setBundles(Array.isArray(bundleList) ? bundleList : []);
      setCompliance(fleet ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [isLocalOffline, tenantHeaders]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshToken]);

  useEffect(() => {
    const onEnterpriseEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<EnterpriseRealtimeEvent>).detail;
      if (
        detail?.topic === 'enterprise.harness.bundle.updated' ||
        detail?.topic === 'enterprise.device.sync.updated' ||
        detail?.topic === 'device.command.acked'
      ) {
        void loadAll();
      }
    };
    window.addEventListener(ENTERPRISE_EVENT_NAME, onEnterpriseEvent);
    return () => window.removeEventListener(ENTERPRISE_EVENT_NAME, onEnterpriseEvent);
  }, [loadAll]);

  function openBundleModal(b: HarnessBundleView | null) {
    setEditingBundle(b);
    if (b) {
      setBName(b.name);
      setBDesc(b.description ?? '');
      setBTargetRole(b.targetRole || '*');
      setBTargetHarness(b.targetHarness || '*');
      setBDefaultHarness(b.defaultHarness ?? '');
      setBAllowedHarnesses((b.allowedHarnesses ?? []).join(', '));
      setBBlockedHarnesses((b.blockedHarnesses ?? []).join(', '));
      setBApprovalMode(b.approvalMode || 'balanced');
      setBMaxSteps(String(b.maxStepsPerTurn || 32));
      setBTimeoutSec(String(b.turnTimeoutSeconds || 300));
      setBEnabled(b.enabled);
      const tp = b.toolPolicy ?? DEFAULT_TOOL_POLICY;
      setBWorkspaceAllow((tp.workspaceAllowlist ?? []).join(', '));
      setBPathDeny((tp.pathDenylist ?? []).join(', '));
      setBCommandDeny((tp.commandDenylist ?? []).join(', '));
      setBEgressAllow((tp.egressDomainAllowlist ?? []).join(', '));
      setBApprovalTools((tp.requireApprovalTools ?? []).join(', '));
      setBMandatorySkills((b.mandatorySkillSlugs ?? []).join(', '));
      setBRecommendedSkills((b.recommendedSkillSlugs ?? []).join(', '));
      setBRules(Array.isArray(b.systemRules) ? b.systemRules.map((r) => ({ ...r })) : []);
      setBMcpServers(Array.isArray(b.managedMcpServers) ? b.managedMcpServers.map((s) => ({ ...s })) : []);
    } else {
      setBName('');
      setBDesc('');
      setBTargetRole('*');
      setBTargetHarness('*');
      setBDefaultHarness('');
      setBAllowedHarnesses('');
      setBBlockedHarnesses('');
      setBApprovalMode('balanced');
      setBMaxSteps('32');
      setBTimeoutSec('300');
      setBEnabled(true);
      setBWorkspaceAllow(DEFAULT_TOOL_POLICY.workspaceAllowlist.join(', '));
      setBPathDeny(DEFAULT_TOOL_POLICY.pathDenylist.join(', '));
      setBCommandDeny(DEFAULT_TOOL_POLICY.commandDenylist.join(', '));
      setBEgressAllow(DEFAULT_TOOL_POLICY.egressDomainAllowlist.join(', '));
      setBApprovalTools(DEFAULT_TOOL_POLICY.requireApprovalTools.join(', '));
      setBMandatorySkills('');
      setBRecommendedSkills('');
      setBRules([]);
      setBMcpServers([]);
    }
    setBundleModalOpen(true);
  }

  async function handleSaveBundle(e: FormEvent) {
    e.preventDefault();
    if (!bName.trim()) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await apiRequest<HarnessBundleView>('/api/v1/harness/bundles', {
        method: 'PUT',
        headers: tenantHeaders(),
        body: JSON.stringify({
          id: editingBundle?.id ?? null,
          targetRole: bTargetRole,
          targetHarness: bTargetHarness,
          name: bName.trim(),
          description: bDesc.trim(),
          allowedHarnesses: parseListInput(bAllowedHarnesses),
          blockedHarnesses: parseListInput(bBlockedHarnesses),
          defaultHarness: bDefaultHarness.trim() || null,
          defaultModelByHarness: editingBundle?.defaultModelByHarness ?? {},
          toolPolicy: {
            workspaceAllowlist: parseListInput(bWorkspaceAllow),
            pathDenylist: parseListInput(bPathDeny),
            commandDenylist: parseListInput(bCommandDeny),
            egressDomainAllowlist: parseListInput(bEgressAllow),
            requireApprovalTools: parseListInput(bApprovalTools),
          },
          systemRules: bRules
            .filter((r) => r.title.trim() || r.content.trim())
            .map((r, idx) => ({
              id: r.id || `rule-${idx + 1}`,
              title: r.title.trim(),
              content: r.content.trim(),
              mandatory: Boolean(r.mandatory),
              appliesToHarnesses: r.appliesToHarnesses ?? [],
            })),
          mandatorySkillSlugs: parseListInput(bMandatorySkills),
          recommendedSkillSlugs: parseListInput(bRecommendedSkills),
          managedMcpServers: bMcpServers
            .filter((s) => s.name.trim() && s.endpointOrCommand.trim())
            .map((s, idx) => ({
              id: s.id || `mcp-${idx + 1}`,
              name: s.name.trim(),
              transport: s.transport || 'stdio',
              endpointOrCommand: s.endpointOrCommand.trim(),
              required: Boolean(s.required),
              allowedHarnesses: s.allowedHarnesses ?? [],
            })),
          maxStepsPerTurn: Math.max(1, Number(bMaxSteps) || 32),
          turnTimeoutSeconds: Math.max(10, Number(bTimeoutSec) || 300),
          approvalMode: bApprovalMode,
          enabled: bEnabled,
        }),
      });
      setBundleModalOpen(false);
      setNotice(t('admin.harness.bundleSavedNotice', { name: saved.name, version: saved.bundleVersion }));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleBundleEnabled(b: HarnessBundleView) {
    setError(null);
    setNotice(null);
    try {
      await apiRequest<HarnessBundleView>('/api/v1/harness/bundles', {
        method: 'PUT',
        headers: tenantHeaders(),
        body: JSON.stringify({
          id: b.id,
          targetRole: b.targetRole,
          targetHarness: b.targetHarness,
          name: b.name,
          description: b.description,
          allowedHarnesses: b.allowedHarnesses,
          blockedHarnesses: b.blockedHarnesses,
          defaultHarness: b.defaultHarness,
          defaultModelByHarness: b.defaultModelByHarness,
          toolPolicy: b.toolPolicy,
          systemRules: b.systemRules,
          mandatorySkillSlugs: b.mandatorySkillSlugs,
          recommendedSkillSlugs: b.recommendedSkillSlugs,
          managedMcpServers: b.managedMcpServers,
          maxStepsPerTurn: b.maxStepsPerTurn,
          turnTimeoutSeconds: b.turnTimeoutSeconds,
          approvalMode: b.approvalMode,
          enabled: !b.enabled,
        }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDeleteBundle(b: HarnessBundleView) {
    setError(null);
    setNotice(null);
    try {
      await apiRequest<void>(`/api/v1/harness/bundles/${encodeURIComponent(b.id)}`, {
        method: 'DELETE',
        headers: tenantHeaders(),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function dispatchCommand(deviceId: string, commandType: string, payloadJson = '{}', ttlSeconds = 300) {
    setError(null);
    setNotice(null);
    try {
      const created = await apiRequest<DeviceControlCommandView>(
        `/api/v1/harness/devices/${encodeURIComponent(deviceId)}/commands`,
        {
          method: 'POST',
          headers: tenantHeaders(),
          body: JSON.stringify({
            commandType,
            payloadJson: payloadJson.trim() || '{}',
            ttlSeconds: Math.max(30, ttlSeconds || 300),
          }),
        },
      );
      setNotice(
        t('admin.harness.commandDispatchedNotice', {
          commandType: created.commandType,
          deviceId,
          id: created.id,
        }),
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function openCommandModal(deviceId: string) {
    setCmdDeviceId(deviceId);
    setCmdType('sync_bundle');
    setCmdPayloadJson('{}');
    setCmdTtlSeconds('300');
    setCmdModalOpen(true);
  }

  async function handleSubmitCommandModal(e: FormEvent) {
    e.preventDefault();
    if (!cmdDeviceId.trim()) return;
    setSubmitting(true);
    try {
      await dispatchCommand(
        cmdDeviceId.trim(),
        cmdType,
        cmdPayloadJson,
        Number(cmdTtlSeconds) || 300,
      );
      setCmdModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  }

  if (isLocalOffline) {
    return (
      <UiEmptyState
        icon={<Boxes className="h-6 w-6" />}
        title={t('admin.offlineNoticeTitle')}
        description={t('admin.harness.offlineDesc')}
      />
    );
  }

  const devices = compliance?.devices ?? [];

  return (
    <div className="space-y-4">
      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-600">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer opacity-75 hover:opacity-100">
            ×
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs text-red-500">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer opacity-75 hover:opacity-100">
            ×
          </button>
        </div>
      )}

      {/* FLEET COMPLIANCE KPI STRIP */}
      <div className="grid gap-3 sm:grid-cols-4">
        <div
          className="rounded-2xl border p-4"
          style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
        >
          <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('admin.harness.kpiTotalDevices')}
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-semibold tabular-nums" style={{ color: 'var(--mo-fg-primary)' }}>
              {compliance?.totalDevices ?? 0}
            </span>
            <span
              className="rounded-full px-2 py-0.5 font-mono text-[10px] font-medium"
              style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
            >
              v{compliance?.latestBundleVersion ?? 0}
            </span>
          </div>
        </div>

        <div
          className="rounded-2xl border p-4"
          style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
        >
          <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('admin.harness.kpiSynced')}
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-emerald-500">
            {compliance?.syncedDevices ?? 0}
          </div>
        </div>

        <div
          className="rounded-2xl border p-4"
          style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
        >
          <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('admin.harness.kpiDrifted')}
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-amber-500">
            {compliance?.driftedDevices ?? 0}
          </div>
        </div>

        <div
          className="rounded-2xl border p-4"
          style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
        >
          <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('admin.harness.kpiError')}
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-red-500">
            {compliance?.errorDevices ?? 0}
          </div>
        </div>
      </div>

      {/* SECTION A: FLEET COMPLIANCE & REMOTE DEVICE CONTROL */}
      <section
        className="space-y-3 rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              <Laptop className="h-4 w-4" style={{ color: 'var(--mo-accent-primary)' }} />
              <span>{t('admin.harness.fleetTitle')}</span>
            </h3>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('admin.harness.fleetDesc')}
            </p>
          </div>
          <UiButton variant="secondary" size="sm" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('common.refresh')}</span>
          </UiButton>
        </div>

        {devices.length === 0 ? (
          <UiEmptyState
            icon={<Laptop className="h-6 w-6" />}
            title={t('admin.harness.emptyDevicesTitle')}
            description={t('admin.harness.emptyDevicesDesc')}
          />
        ) : (
          <div className="space-y-2">
            {devices.map((dev) => {
              const statusClass =
                dev.complianceStatus === 'synced'
                  ? 'bg-emerald-500/15 text-emerald-600'
                  : dev.complianceStatus === 'drifted'
                    ? 'bg-amber-500/15 text-amber-600'
                    : 'bg-red-500/15 text-red-500';
              return (
                <div
                  key={dev.deviceId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs"
                  style={{
                    borderColor: 'var(--mo-border-default)',
                    backgroundColor: 'var(--mo-bg-surface)',
                  }}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                        {dev.deviceId}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${statusClass}`}>
                        {dev.complianceStatus}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 font-mono text-[10px]"
                        style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
                      >
                        {dev.appliedBundleVersion || 'v0'}
                      </span>
                      {dev.runtimeVersion && (
                        <span className="font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                          runtime {dev.runtimeVersion}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      <span>{dev.accountId}</span>
                      <span>·</span>
                      <span>
                        {t('admin.harness.deviceInventory', {
                          harnesses: (dev.installedHarnesses ?? []).length,
                          skills: (dev.installedSkills ?? []).length,
                          mcp: (dev.installedMcpServers ?? []).length,
                        })}
                      </span>
                      {dev.lastSyncedAt > 0 && (
                        <>
                          <span>·</span>
                          <span>{new Date(dev.lastSyncedAt).toLocaleString()}</span>
                        </>
                      )}
                    </div>

                    {dev.lastError && (
                      <div className="truncate rounded-md bg-red-500/10 px-2 py-1 font-mono text-[10.5px] text-red-500">
                        {dev.lastError}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <UiButton variant="pill" onClick={() => void dispatchCommand(dev.deviceId, 'sync_bundle')}>
                      <RefreshCw className="h-3 w-3" />
                      <span>{t('admin.harness.cmdSyncBtn')}</span>
                    </UiButton>
                    <UiButton variant="pill" onClick={() => void dispatchCommand(dev.deviceId, 'apply_tool_policy')}>
                      <ShieldCheck className="h-3 w-3" />
                      <span>{t('admin.harness.cmdPolicyBtn')}</span>
                    </UiButton>
                    <UiButton variant="pill" onClick={() => void dispatchCommand(dev.deviceId, 'run_harness_probe')}>
                      <Terminal className="h-3 w-3" />
                      <span>{t('admin.harness.cmdProbeBtn')}</span>
                    </UiButton>
                    <UiButton variant="pill" onClick={() => openCommandModal(dev.deviceId)}>
                      <Send className="h-3 w-3" />
                      <span>{t('admin.harness.cmdMoreBtn')}</span>
                    </UiButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION B: HARNESS CAPABILITY BUNDLES */}
      <section
        className="space-y-3 rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              <Boxes className="h-4 w-4" style={{ color: 'var(--mo-accent-primary)' }} />
              <span>{t('admin.harness.bundlesTitle')}</span>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums"
                style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
              >
                {bundles.length}
              </span>
            </h3>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('admin.harness.bundlesDesc')}
            </p>
          </div>
          <UiButton variant="primary" size="sm" onClick={() => openBundleModal(null)}>
            <Plus className="h-3.5 w-3.5" />
            <span>{t('admin.harness.newBundleBtn')}</span>
          </UiButton>
        </div>

        {bundles.length === 0 ? (
          <UiEmptyState
            icon={<Boxes className="h-6 w-6" />}
            title={t('admin.harness.emptyBundlesTitle')}
            description={t('admin.harness.emptyBundlesDesc')}
            action={
              <UiButton variant="primary" size="sm" onClick={() => openBundleModal(null)}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t('admin.harness.newBundleBtn')}</span>
              </UiButton>
            }
          />
        ) : (
          <div className="space-y-2">
            {bundles.map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-bg-surface)',
                  opacity: b.enabled ? 1 : 0.65,
                }}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                      {b.name}
                    </span>
                    <span className="font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      v{b.bundleVersion}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        b.enabled
                          ? 'bg-emerald-500/15 text-emerald-600'
                          : 'bg-zinc-500/15 text-zinc-500'
                      }`}
                    >
                      {b.enabled ? t('admin.harness.enabledBadge') : t('admin.harness.disabledBadge')}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px]"
                      style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
                    >
                      role: {b.targetRole || '*'}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px]"
                      style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
                    >
                      harness: {b.targetHarness || '*'}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] uppercase"
                      style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
                    >
                      {b.approvalMode}
                    </span>
                  </div>

                  {b.description && (
                    <p className="text-[11px]" style={{ color: 'var(--mo-fg-secondary)' }}>
                      {b.description}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    <span>
                      {b.maxStepsPerTurn} steps / {b.turnTimeoutSeconds}s
                    </span>
                    {b.defaultHarness && (
                      <>
                        <span>·</span>
                        <span>default: {b.defaultHarness}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>
                      {t('admin.harness.bundleSummary', {
                        rules: (b.systemRules ?? []).length,
                        skills: (b.mandatorySkillSlugs ?? []).length,
                        mcp: (b.managedMcpServers ?? []).length,
                      })}
                    </span>
                    <span>·</span>
                    <span>
                      {t('admin.harness.policyDenyCount', {
                        paths: (b.toolPolicy?.pathDenylist ?? []).length,
                        cmds: (b.toolPolicy?.commandDenylist ?? []).length,
                      })}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <UiButton variant="pill" onClick={() => openBundleModal(b)}>
                    <Pencil className="h-3 w-3" />
                    <span>{t('admin.configureBtn')}</span>
                  </UiButton>
                  <UiButton variant="pill" onClick={() => void handleToggleBundleEnabled(b)}>
                    <span>{b.enabled ? t('admin.disableBtn') : t('admin.enableBtn')}</span>
                  </UiButton>
                  <button
                    type="button"
                    onClick={() => void handleDeleteBundle(b)}
                    className="cursor-pointer rounded-lg p-1.5 text-red-500 hover:bg-red-500/10"
                    aria-label={`Delete bundle ${b.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* BUNDLE MODAL */}
      <UiModal
        open={bundleModalOpen}
        onClose={() => setBundleModalOpen(false)}
        title={editingBundle ? t('admin.harness.editBundleTitle') : t('admin.harness.newBundleTitle')}
        size="2xl"
        footer={
          <>
            <UiButton variant="secondary" size="sm" onClick={() => setBundleModalOpen(false)}>
              {t('common.cancel')}
            </UiButton>
            <UiButton variant="primary" size="sm" type="submit" form="mo-harness-bundle-form" disabled={submitting}>
              {t('common.save')}
            </UiButton>
          </>
        }
      >
        <form id="mo-harness-bundle-form" onSubmit={(e) => void handleSaveBundle(e)} className="space-y-4 text-xs">
          {/* Basic Scope */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldName')}</span>
              <UiInput required value={bName} onChange={(e) => setBName(e.target.value)} placeholder="Engineering Baseline" />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldDescription')}</span>
              <UiInput value={bDesc} onChange={(e) => setBDesc(e.target.value)} />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldTargetRole')}</span>
              <UiSelect
                value={bTargetRole}
                onChange={setBTargetRole}
                options={ROLE_OPTIONS.map((r) => ({ value: r, label: r === '*' ? '*' : r }))}
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldTargetHarness')}</span>
              <UiSelect
                value={bTargetHarness}
                onChange={setBTargetHarness}
                options={HARNESS_OPTIONS.map((h) => ({ value: h, label: h }))}
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldApprovalMode')}</span>
              <UiSelect
                value={bApprovalMode}
                onChange={setBApprovalMode}
                options={APPROVAL_MODE_OPTIONS.map((m) => ({ value: m, label: m }))}
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldDefaultHarness')}</span>
              <UiInput value={bDefaultHarness} onChange={(e) => setBDefaultHarness(e.target.value)} placeholder="claude-code" />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block space-y-1 sm:col-span-2">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldAllowedHarnesses')}</span>
              <UiInput
                value={bAllowedHarnesses}
                onChange={(e) => setBAllowedHarnesses(e.target.value)}
                placeholder="claude-code, codex, opencode"
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldMaxSteps')}</span>
              <UiInput type="number" min={1} value={bMaxSteps} onChange={(e) => setBMaxSteps(e.target.value)} />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldTimeoutSec')}</span>
              <UiInput type="number" min={10} value={bTimeoutSec} onChange={(e) => setBTimeoutSec(e.target.value)} />
            </label>
          </div>

          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldBlockedHarnesses')}</span>
            <UiInput value={bBlockedHarnesses} onChange={(e) => setBBlockedHarnesses(e.target.value)} placeholder="aider" />
          </label>

          {/* Tool Policy */}
          <div
            className="space-y-3 rounded-xl border p-3.5"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
          >
            <div className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              {t('admin.harness.toolPolicyTitle')}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldPathDenylist')}</span>
                <UiInput value={bPathDeny} onChange={(e) => setBPathDeny(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldCommandDenylist')}</span>
                <UiInput value={bCommandDeny} onChange={(e) => setBCommandDeny(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldEgressAllowlist')}</span>
                <UiInput value={bEgressAllow} onChange={(e) => setBEgressAllow(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldApprovalTools')}</span>
                <UiInput value={bApprovalTools} onChange={(e) => setBApprovalTools(e.target.value)} />
              </label>
            </div>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldWorkspaceAllowlist')}</span>
              <UiInput value={bWorkspaceAllow} onChange={(e) => setBWorkspaceAllow(e.target.value)} />
            </label>
          </div>

          {/* Skills */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldMandatorySkills')}</span>
              <UiInput
                value={bMandatorySkills}
                onChange={(e) => setBMandatorySkills(e.target.value)}
                placeholder="code-review, security-audit"
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldRecommendedSkills')}</span>
              <UiInput
                value={bRecommendedSkills}
                onChange={(e) => setBRecommendedSkills(e.target.value)}
                placeholder="git-commit, test-writer"
              />
            </label>
          </div>

          {/* System Rules */}
          <div
            className="space-y-2 rounded-xl border p-3.5"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                {t('admin.harness.rulesTitle')} ({bRules.length})
              </span>
              <UiButton
                variant="pill"
                onClick={() =>
                  setBRules((prev) => [
                    ...prev,
                    { id: `rule-${Date.now()}`, title: '', content: '', mandatory: true, appliesToHarnesses: [] },
                  ])
                }
              >
                <Plus className="h-3 w-3" />
                <span>{t('admin.harness.addRuleBtn')}</span>
              </UiButton>
            </div>
            {bRules.map((rule, idx) => (
              <div key={rule.id || idx} className="space-y-1.5 rounded-lg border p-2.5" style={{ borderColor: 'var(--mo-border-default)' }}>
                <div className="flex items-center gap-2">
                  <UiInput
                    value={rule.title}
                    onChange={(e) =>
                      setBRules((prev) => prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r)))
                    }
                    placeholder={t('admin.harness.ruleTitlePlaceholder')}
                  />
                  <label className="flex shrink-0 items-center gap-1 text-[11px]">
                    <input
                      type="checkbox"
                      checked={rule.mandatory}
                      onChange={(e) =>
                        setBRules((prev) => prev.map((r, i) => (i === idx ? { ...r, mandatory: e.target.checked } : r)))
                      }
                    />
                    <span>{t('admin.harness.mandatoryLabel')}</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setBRules((prev) => prev.filter((_, i) => i !== idx))}
                    className="cursor-pointer rounded p-1 text-red-500 hover:bg-red-500/10"
                    aria-label="Remove rule"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <UiTextarea
                  rows={2}
                  value={rule.content}
                  onChange={(e) =>
                    setBRules((prev) => prev.map((r, i) => (i === idx ? { ...r, content: e.target.value } : r)))
                  }
                  placeholder={t('admin.harness.ruleContentPlaceholder')}
                />
              </div>
            ))}
          </div>

          {/* Managed MCP Servers */}
          <div
            className="space-y-2 rounded-xl border p-3.5"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                {t('admin.harness.mcpTitle')} ({bMcpServers.length})
              </span>
              <UiButton
                variant="pill"
                onClick={() =>
                  setBMcpServers((prev) => [
                    ...prev,
                    {
                      id: `mcp-${Date.now()}`,
                      name: '',
                      transport: 'stdio',
                      endpointOrCommand: '',
                      required: false,
                      allowedHarnesses: [],
                    },
                  ])
                }
              >
                <Plus className="h-3 w-3" />
                <span>{t('admin.harness.addMcpBtn')}</span>
              </UiButton>
            </div>
            {bMcpServers.map((srv, idx) => (
              <div
                key={srv.id || idx}
                className="grid gap-2 rounded-lg border p-2.5 sm:grid-cols-[1fr_140px_1.5fr_auto_auto] sm:items-center"
                style={{ borderColor: 'var(--mo-border-default)' }}
              >
                <UiInput
                  value={srv.name}
                  onChange={(e) =>
                    setBMcpServers((prev) => prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)))
                  }
                  placeholder="github-mcp"
                />
                <UiSelect
                  value={srv.transport}
                  onChange={(val) =>
                    setBMcpServers((prev) => prev.map((s, i) => (i === idx ? { ...s, transport: val } : s)))
                  }
                  options={[
                    { value: 'stdio', label: 'stdio' },
                    { value: 'sse', label: 'sse' },
                    { value: 'streamable_http', label: 'streamable_http' },
                  ]}
                />
                <UiInput
                  value={srv.endpointOrCommand}
                  onChange={(e) =>
                    setBMcpServers((prev) =>
                      prev.map((s, i) => (i === idx ? { ...s, endpointOrCommand: e.target.value } : s)),
                    )
                  }
                  placeholder="npx -y @modelcontextprotocol/server-github"
                />
                <label className="flex items-center gap-1 text-[11px]">
                  <input
                    type="checkbox"
                    checked={srv.required}
                    onChange={(e) =>
                      setBMcpServers((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, required: e.target.checked } : s)),
                      )
                    }
                  />
                  <span>{t('admin.harness.requiredLabel')}</span>
                </label>
                <button
                  type="button"
                  onClick={() => setBMcpServers((prev) => prev.filter((_, i) => i !== idx))}
                  className="cursor-pointer rounded p-1 text-red-500 hover:bg-red-500/10"
                  aria-label="Remove MCP server"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 pt-1">
            <input type="checkbox" checked={bEnabled} onChange={(e) => setBEnabled(e.target.checked)} />
            <span style={{ color: 'var(--mo-fg-primary)' }}>{t('admin.harness.enabledBadge')}</span>
          </label>
        </form>
      </UiModal>

      {/* REMOTE DEVICE COMMAND MODAL */}
      <UiModal
        open={cmdModalOpen}
        onClose={() => setCmdModalOpen(false)}
        title={t('admin.harness.cmdModalTitle')}
        subtitle={cmdDeviceId}
        size="md"
        footer={
          <>
            <UiButton variant="secondary" size="sm" onClick={() => setCmdModalOpen(false)}>
              {t('common.cancel')}
            </UiButton>
            <UiButton
              variant={cmdType === 'revoke_credentials' ? 'danger' : 'primary'}
              size="sm"
              type="submit"
              form="mo-device-cmd-form"
              disabled={submitting}
            >
              <Send className="h-3.5 w-3.5" />
              <span>{t('admin.harness.dispatchBtn')}</span>
            </UiButton>
          </>
        }
      >
        <form id="mo-device-cmd-form" onSubmit={(e) => void handleSubmitCommandModal(e)} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldCommandType')}</span>
            <UiSelect
              value={cmdType}
              onChange={setCmdType}
              options={DEVICE_COMMAND_TYPES.map((c) => ({ value: c, label: c }))}
            />
          </label>

          {cmdType === 'revoke_credentials' && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-[11px] text-red-500">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t('admin.harness.revokeWarning')}</span>
            </div>
          )}

          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldPayloadJson')}</span>
            <UiTextarea
              rows={4}
              value={cmdPayloadJson}
              onChange={(e) => setCmdPayloadJson(e.target.value)}
              className="font-mono"
            />
          </label>

          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.harness.fieldTtlSec')}</span>
            <UiInput type="number" min={30} value={cmdTtlSeconds} onChange={(e) => setCmdTtlSeconds(e.target.value)} />
          </label>
        </form>
      </UiModal>
    </div>
  );
}

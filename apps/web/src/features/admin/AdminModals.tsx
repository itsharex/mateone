import { useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Play, XCircle } from 'lucide-react';
import { useI18n } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { UiButton, UiInput, UiModal, UiSelect } from '../../components/ui';
import type { ManagedCloudModelView } from '../models/types';
import { SCOPE_PRESETS, type ProbeModelResult, type Tenant } from './adminTypes';
import { CLOUD_PROVIDER_PRESETS, normalizeUpstreamBaseUrl } from './cloudProviderPresets';

export interface AdminModalsProps {
  t?: (key: string) => string;
  isZh?: boolean;
  selectedTenant: Tenant | null;
  submitting: boolean;
  tenantModalOpen: boolean;
  setTenantModalOpen: (v: boolean) => void;
  slug: string;
  setSlug: (v: string) => void;
  tenantName: string;
  setTenantName: (v: string) => void;
  tenantPlan: string;
  setTenantPlan: (v: string) => void;
  handleCreateTenant: (e?: FormEvent) => Promise<void>;
  memberModalOpen: boolean;
  setMemberModalOpen: (v: boolean) => void;
  memberAccountId: string;
  setMemberAccountId: (v: string) => void;
  memberRole: string;
  setMemberRole: (v: string) => void;
  handleAddMember: (e?: FormEvent) => Promise<void>;
  keyModalOpen: boolean;
  setKeyModalOpen: (v: boolean) => void;
  keyName: string;
  setKeyName: (v: string) => void;
  keyScopes: string;
  setKeyScopes: (v: string) => void;
  keyExpiryDays: string;
  setKeyExpiryDays: (v: string) => void;
  handleIssueApiKey: (e?: FormEvent) => Promise<void>;
  auditModalOpen: boolean;
  setAuditModalOpen: (v: boolean) => void;
  auditAction: string;
  setAuditAction: (v: string) => void;
  auditResource: string;
  setAuditResource: (v: string) => void;
  auditOutcome: string;
  setAuditOutcome: (v: string) => void;
  handleAppendAuditEvent: (e?: FormEvent) => Promise<void>;
  edgeModalOpen: boolean;
  setEdgeModalOpen: (v: boolean) => void;
  edgeSource: string;
  setEdgeSource: (v: string) => void;
  edgeTarget: string;
  setEdgeTarget: (v: string) => void;
  edgeRelation: string;
  setEdgeRelation: (v: string) => void;
  handleLinkMemoryEdge: (e?: FormEvent) => Promise<void>;
  saasModalOpen: boolean;
  setSaasModalOpen: (v: boolean) => void;
  editingCloudModel: ManagedCloudModelView | null;
  cmModelId: string;
  setCmModelId: (v: string) => void;
  cmDisplayName: string;
  setCmDisplayName: (v: string) => void;
  cmVendor: string;
  setCmVendor: (v: string) => void;
  cmProtocol: string;
  setCmProtocol: (v: string) => void;
  cmBaseUrl: string;
  setCmBaseUrl: (v: string) => void;
  cmApiKey: string;
  setCmApiKey: (v: string) => void;
  cmInRate: string;
  setCmInRate: (v: string) => void;
  cmOutRate: string;
  setCmOutRate: (v: string) => void;
  cmContext: string;
  setCmContext: (v: string) => void;
  cmThinking: boolean;
  setCmThinking: (v: boolean) => void;
  cmVision: boolean;
  setCmVision: (v: boolean) => void;
  cmEnabled: boolean;
  setCmEnabled: (v: boolean) => void;
  handleSaveCloudModel: (e?: FormEvent) => Promise<void>;
}

export function AdminModals(p: AdminModalsProps) {
  const { t } = useI18n();
  const { selectedTenant, submitting } = p;
  const [modalTest, setModalTest] = useState<{ status: 'testing' | 'ok' | 'error'; text: string } | null>(null);
  const normalizedCmUrl = normalizeUpstreamBaseUrl(p.cmBaseUrl);
  const cmUrlChanged = p.cmBaseUrl.trim().length > 0 && normalizedCmUrl !== p.cmBaseUrl.trim().replace(/\/+$/, '');

  async function handleModalLiveTest() {
    if (!normalizedCmUrl || !p.cmModelId.trim()) return;
    setModalTest({ status: 'testing', text: '' });
    try {
      const res = await apiRequest<ProbeModelResult>('/api/v1/billing/managed-models/test', {
        method: 'POST',
        body: JSON.stringify({
          modelId: p.editingCloudModel?.modelId || undefined,
          protocolType: p.cmProtocol,
          upstreamBaseUrl: normalizedCmUrl,
          apiKey: p.cmApiKey.trim() || undefined,
          upstreamModelId: p.cmModelId.trim(),
        }),
      });
      setModalTest(
        res.ok
          ? { status: 'ok', text: `OK · ${res.latencyMs}ms${res.replyPreview ? ` · ${res.replyPreview}` : ''}` }
          : { status: 'error', text: res.errorMessage || `HTTP ${res.httpStatus}` },
      );
    } catch (err) {
      setModalTest({ status: 'error', text: err instanceof Error ? err.message : 'Test failed' });
    }
  }
  return (
    <>
      <UiModal
        open={p.tenantModalOpen}
        onClose={() => p.setTenantModalOpen(false)}
        size="md"
        title={t('admin.newTenantBtn')}
        subtitle={t('admin.createTenantDesc')}
        footer={
          <>
            <UiButton variant="secondary" size="sm" onClick={() => p.setTenantModalOpen(false)}>
              {t('common.cancel')}
            </UiButton>
            <UiButton
              variant="primary"
              size="sm"
              disabled={submitting || !p.slug.trim() || !p.tenantName.trim()}
              onClick={() => void p.handleCreateTenant()}
            >
              {t('common.save')}
            </UiButton>
          </>
        }
      >
        <form onSubmit={(e) => void p.handleCreateTenant(e)} className="space-y-3 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Slug
              </span>
              <UiInput autoFocus value={p.slug} onChange={(e) => p.setSlug(e.target.value)} placeholder="acme-ai" className="font-mono" />
            </label>
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('admin.planLabel')}
              </span>
              <UiSelect
                variant="field"
                ariaLabel={t('admin.planLabel')}
                value={p.tenantPlan}
                onChange={p.setTenantPlan}
                options={[
                  { value: 'enterprise', label: 'Enterprise' },
                  { value: 'team', label: 'Team' },
                  { value: 'pro', label: 'Pro' },
                ]}
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              {t('admin.orgNameLabel')}
            </span>
            <UiInput value={p.tenantName} onChange={(e) => p.setTenantName(e.target.value)} placeholder="Acme Engineering" />
          </label>
        </form>
      </UiModal>

      <UiModal
        open={p.memberModalOpen}
        onClose={() => p.setMemberModalOpen(false)}
        size="md"
        title={t('admin.addMemberBtn')}
        subtitle={selectedTenant?.name}
        footer={
          <>
            <UiButton variant="secondary" size="sm" onClick={() => p.setMemberModalOpen(false)}>
              {t('common.cancel')}
            </UiButton>
            <UiButton
              variant="primary"
              size="sm"
              disabled={submitting || !p.memberAccountId.trim()}
              onClick={() => void p.handleAddMember()}
            >
              {t('common.save')}
            </UiButton>
          </>
        }
      >
        <form onSubmit={(e) => void p.handleAddMember(e)} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              Account ID
            </span>
            <UiInput
              autoFocus
              value={p.memberAccountId}
              onChange={(e) => p.setMemberAccountId(e.target.value)}
              placeholder="acct_..."
              className="font-mono"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              RBAC Role
            </span>
            <UiSelect
              variant="field"
              ariaLabel="RBAC Role"
              value={p.memberRole}
              onChange={p.setMemberRole}
              options={[
                { value: 'ADMIN', label: 'ADMIN' },
                { value: 'MEMBER', label: 'MEMBER' },
                { value: 'VIEWER', label: 'VIEWER' },
                { value: 'BOT', label: 'BOT' },
              ]}
            />
          </label>
        </form>
      </UiModal>

      <UiModal
        open={p.keyModalOpen}
        onClose={() => p.setKeyModalOpen(false)}
        size="md"
        title={t('admin.issueKeyBtn')}
        subtitle={selectedTenant?.name}
        footer={
          <>
            <UiButton variant="secondary" size="sm" onClick={() => p.setKeyModalOpen(false)}>
              {t('common.cancel')}
            </UiButton>
            <UiButton
              variant="primary"
              size="sm"
              disabled={submitting || !p.keyName.trim()}
              onClick={() => void p.handleIssueApiKey()}
            >
              {t('common.save')}
            </UiButton>
          </>
        }
      >
        <form onSubmit={(e) => void p.handleIssueApiKey(e)} className="space-y-3 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('admin.keyNameLabel')}
              </span>
              <UiInput autoFocus value={p.keyName} onChange={(e) => p.setKeyName(e.target.value)} placeholder="GitHub CI Runner" />
            </label>
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('admin.expiryLabel')}
              </span>
              <UiSelect
                variant="field"
                ariaLabel={t('admin.expiryLabel')}
                value={p.keyExpiryDays}
                onChange={p.setKeyExpiryDays}
                options={[
                  { value: '30', label: '30 days' },
                  { value: '90', label: '90 days' },
                  { value: '365', label: '365 days' },
                ]}
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              Scopes JSON
            </span>
            <UiInput value={p.keyScopes} onChange={(e) => p.setKeyScopes(e.target.value)} className="font-mono" />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {SCOPE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => p.setKeyScopes(preset)}
                className="mo-hover cursor-pointer rounded-full border px-2 py-0.5 font-mono text-[10px]"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
              >
                {preset}
              </button>
            ))}
          </div>
        </form>
      </UiModal>

      <UiModal
        open={p.auditModalOpen}
        onClose={() => p.setAuditModalOpen(false)}
        size="md"
        title={t('admin.recordAuditBtn')}
        subtitle={selectedTenant?.name}
        footer={
          <>
            <UiButton variant="secondary" size="sm" onClick={() => p.setAuditModalOpen(false)}>
              {t('common.cancel')}
            </UiButton>
            <UiButton
              variant="primary"
              size="sm"
              disabled={submitting || !p.auditAction.trim()}
              onClick={() => void p.handleAppendAuditEvent()}
            >
              {t('common.save')}
            </UiButton>
          </>
        }
      >
        <form onSubmit={(e) => void p.handleAppendAuditEvent(e)} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              Action
            </span>
            <UiInput autoFocus value={p.auditAction} onChange={(e) => p.setAuditAction(e.target.value)} className="font-mono" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Resource Type
              </span>
              <UiInput value={p.auditResource} onChange={(e) => p.setAuditResource(e.target.value)} />
            </label>
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Outcome
              </span>
              <UiSelect
                variant="field"
                ariaLabel="Outcome"
                value={p.auditOutcome}
                onChange={p.setAuditOutcome}
                options={[
                  { value: 'success', label: 'success' },
                  { value: 'denied', label: 'denied' },
                ]}
              />
            </label>
          </div>
        </form>
      </UiModal>

      <UiModal
        open={p.edgeModalOpen}
        onClose={() => p.setEdgeModalOpen(false)}
        size="md"
        title={t('admin.linkGraphBtn')}
        subtitle={t('admin.graphDesc')}
        footer={
          <>
            <UiButton variant="secondary" size="sm" onClick={() => p.setEdgeModalOpen(false)}>
              {t('common.cancel')}
            </UiButton>
            <UiButton
              variant="primary"
              size="sm"
              disabled={submitting || !p.edgeSource.trim() || !p.edgeTarget.trim()}
              onClick={() => void p.handleLinkMemoryEdge()}
            >
              {t('common.save')}
            </UiButton>
          </>
        }
      >
        <form onSubmit={(e) => void p.handleLinkMemoryEdge(e)} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              Source Memory ID
            </span>
            <UiInput
              autoFocus
              value={p.edgeSource}
              onChange={(e) => p.setEdgeSource(e.target.value)}
              placeholder="mem_..."
              className="font-mono"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              Target Memory ID
            </span>
            <UiInput
              value={p.edgeTarget}
              onChange={(e) => p.setEdgeTarget(e.target.value)}
              placeholder="mem_..."
              className="font-mono"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              Relation
            </span>
            <UiSelect
              variant="field"
              ariaLabel="Relation"
              value={p.edgeRelation}
              onChange={p.setEdgeRelation}
              options={[
                { value: 'RELATES_TO', label: 'RELATES_TO' },
                { value: 'DEPENDS_ON', label: 'DEPENDS_ON' },
                { value: 'SUPERSEDES', label: 'SUPERSEDES' },
                { value: 'CONTRADICTS', label: 'CONTRADICTS' },
              ]}
            />
          </label>
        </form>
      </UiModal>

      <UiModal
        open={p.saasModalOpen}
        onClose={() => {
          setModalTest(null);
          p.setSaasModalOpen(false);
        }}
        size="lg"
        title={p.editingCloudModel ? t('admin.modalCloudConfigure') : t('admin.modalCloudAdd')}
        subtitle={t('admin.modalCloudSub')}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UiButton
                variant="pill"
                disabled={modalTest?.status === 'testing' || !normalizedCmUrl || !p.cmModelId.trim()}
                onClick={() => void handleModalLiveTest()}
              >
                {modalTest?.status === 'testing' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                <span>{t('admin.cloudImportTestBtn')}</span>
              </UiButton>
              {modalTest?.status === 'ok' && (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-500">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{modalTest.text}</span>
                </span>
              )}
              {modalTest?.status === 'error' && (
                <span className="inline-flex max-w-[220px] items-center gap-1 truncate text-[11px] text-red-500" title={modalTest.text}>
                  <XCircle className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{modalTest.text}</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <UiButton
                variant="secondary"
                size="sm"
                onClick={() => {
                  setModalTest(null);
                  p.setSaasModalOpen(false);
                }}
              >
                {t('common.cancel')}
              </UiButton>
              <UiButton
                variant="primary"
                size="sm"
                disabled={submitting || !p.cmModelId.trim() || !p.cmBaseUrl.trim()}
                onClick={() => void p.handleSaveCloudModel()}
              >
                {t('common.save')}
              </UiButton>
            </div>
          </div>
        }
      >
        <form onSubmit={(e) => void p.handleSaveCloudModel(e)} className="space-y-3 text-xs">
          {!p.editingCloudModel && (
            <label className="block space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('admin.cloudCatalogPresetQuickFill')}
              </span>
              <UiSelect
                variant="field"
                ariaLabel="Preset"
                value=""
                onChange={(presetId) => {
                  const found = CLOUD_PROVIDER_PRESETS.find((x) => x.id === presetId);
                  if (!found) return;
                  p.setCmVendor(found.vendor);
                  p.setCmProtocol(found.defaultProtocol);
                  p.setCmBaseUrl(found.defaultBaseUrl);
                  if (found.models[0]) {
                    p.setCmModelId(found.models[0].modelId);
                    p.setCmDisplayName(found.models[0].displayName);
                    p.setCmInRate(String(found.models[0].inputPerMtok));
                    p.setCmOutRate(String(found.models[0].outputPerMtok));
                    p.setCmContext(String(found.models[0].contextWindow));
                    p.setCmThinking(found.models[0].supportsThinking);
                    p.setCmVision(found.models[0].supportsVision);
                  }
                }}
                options={[
                  { value: '', label: t('admin.cloudCatalogPresetPlaceholder') },
                  ...CLOUD_PROVIDER_PRESETS.filter((x) => x.id !== 'custom').map((x) => ({
                    value: x.id,
                    label: `${x.name} (${x.defaultProtocol})`,
                  })),
                ]}
              />
            </label>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Model ID
              </span>
              <UiInput value={p.cmModelId} onChange={(e) => p.setCmModelId(e.target.value)} placeholder="gpt-5.4" className="font-mono" />
            </label>
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('admin.fieldDisplayName')}
              </span>
              <UiInput value={p.cmDisplayName} onChange={(e) => p.setCmDisplayName(e.target.value)} placeholder="GPT-5.4" />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Vendor
              </span>
              <UiInput value={p.cmVendor} onChange={(e) => p.setCmVendor(e.target.value)} placeholder="openai" />
            </label>
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Wire Protocol
              </span>
              <UiSelect
                variant="field"
                ariaLabel="Wire Protocol"
                value={p.cmProtocol}
                onChange={p.setCmProtocol}
                options={[
                  { value: 'openai-responses', label: 'openai-responses' },
                  { value: 'openai-chat', label: 'openai-chat' },
                  { value: 'anthropic', label: 'anthropic' },
                ]}
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              Upstream Base URL
            </span>
            <UiInput value={p.cmBaseUrl} onChange={(e) => p.setCmBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" className="font-mono" />
            {cmUrlChanged && (
              <div className="text-[10px] text-emerald-500">
                {t('admin.cloudImportNormalizedHint', { url: normalizedCmUrl })}
              </div>
            )}
          </label>
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              Upstream API Key {p.editingCloudModel ? t('admin.keepExistingKey') : ''}
            </span>
            <UiInput
              type="password"
              value={p.cmApiKey}
              onChange={(e) => p.setCmApiKey(e.target.value)}
              placeholder="sk-..."
              className="font-mono"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Input $/1M
              </span>
              <UiInput value={p.cmInRate} onChange={(e) => p.setCmInRate(e.target.value)} className="font-mono" />
            </label>
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Output $/1M
              </span>
              <UiInput value={p.cmOutRate} onChange={(e) => p.setCmOutRate(e.target.value)} className="font-mono" />
            </label>
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Context Window
              </span>
              <UiInput value={p.cmContext} onChange={(e) => p.setCmContext(e.target.value)} className="font-mono" />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-4 pt-1">
            <label className="flex cursor-pointer items-center gap-1.5" style={{ color: 'var(--mo-fg-secondary)' }}>
              <input type="checkbox" checked={p.cmThinking} onChange={(e) => p.setCmThinking(e.target.checked)} />
              <span>Thinking</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5" style={{ color: 'var(--mo-fg-secondary)' }}>
              <input type="checkbox" checked={p.cmVision} onChange={(e) => p.setCmVision(e.target.checked)} />
              <span>Vision</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5" style={{ color: 'var(--mo-fg-secondary)' }}>
              <input type="checkbox" checked={p.cmEnabled} onChange={(e) => p.setCmEnabled(e.target.checked)} />
              <span>{t('admin.enableBtn')}</span>
            </label>
          </div>
        </form>
      </UiModal>
    </>
  );
}

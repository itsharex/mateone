import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Play,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { UiInput, UiTextarea } from '../../components/ui';
import { useI18n } from '../../i18n';
import { sshTransport } from './sshTransport';
import type { ReviewDecision, ReviewProposal, RiskLevel } from './sshTypes';

export interface AdversarialReviewPanelProps {
  reviews: ReviewProposal[];
  activeHostIds: string[];
  highlightedReviewId?: string | null;
  onPropose: (hostIds: string[], title: string, command: string) => Promise<ReviewProposal | void>;
  onDecide: (reviewId: string, decision: ReviewDecision) => Promise<void>;
  onExecuted?: () => Promise<void> | void;
}

function riskBadgeClass(risk: RiskLevel): string {
  switch (risk) {
    case 'critical':
      return 'bg-red-500/20 text-red-600 dark:text-red-300 border-red-500/40';
    case 'high':
      return 'bg-orange-500/20 text-orange-600 dark:text-orange-300 border-orange-500/40';
    case 'medium':
      return 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40';
    default:
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
}

export function AdversarialReviewPanel({
  reviews,
  activeHostIds,
  highlightedReviewId,
  onPropose,
  onDecide,
  onExecuted,
}: AdversarialReviewPanelProps) {
  const { t } = useI18n();
  const [draftCmd, setDraftCmd] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [revisedCmd, setRevisedCmd] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [execResults, setExecResults] = useState<Record<string, { ok: boolean; summary: string; output: string }>>({});
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrolledIdRef = useRef<string | null>(null);

  const handleExecuteReview = async (rev: ReviewProposal) => {
    const targets = rev.hostIds.filter((id) => id && id !== 'local-preview');
    if (targets.length === 0) {
      setExecResults((prev) => ({
        ...prev,
        [rev.id]: {
          ok: false,
          summary: t('ssh.review.noRemoteHost'),
          output: '',
        },
      }));
      return;
    }
    setExecutingId(rev.id);
    try {
      if (targets.length > 1) {
        const res = await sshTransport.batchExec(targets, rev.proposedCommand, rev.id);
        const okCount = res.filter((r) => r.ok).length;
        const lines = res
          .map((r) => `[${r.hostId}] exit ${r.exitCode} (${r.durationMs}ms)\n${r.error || r.stdout || r.stderr || '(no output)'}`)
          .join('\n\n');
        setExecResults((prev) => ({
          ...prev,
          [rev.id]: {
            ok: okCount === res.length,
            summary: `${okCount}/${res.length} OK`,
            output: lines,
          },
        }));
      } else {
        const res = await sshTransport.pushExecScript(targets[0], rev.proposedCommand, rev.id);
        setExecResults((prev) => ({
          ...prev,
          [rev.id]: {
            ok: res.exitCode === 0,
            summary: `exit ${res.exitCode} · ${res.durationMs}ms`,
            output: res.stdout || res.stderr || '(no output)',
          },
        }));
      }
      await onExecuted?.();
    } catch (err) {
      setExecResults((prev) => ({
        ...prev,
        [rev.id]: {
          ok: false,
          summary: 'error',
          output: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setExecutingId(null);
    }
  };

  useEffect(() => {
    if (!highlightedReviewId || scrolledIdRef.current === highlightedReviewId) return;
    const el = cardRefs.current[highlightedReviewId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      scrolledIdRef.current = highlightedReviewId;
    }
  }, [highlightedReviewId, reviews]);

  const handleCopyId = (reviewId: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(reviewId).catch(() => undefined);
    }
    setCopiedId(reviewId);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === reviewId ? null : cur));
    }, 1500);
  };

  const handleAnalyze = async () => {
    const cmd = draftCmd.trim();
    if (!cmd || submitting) return;
    setSubmitting(true);
    try {
      await onPropose(activeHostIds.length > 0 ? activeHostIds : ['local-preview'], '', cmd);
      setDraftCmd('');
    } finally {
      setSubmitting(false);
    }
  };

  const sortedReviews = useMemo(
    () =>
      [...reviews].sort((a, b) => {
        if (a.status === 'pending_review' && b.status !== 'pending_review') return -1;
        if (b.status === 'pending_review' && a.status !== 'pending_review') return 1;
        return b.updatedAtMs - a.updatedAtMs;
      }),
    [reviews],
  );

  return (
    <div data-testid="ssh-review-panel" className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-4 text-xs">
      {/* Propose Card */}
      <div
        className="space-y-2.5 rounded-2xl border p-4"
        style={{
          backgroundColor: 'var(--mo-bg-surface)',
          borderColor: 'var(--mo-border-default)',
        }}
      >
        <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
          <ShieldAlert className="h-4 w-4 text-amber-500" />
          <span>{t('ssh.review.proposeTitle')}</span>
        </div>
        <UiTextarea
          data-testid="ssh-review-command-input"
          rows={3}
          value={draftCmd}
          onChange={(e) => setDraftCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleAnalyze();
            }
          }}
          placeholder={t('ssh.review.commandPlaceholder')}
          className="font-mono"
        />
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="ssh-review-analyze-btn"
            disabled={!draftCmd.trim() || submitting}
            onClick={() => void handleAnalyze()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-medium disabled:opacity-50"
            style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>{t('ssh.review.analyze')}</span>
          </button>
        </div>
      </div>

      {/* Review Cards */}
      {sortedReviews.length === 0 ? (
        <div
          className="flex flex-col items-center gap-2 rounded-2xl border border-dashed py-12 text-center"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
        >
          <ShieldCheck className="h-6 w-6 opacity-60" />
          <span>{t('ssh.review.empty')}</span>
        </div>
      ) : (
        <div className="space-y-3">
          {sortedReviews.map((rev) => {
            const riskyLines = new Set(rev.critiques.map((c) => c.lineNumber));
            const isEditing = editingId === rev.id;
            return (
              <div
                key={rev.id}
                ref={(node) => {
                  cardRefs.current[rev.id] = node;
                }}
                data-testid="ssh-review-card"
                data-review-id={rev.id}
                className={`space-y-3 rounded-2xl border p-4 transition-shadow ${
                  highlightedReviewId === rev.id ? 'ring-2 ring-amber-500/60' : ''
                }`}
                style={{
                  backgroundColor: 'var(--mo-bg-surface)',
                  borderColor:
                    rev.riskLevel === 'critical'
                      ? 'rgb(239 68 68 / 0.5)'
                      : rev.status === 'pending_review'
                        ? 'rgb(245 158 11 / 0.45)'
                        : 'var(--mo-border-default)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase ${riskBadgeClass(
                        rev.riskLevel,
                      )}`}
                    >
                      {rev.riskLevel}
                    </span>
                    <span className="text-[13px] font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                      {rev.title}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 font-mono text-[10px]"
                      style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
                    >
                      {rev.status}
                    </span>
                    {rev.status === 'modified' && rev.originalCommand !== rev.proposedCommand && (
                      <span className="rounded-full border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-600 dark:text-sky-300">
                        {t('ssh.review.revisedBadge')}
                      </span>
                    )}
                    <button
                      type="button"
                      data-testid="ssh-review-id-badge"
                      onClick={() => handleCopyId(rev.id)}
                      title={t('ssh.review.copyId')}
                      className="mo-hover inline-flex cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px]"
                      style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
                    >
                      <span>{rev.id}</span>
                      {copiedId === rev.id ? (
                        <Check className="h-2.5 w-2.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-2.5 w-2.5" />
                      )}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {rev.hostIds.map((hid) => (
                      <span
                        key={hid}
                        className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                        style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
                      >
                        {hid}
                      </span>
                    ))}
                  </div>
                </div>

                {rev.blockedByPolicy && (
                  <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-500">
                    <ShieldBan className="h-4 w-4 shrink-0" />
                    <span className="font-medium">{t('ssh.review.blockedPolicy')}</span>
                  </div>
                )}

                {/* Command with risky line highlights */}
                <div
                  className="overflow-x-auto rounded-xl border font-mono text-[11.5px]"
                  style={{
                    backgroundColor: 'var(--mo-bg-canvas)',
                    borderColor: 'var(--mo-border-default)',
                  }}
                >
                  {rev.proposedCommand.split('\n').map((line, i) => {
                    const lineNo = i + 1;
                    const flagged = riskyLines.has(lineNo);
                    return (
                      <div
                        key={lineNo}
                        className={`flex gap-3 px-3 py-1 ${
                          flagged ? 'bg-red-500/15 text-red-600 dark:text-red-300' : ''
                        }`}
                      >
                        <span className="w-5 shrink-0 select-none text-right opacity-45">{lineNo}</span>
                        <span className="whitespace-pre-wrap break-all">{line}</span>
                      </div>
                    );
                  })}
                </div>

                {/* Red-team Critiques */}
                {rev.critiques.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--mo-fg-secondary)' }}>
                      {t('ssh.review.critiques')} ({rev.critiques.length})
                    </div>
                    {rev.critiques.map((c) => (
                      <div
                        key={c.id}
                        className="rounded-xl border px-3 py-2"
                        style={{
                          backgroundColor: 'var(--mo-composer-bg)',
                          borderColor: 'var(--mo-border-default)',
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                          <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                            L{c.lineNumber} · {c.title}
                          </span>
                        </div>
                        <p className="mt-1 opacity-85" style={{ color: 'var(--mo-fg-secondary)' }}>
                          {c.failureMode}
                        </p>
                        <p className="mt-0.5 text-emerald-600 dark:text-emerald-400">
                          → {c.mitigation}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Dry-Run Impact */}
                <div
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border px-3 py-2 text-[11px]"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                >
                  <span className="font-medium">{t('ssh.review.impact')}:</span>
                  <span
                    className={
                      rev.dryRunImpact.reversible
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'font-semibold text-red-500'
                    }
                  >
                    {rev.dryRunImpact.reversible ? t('ssh.review.reversible') : t('ssh.review.irreversible')}
                  </span>
                  {rev.dryRunImpact.affectedPaths.length > 0 && (
                    <span>
                      {t('ssh.review.paths')}:{' '}
                      <code className="font-mono">{rev.dryRunImpact.affectedPaths.join(', ')}</code>
                    </span>
                  )}
                  {rev.dryRunImpact.affectedServices.length > 0 && (
                    <span>
                      {t('ssh.review.services')}:{' '}
                      <code className="font-mono">{rev.dryRunImpact.affectedServices.join(', ')}</code>
                    </span>
                  )}
                </div>

                {/* Unified Diff */}
                {rev.unifiedDiff && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--mo-fg-secondary)' }}>
                      {t('ssh.review.diff')}
                    </div>
                    <pre
                      className="overflow-x-auto rounded-xl border p-2.5 font-mono text-[11px] leading-relaxed"
                      style={{
                        backgroundColor: 'var(--mo-bg-canvas)',
                        borderColor: 'var(--mo-border-default)',
                      }}
                    >
                      {rev.unifiedDiff.split('\n').map((l, idx) => (
                        <div
                          key={idx}
                          className={
                            l.startsWith('+') && !l.startsWith('+++')
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                              : l.startsWith('-') && !l.startsWith('---')
                                ? 'bg-red-500/15 text-red-600 dark:text-red-300'
                                : 'opacity-75'
                          }
                        >
                          {l}
                        </div>
                      ))}
                    </pre>
                  </div>
                )}

                {/* Modify inline editor */}
                {isEditing && (
                  <div className="space-y-2">
                    <UiTextarea
                      rows={3}
                      value={revisedCmd}
                      onChange={(e) => setRevisedCmd(e.target.value)}
                      className="font-mono"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="mo-hover h-7 cursor-pointer rounded-full border px-3 text-[11px]"
                        style={{ borderColor: 'var(--mo-border-default)' }}
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void onDecide(rev.id, {
                            action: 'modify',
                            revisedCommand: revisedCmd,
                            note: notes[rev.id] ?? '',
                          });
                          setEditingId(null);
                        }}
                        className="h-7 cursor-pointer rounded-full px-3 text-[11px] font-medium"
                        style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
                      >
                        {t('ssh.review.modify')}
                      </button>
                    </div>
                  </div>
                )}

                {/* Human decision controls */}
                {rev.status === 'pending_review' && !isEditing && (
                  <div className="flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: 'var(--mo-border-default)' }}>
                    <UiInput
                      value={notes[rev.id] ?? ''}
                      onChange={(e) => setNotes((p) => ({ ...p, [rev.id]: e.target.value }))}
                      placeholder={t('ssh.review.notePlaceholder')}
                      className="h-8 min-w-[180px] flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(rev.id);
                        setRevisedCmd(rev.proposedCommand);
                      }}
                      className="mo-hover inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border px-3 text-[11px] font-medium"
                      style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                    >
                      <Edit3 className="h-3 w-3" />
                      <span>{t('ssh.review.modify')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void onDecide(rev.id, { action: 'reject', note: notes[rev.id] ?? '' })
                      }
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-red-500/40 bg-red-500/10 px-3 text-[11px] font-medium text-red-500 hover:bg-red-500/20"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>{t('ssh.review.reject')}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="ssh-review-approve-btn"
                      disabled={rev.blockedByPolicy}
                      title={rev.blockedByPolicy ? t('ssh.review.blockedPolicy') : undefined}
                      onClick={() =>
                        void onDecide(rev.id, { action: 'approve', note: notes[rev.id] ?? '' })
                      }
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-emerald-600 px-3.5 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{t('ssh.review.approve')}</span>
                    </button>
                  </div>
                )}

                {rev.blockedByPolicy && rev.status !== 'pending_review' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3" style={{ borderColor: 'var(--mo-border-default)' }}>
                    <span className="text-[11px] text-red-500">{t('ssh.review.blockedPolicy')}</span>
                    <button
                      type="button"
                      disabled
                      data-testid="ssh-review-approve-blocked-btn"
                      title={t('ssh.review.blockedPolicy')}
                      className="inline-flex h-8 cursor-not-allowed items-center gap-1 rounded-full bg-emerald-600 px-3.5 text-[11px] font-medium text-white opacity-40"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{t('ssh.review.approve')}</span>
                    </button>
                  </div>
                )}

                {(rev.status === 'approved' || rev.status === 'modified') && !rev.blockedByPolicy && !isEditing && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3" style={{ borderColor: 'var(--mo-border-default)' }}>
                    <span className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      {t('ssh.review.readyToExecute')}
                    </span>
                    <button
                      type="button"
                      data-testid="ssh-review-execute-btn"
                      disabled={executingId === rev.id}
                      onClick={() => void handleExecuteReview(rev)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-sky-600 px-3.5 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-45"
                    >
                      <Play className="h-3 w-3" />
                      <span>{executingId === rev.id ? t('ssh.review.executing') : t('ssh.review.executeNow')}</span>
                    </button>
                  </div>
                )}

                {execResults[rev.id] && (
                  <div
                    className={`space-y-1 rounded-xl border p-2.5 text-[11px] ${
                      execResults[rev.id].ok
                        ? 'border-emerald-500/35 bg-emerald-500/10'
                        : 'border-red-500/35 bg-red-500/10'
                    }`}
                  >
                    <div className="font-semibold">
                      {t('ssh.review.execResult')}: {execResults[rev.id].summary}
                    </div>
                    {execResults[rev.id].output && (
                      <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-[10.5px]">
                        {execResults[rev.id].output}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

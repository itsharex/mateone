import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  ShieldAlert,
  ShieldBan,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { sshTransport } from './sshTransport';
import type { ReviewProposal, ReviewStatus, RiskLevel } from './sshTypes';

export interface InlineSshReviewTicket {
  reviewId: string;
  riskLevel: RiskLevel;
  title: string;
  command: string;
  critiqueCount: number;
  blockedByPolicy: boolean;
  status: ReviewStatus;
}

interface RawToolLike {
  name?: string;
  toolName?: string;
  output?: string;
  outputPreview?: string;
}

function normalizeRiskLevel(raw: unknown): RiskLevel {
  const s = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (s === 'critical' || s === 'high' || s === 'medium' || s === 'safe') {
    return s;
  }
  return 'high';
}

function normalizeReviewStatus(raw: unknown): ReviewStatus {
  const s = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (
    s === 'pending_review' ||
    s === 'approved' ||
    s === 'modified' ||
    s === 'rejected' ||
    s === 'executed'
  ) {
    return s;
  }
  return 'pending_review';
}

function parseCandidateObject(obj: Record<string, unknown>): InlineSshReviewTicket | null {
  const statusRaw = typeof obj.status === 'string' ? obj.status.toLowerCase() : '';
  const reviewId =
    typeof obj.reviewId === 'string' && obj.reviewId.trim()
      ? obj.reviewId.trim()
      : typeof obj.review_id === 'string' && obj.review_id.trim()
        ? obj.review_id.trim()
        : '';
  if (!reviewId) return null;
  if (statusRaw && statusRaw !== 'review_required' && statusRaw !== 'pending_review') {
    return null;
  }
  const command =
    typeof obj.command === 'string'
      ? obj.command
      : typeof obj.proposedCommand === 'string'
        ? obj.proposedCommand
        : typeof obj.proposed_command === 'string'
          ? obj.proposed_command
          : '';
  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim()
      : command.split('\n')[0]?.slice(0, 64) || reviewId;
  const critiques = Array.isArray(obj.critiques) ? obj.critiques : [];
  return {
    reviewId,
    riskLevel: normalizeRiskLevel(obj.riskLevel ?? obj.risk_level),
    title,
    command,
    critiqueCount: critiques.length,
    blockedByPolicy: Boolean(obj.blockedByPolicy ?? obj.blocked_by_policy),
    status: 'pending_review',
  };
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function collectTicketsFromPayload(raw: string, out: Map<string, InlineSshReviewTicket>): void {
  const parsed = tryParseJson(raw);
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const direct = parseCandidateObject(obj);
    if (direct && !out.has(direct.reviewId)) {
      out.set(direct.reviewId, direct);
      return;
    }
    // Unwrap MCP content: [{ type: 'text', text: '...' }]
    if (Array.isArray(obj.content)) {
      for (const item of obj.content) {
        if (item && typeof item === 'object') {
          const text = (item as Record<string, unknown>).text;
          if (typeof text === 'string') {
            collectTicketsFromPayload(text, out);
          }
        }
      }
    }
    // Unwrap nested result/proposal objects
    for (const key of ['result', 'data', 'proposal']) {
      const nested = obj[key];
      if (nested && typeof nested === 'object') {
        const ticket = parseCandidateObject(nested as Record<string, unknown>);
        if (ticket && !out.has(ticket.reviewId)) {
          out.set(ticket.reviewId, ticket);
        }
      }
    }
    if (typeof obj.text === 'string') {
      collectTicketsFromPayload(obj.text, out);
    }
  }

  // Fallback regex for truncated previews containing review_required + rev_...
  if (raw.includes('review_required') || raw.includes('pending_review')) {
    const idMatch = raw.match(/"review(?:Id|_id)"\s*:\s*"(rev_[a-zA-Z0-9_-]+)"/);
    if (idMatch?.[1] && !out.has(idMatch[1])) {
      const riskMatch = raw.match(/"risk(?:Level|_level)"\s*:\s*"(critical|high|medium|safe)"/i);
      const titleMatch = raw.match(/"title"\s*:\s*"([^"\\]*)"/);
      out.set(idMatch[1], {
        reviewId: idMatch[1],
        riskLevel: normalizeRiskLevel(riskMatch?.[1]),
        title: titleMatch?.[1]?.trim() || idMatch[1],
        command: '',
        critiqueCount: 0,
        blockedByPolicy: /"blocked(?:ByPolicy|_by_policy)"\s*:\s*true/.test(raw),
        status: 'pending_review',
      });
    }
  }
}

export function extractSshReviewTickets(
  tools: RawToolLike[],
  contentText?: string,
): InlineSshReviewTicket[] {
  const map = new Map<string, InlineSshReviewTicket>();
  for (const tool of tools) {
    const rawName = (tool.name ?? tool.toolName ?? '').toLowerCase();
    const rawOut = tool.output ?? tool.outputPreview ?? '';
    if (!rawOut) continue;
    if (rawName && !rawName.includes('ssh') && !rawOut.includes('review_required') && !rawOut.includes('rev_')) {
      continue;
    }
    collectTicketsFromPayload(rawOut, map);
  }
  if (contentText && contentText.includes('review_required')) {
    collectTicketsFromPayload(contentText, map);
  }
  return Array.from(map.values());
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

export function openSshReviewDeepLink(reviewId: string): void {
  const nextUrl = `/ssh?tab=review&reviewId=${encodeURIComponent(reviewId)}`;
  window.history.pushState({ section: 'ssh', sessionId: null }, '', nextUrl);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.dispatchEvent(new Event('mateone:ssh-route'));
}

export function SshInlineChatReviewCard({ tickets }: { tickets: InlineSshReviewTicket[] }) {
  const { t } = useI18n();
  const [liveMap, setLiveMap] = useState<Record<string, ReviewProposal>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const idsKey = useMemo(() => tickets.map((tk) => tk.reviewId).sort().join(','), [tickets]);

  useEffect(() => {
    if (tickets.length === 0) return;
    let cancelled = false;
    void sshTransport
      .listReviews()
      .then((items) => {
        if (cancelled || !Array.isArray(items)) return;
        const next: Record<string, ReviewProposal> = {};
        for (const item of items) {
          next[item.id] = item;
        }
        setLiveMap(next);
      })
      .catch(() => {
        // Keep ticket snapshot if runtime is unreachable
      });
    return () => {
      cancelled = true;
    };
  }, [idsKey, tickets.length]);

  if (tickets.length === 0) return null;

  const handleDecide = async (reviewId: string, action: 'approve' | 'reject', continueChat = false) => {
    setBusyId(reviewId);
    setErrorMsg(null);
    try {
      const updated = await sshTransport.decideReview(reviewId, {
        action,
        note: action === 'approve' ? 'Approved inline from chat' : 'Rejected inline from chat',
      });
      setLiveMap((prev) => ({ ...prev, [updated.id]: updated }));
      if (action === 'approve' && continueChat) {
        window.dispatchEvent(
          new CustomEvent('mateone:chat-quick-send', {
            detail: {
              text: t('ssh.review.continuePrompt', { id: updated.id }),
            },
          }),
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyId = (reviewId: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(reviewId).catch(() => undefined);
    }
    setCopiedId(reviewId);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === reviewId ? null : cur));
    }, 1500);
  };

  return (
    <div className="mt-2 space-y-2" data-testid="ssh-inline-chat-review-list">
      {tickets.map((tk) => {
        const live = liveMap[tk.reviewId];
        const status: ReviewStatus = live ? normalizeReviewStatus(live.status) : tk.status;
        const risk: RiskLevel = live ? normalizeRiskLevel(live.riskLevel) : tk.riskLevel;
        const title = live?.title || tk.title;
        const command = live?.proposedCommand || tk.command;
        const blocked = live ? live.blockedByPolicy : tk.blockedByPolicy;
        const critiqueCount = live ? live.critiques.length : tk.critiqueCount;
        const isPending = status === 'pending_review';
        const isBusy = busyId === tk.reviewId;

        return (
          <div
            key={tk.reviewId}
            data-testid="ssh-inline-chat-review-card"
            className="space-y-2 rounded-xl border p-3 text-xs"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: blocked
                ? 'rgb(239 68 68 / 0.45)'
                : isPending
                  ? 'rgb(245 158 11 / 0.45)'
                  : 'var(--mo-border-default)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {blocked ? (
                  <ShieldBan className="h-3.5 w-3.5 shrink-0 text-red-500" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                )}
                <span
                  className={`rounded-full border px-1.5 py-px text-[10px] font-semibold uppercase ${riskBadgeClass(risk)}`}
                >
                  {risk}
                </span>
                <span className="truncate font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                  {title}
                </span>
                <span
                  className="rounded-full px-1.5 py-px font-mono text-[10px]"
                  style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
                >
                  {status}
                </span>
              </div>
              <button
                type="button"
                data-testid="ssh-inline-review-id-badge"
                onClick={() => handleCopyId(tk.reviewId)}
                title={t('ssh.review.copyId')}
                className="mo-hover inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px]"
                style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
              >
                <span>{tk.reviewId}</span>
                {copiedId === tk.reviewId ? (
                  <Check className="h-2.5 w-2.5 text-emerald-500" />
                ) : (
                  <Copy className="h-2.5 w-2.5" />
                )}
              </button>
            </div>

            {command && (
              <pre
                className="max-h-24 overflow-auto whitespace-pre-wrap break-all rounded-lg border px-2.5 py-1.5 font-mono text-[11px]"
                style={{
                  backgroundColor: 'var(--mo-bg-canvas)',
                  borderColor: 'var(--mo-border-default)',
                  color: 'var(--mo-fg-primary)',
                }}
              >
                {command}
              </pre>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {blocked
                  ? t('ssh.review.blockedPolicy')
                  : critiqueCount > 0
                    ? t('ssh.review.inlineSummary', { count: critiqueCount })
                    : t('ssh.review.quickBanner')}
              </span>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {isPending && (
                  <>
                    <button
                      type="button"
                      disabled={isBusy}
                      data-testid="ssh-inline-review-reject-btn"
                      onClick={() => void handleDecide(tk.reviewId, 'reject')}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-red-500/40 bg-red-500/10 px-2.5 text-[10.5px] font-medium text-red-500 hover:bg-red-500/20 disabled:opacity-45"
                    >
                      <XCircle className="h-3 w-3" />
                      <span>{t('ssh.review.reject')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || blocked}
                      title={blocked ? t('ssh.review.blockedPolicy') : undefined}
                      data-testid="ssh-inline-review-approve-btn"
                      onClick={() => void handleDecide(tk.reviewId, 'approve', false)}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-emerald-600/85 px-2.5 text-[10.5px] font-medium text-white hover:bg-emerald-500 disabled:opacity-45"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      <span>{t('ssh.review.approve')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || blocked}
                      title={blocked ? t('ssh.review.blockedPolicy') : undefined}
                      data-testid="ssh-inline-review-continue-btn"
                      onClick={() => void handleDecide(tk.reviewId, 'approve', true)}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-emerald-600 px-2.5 text-[10.5px] font-medium text-white hover:bg-emerald-500 disabled:opacity-45"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      <span>{t('ssh.review.approveAndContinue')}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  data-testid="ssh-inline-review-open-btn"
                  onClick={() => openSshReviewDeepLink(tk.reviewId)}
                  className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[10.5px]"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                >
                  <ExternalLink className="h-2.5 w-2.5" />
                  <span>{t('ssh.review.openInWorkbench')}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })}
      {errorMsg && <div className="text-[11px] text-red-500">{errorMsg}</div>}
    </div>
  );
}

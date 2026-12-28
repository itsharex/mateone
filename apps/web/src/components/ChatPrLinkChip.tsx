import { useEffect, useState } from 'react';
import {
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
} from 'lucide-react';
import { openExternalUrl } from '../lib/externalLink';
import { getStoredWorkspaceRoot } from '../features/workspace/workspaceTypes';
import {
  openGitStudio,
  resolvePrByUrl,
  type ParsedPrUrl,
  type PrStateKind,
  type ResolvePrUrlResponse,
} from '../features/git-studio/gitStudioApi';

const resolveCache = new Map<string, ResolvePrUrlResponse>();
const inflight = new Map<string, Promise<ResolvePrUrlResponse>>();

function loadCached(url: string): Promise<ResolvePrUrlResponse> {
  const existing = resolveCache.get(url);
  if (existing) return Promise.resolve(existing);
  const pending = inflight.get(url);
  if (pending) return pending;
  const p = resolvePrByUrl(url)
    .then((res) => {
      resolveCache.set(url, res);
      inflight.delete(url);
      return res;
    })
    .catch((err) => {
      inflight.delete(url);
      throw err;
    });
  inflight.set(url, p);
  return p;
}

function stateVisual(state?: PrStateKind): { icon: typeof GitPullRequest; color: string } {
  switch (state) {
    case 'merged':
      return { icon: GitMerge, color: '#8b5cf6' };
    case 'closed':
      return { icon: GitPullRequestClosed, color: '#ef4444' };
    case 'draft':
      return { icon: GitPullRequestDraft, color: '#64748b' };
    case 'open':
    default:
      return { icon: GitPullRequest, color: '#10b981' };
  }
}

export function ChatPrLinkChip({
  prRef,
  label,
}: {
  prRef: ParsedPrUrl;
  label?: string;
}) {
  const [resolved, setResolved] = useState<ResolvePrUrlResponse | null>(
    () => resolveCache.get(prRef.url) ?? null,
  );

  useEffect(() => {
    let cancelled = false;
    if (resolveCache.has(prRef.url)) return;
    void loadCached(prRef.url)
      .then((res) => {
        if (!cancelled) setResolved(res);
      })
      .catch(() => {
        // Silent fallback — keep clean clickable chip
      });
    return () => {
      cancelled = true;
    };
  }, [prRef.url]);

  const vis = stateVisual(resolved?.summary?.state);
  const Icon = vis.icon;
  const shortRepo = `${prRef.owner}/${prRef.repo} #${prRef.number}`;
  const displayLabel = resolved?.summary?.title
    ? `#${prRef.number} ${resolved.summary.title}`
    : label && label !== prRef.url
      ? label
      : shortRepo;

  return (
    <span
      className="my-0.5 inline-flex max-w-full items-center gap-1 rounded-lg border px-2 py-0.5 align-middle text-[12px] font-medium"
      style={{
        backgroundColor: `${vis.color}14`,
        borderColor: `${vis.color}40`,
        color: 'var(--mo-fg-primary)',
      }}
      data-testid="chat-pr-link-chip"
    >
      <button
        type="button"
        onClick={() => {
          const root = getStoredWorkspaceRoot();
          openGitStudio({
            rootPath: root && root !== '.' ? root : '',
            tab: 'pr',
            prNumber: prRef.number,
            prUrl: prRef.url,
          });
        }}
        className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left hover:underline"
        title={`${shortRepo} — Click to open in PR Workbench`}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: vis.color }} />
        <span className="truncate max-w-[280px]">{displayLabel}</span>
      </button>
      <button
        type="button"
        onClick={() => void openExternalUrl(prRef.url)}
        className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded opacity-65 transition hover:opacity-100"
        title={prRef.url}
        aria-label={prRef.url}
      >
        <ExternalLink className="h-3 w-3" />
      </button>
    </span>
  );
}

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Pause,
  Play,
  SquarePen,
  Target,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import type { SessionGoalRecord } from './goalApi';
import {
  BUDGET_TOKENS_REASON,
  BUDGET_TURNS_REASON,
  NO_PROGRESS_LIMIT_REASON,
} from './goalProtocol';
import { formatCompactTokens } from './sessionTelemetry';

function formatElapsedCompact(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function redactDisplayReason(raw: string): string {
  return raw
    .replace(/\b(?:sk|gsk|xai|hf|pk|ak)_[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9_.-]{8,}\b/gi, 'Bearer [redacted]')
    .trim();
}

export interface GoalIndicatorProps {
  goal: SessionGoalRecord | null;
  onEdit: () => void;
  onPause: () => void;
  onResume: () => void;
  onClear: () => void;
}

export function GoalIndicator({
  goal,
  onEdit,
  onPause,
  onResume,
  onClear,
}: GoalIndicatorProps) {
  const { t } = useI18n();
  const isWaiting = goal?.status === 'active' && goal.waitingSince != null;
  const isRunning = goal?.status === 'active' && !isWaiting;
  const isComplete = goal?.status === 'complete';
  const isAttention =
    goal?.status === 'blocked' ||
    goal?.status === 'budgetLimited' ||
    goal?.status === 'usageLimited';

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!isRunning) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isRunning]);

  if (!goal) return null;

  const statusLabel = isWaiting
    ? t('goal.status.waiting')
    : t(`goal.status.${goal.status}`);

  const elapsedMs = isWaiting
    ? Math.max(0, (goal.waitingSince ?? goal.startedAt) - goal.startedAt)
    : isComplete
      ? Math.max(0, goal.updatedAt - goal.startedAt)
      : isRunning
        ? Math.max(0, nowMs - goal.startedAt)
        : 0;

  const accentColor = isComplete
    ? '#16a34a'
    : isAttention
      ? '#dc2626'
      : isWaiting
        ? '#d97706'
        : 'var(--mo-accent-primary)';

  const borderColor = isComplete
    ? 'rgba(22,163,74,0.35)'
    : isAttention
      ? 'rgba(220,38,38,0.35)'
      : 'var(--mo-border-default)';

  const bgColor = isComplete
    ? 'rgba(22,163,74,0.08)'
    : isAttention
      ? 'rgba(220,38,38,0.06)'
      : 'var(--mo-bg-elevated)';

  const formatReason = (reason: string | null): string => {
    if (!reason) return '';
    if (reason === NO_PROGRESS_LIMIT_REASON) return t('goal.reason.noProgressLimit');
    if (reason === BUDGET_TURNS_REASON) return t('goal.reason.maxTurns');
    if (reason === BUDGET_TOKENS_REASON) return t('goal.reason.budgetTokens');
    return redactDisplayReason(reason);
  };

  const detailReason = formatReason(goal.lastReason);
  const canResume =
    goal.status === 'paused' ||
    goal.status === 'blocked' ||
    goal.status === 'budgetLimited' ||
    goal.status === 'usageLimited' ||
    isWaiting;

  return (
    <div data-testid="goal-indicator" className="mb-1.5 space-y-1">
      <div
        className="flex min-w-0 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
        style={{
          backgroundColor: bgColor,
          borderColor,
        }}
      >
        {isComplete ? (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
        ) : isAttention ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
        ) : (
          <Target className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
        )}

        <span className="shrink-0 font-medium" style={{ color: accentColor }}>
          {statusLabel}
        </span>

        <span
          className="min-w-0 flex-1 truncate"
          style={{ color: 'var(--mo-fg-primary)' }}
          title={goal.objective}
        >
          {goal.objective}
        </span>

        <span
          className="shrink-0 font-mono text-[11px] tabular-nums"
          style={{ color: 'var(--mo-fg-muted)' }}
        >
          {goal.maxTurns != null
            ? t('goal.turnsWithMax', { used: goal.turnsUsed, max: goal.maxTurns })
            : t('goal.turns', { used: goal.turnsUsed })}
        </span>

        {goal.budgetTokens != null && (
          <span
            className="hidden shrink-0 font-mono text-[11px] tabular-nums sm:inline"
            style={{ color: 'var(--mo-fg-muted)' }}
          >
            {formatCompactTokens(goal.tokensUsed)}/{formatCompactTokens(goal.budgetTokens)}
          </span>
        )}

        {(isRunning || isWaiting || isComplete) && (
          <span
            className="shrink-0 font-mono text-[11px] tabular-nums"
            style={{ color: 'var(--mo-fg-muted)' }}
          >
            {formatElapsedCompact(elapsedMs)}
          </span>
        )}

        <div className="flex shrink-0 items-center gap-0.5">
          {!isComplete && (
            <button
              type="button"
              data-testid="goal-indicator-edit-btn"
              onClick={onEdit}
              title={t('goal.actions.edit')}
              aria-label={t('goal.actions.edit')}
              className="mo-hover inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-md"
              style={{ color: 'var(--mo-fg-secondary)' }}
            >
              <SquarePen className="h-3 w-3" />
            </button>
          )}
          {goal.status === 'active' && !isWaiting && (
            <button
              type="button"
              data-testid="goal-indicator-pause-btn"
              onClick={onPause}
              title={t('goal.actions.pause')}
              aria-label={t('goal.actions.pause')}
              className="mo-hover inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-md"
              style={{ color: 'var(--mo-fg-secondary)' }}
            >
              <Pause className="h-3 w-3" />
            </button>
          )}
          {canResume && (
            <button
              type="button"
              data-testid="goal-indicator-resume-btn"
              onClick={onResume}
              title={isWaiting ? t('goal.actions.wake') : t('goal.actions.resume')}
              aria-label={isWaiting ? t('goal.actions.wake') : t('goal.actions.resume')}
              className="mo-hover inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-md"
              style={{ color: 'var(--mo-accent-primary)' }}
            >
              <Play className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            data-testid="goal-indicator-clear-btn"
            onClick={onClear}
            title={isComplete ? t('goal.actions.dismiss') : t('goal.actions.clear')}
            aria-label={isComplete ? t('goal.actions.dismiss') : t('goal.actions.clear')}
            className="mo-hover inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-md"
            style={{ color: 'var(--mo-fg-muted)' }}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {(goal.status === 'blocked' || goal.status === 'budgetLimited') && detailReason && (
        <div
          data-testid="goal-indicator-reason"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-[11px]"
          style={{
            borderColor: 'rgba(220,38,38,0.28)',
            backgroundColor: 'rgba(220,38,38,0.05)',
            color: 'var(--mo-fg-secondary)',
          }}
        >
          <span className="min-w-0 flex-1 break-words">{detailReason}</span>
          <span className="shrink-0 font-medium" style={{ color: '#dc2626' }}>
            {goal.status === 'budgetLimited'
              ? t('goal.hint.raiseBudgetOrResume')
              : t('goal.hint.replyOrResume')}
          </span>
        </div>
      )}
    </div>
  );
}

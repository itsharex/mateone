import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../lib/api';
import {
  DEFAULT_GOAL_LIMITS,
  createSessionGoal,
  deleteSessionGoal,
  fetchSessionGoal,
  updateSessionGoal,
  type GoalLimits,
  type SessionGoalRecord,
} from './goalApi';
import {
  buildContinuationGoalDirective,
  buildFirstTurnGoalDirective,
  evaluateGoalTurnOutcome,
  parseGoalVerdict,
} from './goalProtocol';
import { DEFAULT_WAITING_RECHECK_MS, NETWORK_OUTAGE_REASON } from './goalRecovery';
import type { SessionView } from './workspaceTypes';

const CONTINUATION_DEBOUNCE_MS = 350;

export interface GoalTurnFinishPayload {
  sessionId: string | null;
  origin: 'goal' | 'user';
  assistantText: string;
  sawToolUse: boolean;
  tokensThisTurn: number;
  errored: boolean;
  errorMessage?: string;
  aborted?: boolean;
}

export interface UseSessionGoalParams {
  selectedId: string | null;
  activeHarness: string;
  workspaceRoot: string;
  onEnsureSessionSelected: (sessionId: string, created?: SessionView) => void;
  onDispatchGoalTurn: (prompt: string, sessionId: string) => void;
}

export function useSessionGoal({
  selectedId,
  activeHarness,
  workspaceRoot,
  onEnsureSessionSelected,
  onDispatchGoalTurn,
}: UseSessionGoalParams) {
  const [goal, setGoal] = useState<SessionGoalRecord | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<'create' | 'edit'>('create');
  const [dialogInitialObjective, setDialogInitialObjective] = useState('');

  const goalRef = useRef<SessionGoalRecord | null>(null);
  goalRef.current = goal;
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const loadSeqRef = useRef(0);
  const continuationTimerRef = useRef<number | null>(null);
  const recoveryTimerRef = useRef<number | null>(null);
  const waitingTimerRef = useRef<number | null>(null);
  const dispatchRef = useRef(onDispatchGoalTurn);
  dispatchRef.current = onDispatchGoalTurn;

  const cancelContinuationTimer = useCallback(() => {
    if (continuationTimerRef.current != null) {
      window.clearTimeout(continuationTimerRef.current);
      continuationTimerRef.current = null;
    }
  }, []);

  const cancelAllTimers = useCallback(() => {
    cancelContinuationTimer();
    if (recoveryTimerRef.current != null) {
      window.clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
    if (waitingTimerRef.current != null) {
      window.clearTimeout(waitingTimerRef.current);
      waitingTimerRef.current = null;
    }
  }, [cancelContinuationTimer]);

  useEffect(() => {
    return () => {
      cancelAllTimers();
    };
  }, [cancelAllTimers]);

  // Auto-recovery timer for usageLimited (rate limit / overload / network outage)
  useEffect(() => {
    if (recoveryTimerRef.current != null) {
      window.clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
    if (!goal || goal.status !== 'usageLimited' || !goal.sessionId) return;
    const targetId = goal.id;
    const targetSid = goal.sessionId;
    const delayMs =
      goal.usageResetAt != null
        ? Math.max(1_000, Math.min(6 * 60 * 60 * 1000, goal.usageResetAt - Date.now()))
        : 60_000;

    const triggerRecovery = () => {
      const current = goalRef.current;
      if (!current || current.id !== targetId || current.status !== 'usageLimited') return;
      if (selectedIdRef.current !== targetSid) return;
      void updateSessionGoal(current.id, {
        status: 'active',
        usageResetAt: null,
        waitingSince: null,
      })
        .then((updated) => {
          if (goalRef.current?.id !== updated.id) return;
          loadSeqRef.current += 1;
          goalRef.current = updated;
          setGoal(updated);
          const directive = buildContinuationGoalDirective(updated.objective, updated.lastReason);
          dispatchRef.current(directive, targetSid);
        })
        .catch(() => {
          // keep usageLimited state for manual resume or next online event
        });
    };

    recoveryTimerRef.current = window.setTimeout(() => {
      recoveryTimerRef.current = null;
      triggerRecovery();
    }, delayMs);

    const onOnline =
      goal.lastReason === NETWORK_OUTAGE_REASON
        ? () => {
            if (recoveryTimerRef.current != null) {
              window.clearTimeout(recoveryTimerRef.current);
            }
            recoveryTimerRef.current = window.setTimeout(() => {
              recoveryTimerRef.current = null;
              triggerRecovery();
            }, 1_500);
          }
        : null;
    if (onOnline) {
      window.addEventListener('online', onOnline);
    }

    return () => {
      if (recoveryTimerRef.current != null) {
        window.clearTimeout(recoveryTimerRef.current);
        recoveryTimerRef.current = null;
      }
      if (onOnline) {
        window.removeEventListener('online', onOnline);
      }
    };
  }, [goal?.id, goal?.status, goal?.usageResetAt, goal?.lastReason, goal?.sessionId]);

  // 30-minute safety-net recheck timer for goals parked in active + waiting
  useEffect(() => {
    if (waitingTimerRef.current != null) {
      window.clearTimeout(waitingTimerRef.current);
      waitingTimerRef.current = null;
    }
    if (!goal || goal.status !== 'active' || goal.waitingSince == null || !goal.sessionId) return;
    const targetId = goal.id;
    const targetSid = goal.sessionId;
    const elapsedWaiting = Math.max(0, Date.now() - goal.waitingSince);
    const delayMs = Math.max(1_000, DEFAULT_WAITING_RECHECK_MS - elapsedWaiting);

    waitingTimerRef.current = window.setTimeout(() => {
      waitingTimerRef.current = null;
      const current = goalRef.current;
      if (!current || current.id !== targetId) return;
      if (current.status !== 'active' || current.waitingSince == null) return;
      if (selectedIdRef.current !== targetSid) return;
      void updateSessionGoal(current.id, { waitingSince: null })
        .then((updated) => {
          if (goalRef.current?.id !== updated.id) return;
          loadSeqRef.current += 1;
          goalRef.current = updated;
          setGoal(updated);
          const directive = buildContinuationGoalDirective(
            updated.objective,
            'Periodic safety-net check after waiting period',
          );
          dispatchRef.current(directive, targetSid);
        })
        .catch(() => {
          // ignore
        });
    }, delayMs);

    return () => {
      if (waitingTimerRef.current != null) {
        window.clearTimeout(waitingTimerRef.current);
        waitingTimerRef.current = null;
      }
    };
  }, [goal?.id, goal?.status, goal?.waitingSince, goal?.sessionId]);

  // Load session-bound goal whenever selectedId changes
  useEffect(() => {
    cancelAllTimers();
    const seq = ++loadSeqRef.current;
    if (!selectedId) {
      setGoal(null);
      return;
    }
    if (goalRef.current?.sessionId === selectedId) {
      return;
    }
    void fetchSessionGoal(selectedId)
      .then((found) => {
        if (loadSeqRef.current !== seq) return;
        setGoal(found);
      })
      .catch(() => {
        if (loadSeqRef.current !== seq) return;
        setGoal(null);
      });
  }, [selectedId, cancelAllTimers]);

  const openCreateDialog = useCallback((initialObjective = '') => {
    setDialogMode('create');
    setDialogInitialObjective(initialObjective);
    setDialogOpen(true);
  }, []);

  const openEditDialog = useCallback(() => {
    if (!goalRef.current) return;
    setDialogMode('edit');
    setDialogInitialObjective(goalRef.current.objective);
    setDialogOpen(true);
  }, []);

  const scheduleContinuation = useCallback(
    (targetGoal: SessionGoalRecord, delayMs = CONTINUATION_DEBOUNCE_MS) => {
      cancelContinuationTimer();
      const targetSid = targetGoal.sessionId;
      if (!targetSid) return;
      continuationTimerRef.current = window.setTimeout(() => {
        continuationTimerRef.current = null;
        const current = goalRef.current;
        if (!current || current.id !== targetGoal.id) return;
        if (current.status !== 'active' || current.waitingSince != null) return;
        if (selectedIdRef.current !== targetSid) return;
        const directive = buildContinuationGoalDirective(current.objective, current.lastReason);
        dispatchRef.current(directive, targetSid);
      }, delayMs);
    },
    [cancelContinuationTimer],
  );

  const startGoal = useCallback(
    async (objective: string, limits: GoalLimits = DEFAULT_GOAL_LIMITS) => {
      const cleanObjective = objective.trim();
      if (!cleanObjective) return;
      cancelContinuationTimer();

      let targetSessionId = selectedIdRef.current;
      if (!targetSessionId) {
        const created = await apiRequest<SessionView>('/api/v1/sessions', {
          method: 'POST',
          body: JSON.stringify({
            title: cleanObjective.slice(0, 48),
            harnessKind: activeHarness,
            workingDir: workspaceRoot || '.',
            imInboxBound: false,
          }),
        });
        targetSessionId = created.session.id;
        selectedIdRef.current = targetSessionId;
        onEnsureSessionSelected(targetSessionId, created);
      }

      const createdGoal = await createSessionGoal({
        sessionId: targetSessionId,
        objective: cleanObjective,
        limits,
      });
      loadSeqRef.current += 1;
      goalRef.current = createdGoal;
      setGoal(createdGoal);

      const firstDirective = buildFirstTurnGoalDirective(cleanObjective, {
        maxTurns: createdGoal.maxTurns,
        clarify: true,
      });
      dispatchRef.current(firstDirective, targetSessionId);
    },
    [activeHarness, workspaceRoot, onEnsureSessionSelected, cancelContinuationTimer],
  );

  const updateGoal = useCallback(
    async (objective: string, limits: GoalLimits) => {
      const current = goalRef.current;
      if (!current) return;
      const updated = await updateSessionGoal(current.id, {
        objective: objective.trim(),
        title: objective.trim().slice(0, 60),
        maxTurns: limits.maxTurns,
        budgetTokens: limits.budgetTokens,
        noProgressLimit: limits.noProgressLimit,
      });
      loadSeqRef.current += 1;
      goalRef.current = updated;
      setGoal(updated);
    },
    [],
  );

  const pauseGoal = useCallback(async () => {
    cancelAllTimers();
    const current = goalRef.current;
    if (!current || (current.status !== 'active' && current.status !== 'usageLimited')) return;
    try {
      const updated = await updateSessionGoal(current.id, {
        status: 'paused',
        waitingSince: null,
        usageResetAt: null,
      });
      loadSeqRef.current += 1;
      goalRef.current = updated;
      setGoal(updated);
    } catch {
      // keep previous state on network error
    }
  }, [cancelAllTimers]);

  const resumeGoal = useCallback(async () => {
    cancelAllTimers();
    const current = goalRef.current;
    if (!current) return;
    const targetSid = current.sessionId;
    if (!targetSid) return;
    if (current.status === 'complete') return;
    try {
      const updated = await updateSessionGoal(current.id, {
        status: 'active',
        noProgressStreak: 0,
        waitingSince: null,
        usageResetAt: null,
        networkFirstFailedAt: null,
        networkOnlineAttempts: 0,
      });
      loadSeqRef.current += 1;
      goalRef.current = updated;
      setGoal(updated);
      const directive = buildContinuationGoalDirective(updated.objective, updated.lastReason);
      dispatchRef.current(directive, targetSid);
    } catch {
      // ignore
    }
  }, [cancelAllTimers]);

  const clearGoal = useCallback(async () => {
    cancelAllTimers();
    const current = goalRef.current;
    if (!current) return;
    loadSeqRef.current += 1;
    goalRef.current = null;
    setGoal(null);
    try {
      await deleteSessionGoal(current.id);
    } catch {
      // keep cleared locally
    }
  }, [cancelAllTimers]);

  const onUserStop = useCallback(() => {
    cancelAllTimers();
    const current = goalRef.current;
    if (current && (current.status === 'active' || current.status === 'usageLimited')) {
      void pauseGoal();
    }
  }, [cancelAllTimers, pauseGoal]);

  const onTurnFinished = useCallback(
    async (payload: GoalTurnFinishPayload) => {
      const current = goalRef.current;
      if (!current || !payload.sessionId || current.sessionId !== payload.sessionId) return;
      if (current.status !== 'active') return;
      // Ignore unrelated user turns unless the goal is actively running or waiting to wake
      if (payload.origin === 'user' && current.waitingSince == null) return;

      const verdict = parseGoalVerdict(payload.assistantText);
      const decision = evaluateGoalTurnOutcome(current, {
        origin: payload.origin,
        sawToolUse: payload.sawToolUse,
        tokensThisTurn: payload.tokensThisTurn,
        verdict,
        errored: payload.errored,
        errorMessage: payload.errorMessage,
        aborted: payload.aborted,
        nowMs: Date.now(),
      });

      try {
        const updated = await updateSessionGoal(current.id, decision.patch);
        if (goalRef.current?.id === updated.id) {
          loadSeqRef.current += 1;
          goalRef.current = updated;
          setGoal(updated);
        }
        if (decision.shouldContinue && updated.status === 'active' && selectedIdRef.current === updated.sessionId) {
          scheduleContinuation(updated);
        }
      } catch {
        // tolerate transient persistence failure without spinning blindly
      }
    },
    [scheduleContinuation],
  );

  return {
    goal,
    dialogOpen,
    dialogMode,
    dialogInitialObjective,
    setDialogOpen,
    openCreateDialog,
    openEditDialog,
    startGoal,
    updateGoal,
    pauseGoal,
    resumeGoal,
    clearGoal,
    onUserStop,
    onTurnFinished,
    cancelContinuationTimer,
  };
}

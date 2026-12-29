import { describe, expect, it } from 'vitest';
import workspaceIdeSource from '../features/workspace/WorkspaceIdeView.tsx?raw';
import useSessionGoalSource from '../features/workspace/useSessionGoal.ts?raw';
import type { SessionGoalRecord } from '../features/workspace/goalApi';
import {
  buildGoalInactiveNote,
  buildGoalSystemDirective,
  buildGoalUserPrompt,
  evaluateGoalTurnOutcome,
  exceedsGoalBudget,
  hasTrailingGoalVerdictBlock,
  parseGoalVerdict,
  shouldPrependGoalInactiveNote,
  stripGoalVerdictBlock,
} from '../features/workspace/goalProtocol';
import {
  formatGoalListEntry,
  redactGoalSecretText,
} from '../features/workspace/goalRecovery';

function makeGoal(overrides: Partial<SessionGoalRecord> = {}): SessionGoalRecord {
  const now = 1_700_000_000_000;
  return {
    id: 'lgoal_adv',
    sessionId: 'sess_adv',
    title: 'Harden goal loop',
    objective: 'Run 10 adversarial test rounds and harden edge cases',
    acceptanceCriteria: null,
    status: 'active',
    progressPct: 0,
    maxTurns: null,
    budgetTokens: null,
    noProgressLimit: 3,
    turnsUsed: 2,
    tokensUsed: 1000,
    noProgressStreak: 0,
    lastReason: null,
    waitingSince: null,
    usageResetAt: null,
    networkFirstFailedAt: null,
    networkOnlineAttempts: 0,
    checkIntervalMs: null,
    startedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Adversarial 10-round verification for session /goal loop', () => {
  it('Round 1: preserves goalOrigin and goalDirectiveSystemPrompt across auto-failover', () => {
    expect(workspaceIdeSource).toContain(
      'goalOrigin: options?.goalOrigin, goalDirectiveSystemPrompt: options?.goalDirectiveSystemPrompt',
    );
  });

  it('Round 2: captures per-turn detail locally and persists goal verdicts across session switches', () => {
    expect(workspaceIdeSource).toContain('let latestTurnDetail: SessionDetailView | null = null');
    expect(workspaceIdeSource).toContain('const applied = latestTurnDetail ?? lastAppliedDetailRef.current');
    expect(useSessionGoalSource).toContain('fetchSessionGoal(payload.sessionId)');
  });

  it('Round 3: injects inactive-goal guardrail note only when prior assistant emitted a verdict and goal is not running', () => {
    const withVerdict = 'All done.\n\n```json\n{"goal_status":"complete","reason":"verified"}\n```';
    const plain = 'Sure, here is the answer.';
    expect(hasTrailingGoalVerdictBlock(withVerdict)).toBe(true);
    expect(hasTrailingGoalVerdictBlock(plain)).toBe(false);

    // Goal cleared or completed or paused -> inject note
    expect(shouldPrependGoalInactiveNote({ goal: null, latestAssistantText: withVerdict })).toBe(true);
    expect(
      shouldPrependGoalInactiveNote({
        goal: { status: 'complete', usageResetAt: null },
        latestAssistantText: withVerdict,
      }),
    ).toBe(true);
    expect(
      shouldPrependGoalInactiveNote({
        goal: { status: 'paused', usageResetAt: null },
        latestAssistantText: withVerdict,
      }),
    ).toBe(true);

    // Goal still active or usageLimited with scheduled retry -> do NOT inject note
    expect(
      shouldPrependGoalInactiveNote({
        goal: { status: 'active', usageResetAt: null },
        latestAssistantText: withVerdict,
      }),
    ).toBe(false);
    expect(
      shouldPrependGoalInactiveNote({
        goal: { status: 'usageLimited', usageResetAt: 1_700_000_060_000 },
        latestAssistantText: withVerdict,
      }),
    ).toBe(false);

    // Plain message without verdict -> do NOT inject note
    expect(shouldPrependGoalInactiveNote({ goal: null, latestAssistantText: plain })).toBe(false);

    expect(buildGoalInactiveNote(true)).toContain('goal_status');
    expect(buildGoalInactiveNote(false)).toContain('Do NOT emit a goal_status');
  });

  it('Round 4: transient network and zero-token rate-limit errors do NOT burn turnsUsed', () => {
    const base = makeGoal({ turnsUsed: 4 });
    const netErr = evaluateGoalTurnOutcome(base, {
      origin: 'goal',
      sawToolUse: false,
      tokensThisTurn: 0,
      verdict: null,
      errored: true,
      errorMessage: 'TypeError: Failed to fetch',
      nowMs: 1_700_000_000_000,
    });
    expect(netErr.nextStatus).toBe('usageLimited');
    expect(netErr.patch.turnsUsed).toBe(4);

    const rateErrNoTok = evaluateGoalTurnOutcome(base, {
      origin: 'goal',
      sawToolUse: false,
      tokensThisTurn: 0,
      verdict: null,
      errored: true,
      errorMessage: '429 rate limit exceeded',
      nowMs: 1_700_000_000_000,
    });
    expect(rateErrNoTok.nextStatus).toBe('usageLimited');
    expect(rateErrNoTok.patch.turnsUsed).toBe(4);

    const fatalErr = evaluateGoalTurnOutcome(base, {
      origin: 'goal',
      sawToolUse: false,
      tokensThisTurn: 0,
      verdict: null,
      errored: true,
      errorMessage: '401 Unauthorized',
      nowMs: 1_700_000_000_000,
    });
    expect(fatalErr.nextStatus).toBe('blocked');
    expect(fatalErr.patch.turnsUsed).toBe(5);
  });

  it('Round 5: exceedsGoalBudget detects turn and token limits accurately', () => {
    expect(
      exceedsGoalBudget({ maxTurns: 5, turnsUsed: 5, budgetTokens: null, tokensUsed: 0 }),
    ).toBe(true);
    expect(
      exceedsGoalBudget({ maxTurns: 10, turnsUsed: 5, budgetTokens: 1000, tokensUsed: 1200 }),
    ).toBe(true);
    expect(
      exceedsGoalBudget({ maxTurns: 10, turnsUsed: 5, budgetTokens: 2000, tokensUsed: 1200 }),
    ).toBe(false);
    expect(
      exceedsGoalBudget({ maxTurns: null, turnsUsed: 99, budgetTokens: null, tokensUsed: 99999 }),
    ).toBe(false);
  });

  it('Round 6: user follow-up wakes waiting goals and unblocks blocked goals without burning turnsUsed', () => {
    const waiting = makeGoal({ status: 'active', waitingSince: 1_700_000_000_000, turnsUsed: 3 });
    const woken = evaluateGoalTurnOutcome(waiting, {
      origin: 'user',
      sawToolUse: false,
      tokensThisTurn: 200,
      verdict: null,
      errored: false,
      nowMs: 1_700_000_010_000,
    });
    expect(woken.nextStatus).toBe('active');
    expect(woken.shouldContinue).toBe(true);
    expect(woken.patch.waitingSince).toBeNull();
    expect(woken.patch.turnsUsed).toBe(3);
    expect(woken.patch.noProgressStreak).toBe(0);

    const blocked = makeGoal({ status: 'blocked', lastReason: 'Need key', turnsUsed: 2 });
    const unblocked = evaluateGoalTurnOutcome(blocked, {
      origin: 'user',
      sawToolUse: false,
      tokensThisTurn: 100,
      verdict: null,
      errored: false,
      nowMs: 1_700_000_020_000,
    });
    expect(unblocked.nextStatus).toBe('active');
    expect(unblocked.shouldContinue).toBe(true);
    expect(unblocked.patch.lastReason).toBeNull();
    expect(unblocked.patch.turnsUsed).toBe(2);
  });

  it('Round 7: splits concise visible goal prompt from full system directive contract', () => {
    const firstBubble = buildGoalUserPrompt('first', 'Ship v2 cleanly');
    expect(firstBubble).toBe('[Goal] Ship v2 cleanly');
    expect(firstBubble).not.toContain('```json');

    const contBubble = buildGoalUserPrompt('continue', 'Ship v2 cleanly', {
      turnNumber: 4,
      lastReason: 'Fix lint warnings',
    });
    expect(contBubble).toBe('[Goal · #4] Continue: Fix lint warnings');
    expect(contBubble).not.toContain('goal_status');

    const sysFirst = buildGoalSystemDirective('first', 'Ship v2 cleanly', { maxTurns: 12 });
    expect(sysFirst).toContain('goal_status');
    expect(sysFirst).toContain('12 turns');

    const sysCont = buildGoalSystemDirective('continue', 'Ship v2 cleanly', {
      lastReason: 'Fix lint warnings',
    });
    expect(sysCont).toContain('Fix lint warnings');
    expect(sysCont).toContain('goal_status');
  });

  it('Round 8: parses & strips verdicts with nested braces and hides streaming unclosed fences', () => {
    const fencedWithBraces =
      'Updated config.\n\n```json\n{"goal_status":"continue","reason":"Fixed {auth} and {cache} handlers"}\n```';
    expect(parseGoalVerdict(fencedWithBraces)).toEqual({
      status: 'continue',
      reason: 'Fixed {auth} and {cache} handlers',
    });
    expect(stripGoalVerdictBlock(fencedWithBraces)).toBe('Updated config.');

    const bareWithBraces =
      'Done step 2.\n{"goal_status":"complete","reason":"Verified {a: 1} output"}';
    expect(parseGoalVerdict(bareWithBraces)).toEqual({
      status: 'complete',
      reason: 'Verified {a: 1} output',
    });
    expect(stripGoalVerdictBlock(bareWithBraces)).toBe('Done step 2.');

    const streamingPartial = 'Tests passed!\n\n```json\n{"goal_status":"comp';
    expect(stripGoalVerdictBlock(streamingPartial, { isStreaming: true })).toBe('Tests passed!');
    // Non-streaming leaves malformed unclosed fence untouched
    expect(stripGoalVerdictBlock(streamingPartial, { isStreaming: false })).toBe(streamingPartial);
  });

  it('Round 9: increments noProgressStreak on empty verdict turns without tool use until blocked', () => {
    const g = makeGoal({ noProgressLimit: 2, noProgressStreak: 1, turnsUsed: 1 });
    const stalled = evaluateGoalTurnOutcome(g, {
      origin: 'goal',
      sawToolUse: false,
      tokensThisTurn: 100,
      verdict: null,
      errored: false,
      nowMs: 1_700_000_000_000,
    });
    expect(stalled.nextStatus).toBe('blocked');
    expect(stalled.shouldContinue).toBe(false);
    expect(stalled.patch.noProgressStreak).toBe(2);
  });

  it('Round 10: redacts mixed secrets and formats /goal list cleanly across states', () => {
    const leaked =
      'POST https://x.dev?token=tok123&api_key=k999 Authorization: Bearer bbb123456 key=sk-zzzzzzzz99999';
    const clean = redactGoalSecretText(leaked);
    expect(clean).not.toContain('tok123');
    expect(clean).not.toContain('k999');
    expect(clean).not.toContain('bbb123456');
    expect(clean).not.toContain('sk-zzzzzzzz99999');

    expect(
      formatGoalListEntry({
        title: 'Release prep',
        status: 'complete',
        turnsUsed: 4,
        tokensUsed: 8200,
      }),
    ).toBe('[complete] Release prep · 4 turns · 8.2k tok');

    expect(
      formatGoalListEntry({
        title: 'Blocked task',
        status: 'blocked',
        turnsUsed: 1,
        maxTurns: 5,
      }),
    ).toBe('[blocked] Blocked task · 1/5 turns');
  });
});

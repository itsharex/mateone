import { describe, expect, it } from 'vitest';
import type { SessionGoalRecord } from '../features/workspace/goalApi';
import {
  BUDGET_TOKENS_REASON,
  BUDGET_TURNS_REASON,
  NO_PROGRESS_LIMIT_REASON,
  buildContinuationGoalDirective,
  buildFirstTurnGoalDirective,
  evaluateGoalTurnOutcome,
  parseGoalSlashCommand,
  parseGoalVerdict,
  stripGoalVerdictBlock,
} from '../features/workspace/goalProtocol';

function makeGoal(overrides: Partial<SessionGoalRecord> = {}): SessionGoalRecord {
  const now = 1_700_000_000_000;
  return {
    id: 'lgoal_test',
    sessionId: 'sess_1',
    title: 'Fix failing tests',
    objective: 'Fix failing tests and verify build passes',
    acceptanceCriteria: null,
    status: 'active',
    progressPct: 0,
    maxTurns: null,
    budgetTokens: null,
    noProgressLimit: 3,
    turnsUsed: 0,
    tokensUsed: 0,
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

describe('Session-bound /goal protocol and guardrails (Stage 1)', () => {
  it('parses /goal slash commands and EN/ZH aliases', () => {
    expect(parseGoalSlashCommand('hello world')).toBeNull();
    expect(parseGoalSlashCommand('/goal')).toEqual({ action: 'open-dialog' });
    expect(parseGoalSlashCommand('/goal list')).toEqual({ action: 'list' });
    expect(parseGoalSlashCommand('/goal 查看')).toEqual({ action: 'list' });
    expect(parseGoalSlashCommand('/goal stop')).toEqual({ action: 'clear' });
    expect(parseGoalSlashCommand('/goal 停止')).toEqual({ action: 'clear' });
    expect(parseGoalSlashCommand('/goal pause')).toEqual({ action: 'pause' });
    expect(parseGoalSlashCommand('/goal 暂停')).toEqual({ action: 'pause' });
    expect(parseGoalSlashCommand('/goal resume')).toEqual({ action: 'resume' });
    expect(parseGoalSlashCommand('/goal 唤醒')).toEqual({ action: 'resume' });
    expect(parseGoalSlashCommand('/goal Fix CI build')).toEqual({
      action: 'set',
      objective: 'Fix CI build',
    });
  });

  it('builds first-turn and continuation directives with verdict contract', () => {
    const first = buildFirstTurnGoalDirective('Ship feature X', { maxTurns: 20, clarify: true });
    expect(first).toContain('[Goal]');
    expect(first).toContain('Ship feature X');
    expect(first).toContain('20 turns');
    expect(first).toContain('refined_objective');

    const cont = buildContinuationGoalDirective('Ship feature X', 'Unit tests still failing');
    expect(cont).toContain('Continue working toward this goal');
    expect(cont).toContain('Unit tests still failing');
    expect(cont).toContain('"goal_status"');
  });

  it('parses fenced and bare verdict blocks and strips them from display prose', () => {
    const fenced =
      'Ran vitest and 94 files passed.\n\n```json\n{"goal_status":"complete","reason":"All tests green","refined_objective":"Fix tests and verify build"}\n```';
    expect(parseGoalVerdict(fenced)).toEqual({
      status: 'complete',
      reason: 'All tests green',
      refinedObjective: 'Fix tests and verify build',
    });
    expect(stripGoalVerdictBlock(fenced)).toBe('Ran vitest and 94 files passed.');

    const bare = 'Checking logs now.\n{"goal_status":"waiting","reason":"Waiting for deploy"}';
    expect(parseGoalVerdict(bare)).toEqual({
      status: 'waiting',
      reason: 'Waiting for deploy',
    });
    expect(stripGoalVerdictBlock(bare)).toBe('Checking logs now.');

    const normalCode = 'Example:\n```json\n{"name":"mateone","version":"1.0"}\n```';
    expect(parseGoalVerdict(normalCode)).toBeNull();
    expect(stripGoalVerdictBlock(normalCode)).toBe(normalCode);
  });

  it('handles all 4 verdict outcomes cleanly', () => {
    const base = makeGoal();
    const complete = evaluateGoalTurnOutcome(base, {
      origin: 'goal',
      sawToolUse: true,
      tokensThisTurn: 1200,
      verdict: { status: 'complete', reason: 'Build green', refinedObjective: 'Keep CI green' },
      errored: false,
      nowMs: 1000,
    });
    expect(complete.nextStatus).toBe('complete');
    expect(complete.shouldContinue).toBe(false);
    expect(complete.patch.progressPct).toBe(100);
    expect(complete.patch.objective).toBe('Keep CI green');

    const cont = evaluateGoalTurnOutcome(base, {
      origin: 'goal',
      sawToolUse: true,
      tokensThisTurn: 500,
      verdict: { status: 'continue', reason: 'Halfway done' },
      errored: false,
      nowMs: 1000,
    });
    expect(cont.nextStatus).toBe('active');
    expect(cont.shouldContinue).toBe(true);
    expect(cont.patch.turnsUsed).toBe(1);
    expect(cont.patch.noProgressStreak).toBe(0);

    const blocked = evaluateGoalTurnOutcome(base, {
      origin: 'goal',
      sawToolUse: false,
      tokensThisTurn: 200,
      verdict: { status: 'blocked', reason: 'Need API token' },
      errored: false,
      nowMs: 1000,
    });
    expect(blocked.nextStatus).toBe('blocked');
    expect(blocked.shouldContinue).toBe(false);
    expect(blocked.patch.lastReason).toBe('Need API token');

    const waiting = evaluateGoalTurnOutcome(base, {
      origin: 'goal',
      sawToolUse: false,
      tokensThisTurn: 100,
      verdict: { status: 'waiting', reason: 'Waiting for user pick' },
      errored: false,
      nowMs: 9999,
    });
    expect(waiting.nextStatus).toBe('active');
    expect(waiting.shouldContinue).toBe(false);
    expect(waiting.patch.waitingSince).toBe(9999);
  });

  it('enforces maxTurns, budgetTokens, noProgressLimit, and abort guardrails', () => {
    const turnLimited = evaluateGoalTurnOutcome(makeGoal({ maxTurns: 3, turnsUsed: 2 }), {
      origin: 'goal',
      sawToolUse: true,
      tokensThisTurn: 100,
      verdict: { status: 'continue', reason: 'more' },
      errored: false,
      nowMs: 1000,
    });
    expect(turnLimited.nextStatus).toBe('budgetLimited');
    expect(turnLimited.shouldContinue).toBe(false);
    expect(turnLimited.patch.lastReason).toBe(BUDGET_TURNS_REASON);

    const tokenLimited = evaluateGoalTurnOutcome(
      makeGoal({ budgetTokens: 1000, tokensUsed: 850 }),
      {
        origin: 'goal',
        sawToolUse: true,
        tokensThisTurn: 200,
        verdict: { status: 'continue', reason: 'more' },
        errored: false,
        nowMs: 1000,
      },
    );
    expect(tokenLimited.nextStatus).toBe('budgetLimited');
    expect(tokenLimited.shouldContinue).toBe(false);
    expect(tokenLimited.patch.lastReason).toBe(BUDGET_TOKENS_REASON);

    const noProgress = evaluateGoalTurnOutcome(
      makeGoal({ noProgressLimit: 3, noProgressStreak: 2 }),
      {
        origin: 'goal',
        sawToolUse: false,
        tokensThisTurn: 50,
        verdict: { status: 'continue', reason: 'still checking' },
        errored: false,
        nowMs: 1000,
      },
    );
    expect(noProgress.nextStatus).toBe('blocked');
    expect(noProgress.shouldContinue).toBe(false);
    expect(noProgress.patch.lastReason).toBe(NO_PROGRESS_LIMIT_REASON);

    const aborted = evaluateGoalTurnOutcome(makeGoal(), {
      origin: 'goal',
      sawToolUse: true,
      tokensThisTurn: 100,
      verdict: null,
      errored: false,
      aborted: true,
      nowMs: 1000,
    });
    expect(aborted.nextStatus).toBe('paused');
    expect(aborted.shouldContinue).toBe(false);
  });
});

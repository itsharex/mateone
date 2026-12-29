import { describe, expect, it } from 'vitest';
import type { SessionGoalRecord } from '../features/workspace/goalApi';
import { evaluateGoalTurnOutcome } from '../features/workspace/goalProtocol';
import {
  CAPACITY_OVERLOAD_REASON,
  MAX_CONSECUTIVE_OVERLOAD_ATTEMPTS,
  MAX_NETWORK_ONLINE_ATTEMPTS,
  MAX_NETWORK_RECOVERY_WINDOW_MS,
  NETWORK_OUTAGE_REASON,
  USAGE_LIMIT_REASON,
  classifyGoalTurnError,
  computeGoalRecoveryDecision,
  formatGoalListEntry,
  formatGoalRetryTime,
  redactGoalSecretText,
} from '../features/workspace/goalRecovery';

function makeGoal(overrides: Partial<SessionGoalRecord> = {}): SessionGoalRecord {
  const now = 1_700_000_000_000;
  return {
    id: 'lgoal_rec',
    sessionId: 'sess_rec',
    title: 'Overnight refactor',
    objective: 'Refactor module safely',
    acceptanceCriteria: null,
    status: 'active',
    progressPct: 0,
    maxTurns: null,
    budgetTokens: null,
    noProgressLimit: 3,
    turnsUsed: 1,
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

describe('Goal recovery, redaction, and rich listing (Stage 2)', () => {
  it('classifies rate-limit, overload, network, and fatal errors accurately', () => {
    const isoNow = Date.parse('2026-12-28T23:00:00Z');
    expect(
      classifyGoalTurnError('429 quota exceeded, resets at 2026-12-28T23:10:00Z', isoNow),
    ).toMatchObject({
      kind: 'usage_limit',
      resetAtMs: Date.parse('2026-12-28T23:10:00Z'),
    });
    expect(classifyGoalTurnError('HTTP 429 Too Many Requests; Retry-After: 45s')).toMatchObject({
      kind: 'usage_limit',
      retryAfterMs: 45_000,
    });
    expect(classifyGoalTurnError('529 overloaded_error: server busy').kind).toBe('overload');
    expect(classifyGoalTurnError('TypeError: Failed to fetch').kind).toBe('network');
    expect(classifyGoalTurnError('401 Unauthorized: invalid api key').kind).toBe('fatal');
    expect(classifyGoalTurnError('403 Forbidden').kind).toBe('fatal');
    expect(classifyGoalTurnError('model not found').kind).toBe('fatal');
  });

  it('transitions transient errors to usageLimited and enforces retry caps', () => {
    const now = 1_700_000_000_000;

    const rateRes = evaluateGoalTurnOutcome(makeGoal(), {
      origin: 'goal',
      sawToolUse: false,
      tokensThisTurn: 0,
      verdict: null,
      errored: true,
      errorMessage: '429 rate limit exceeded, Retry-After: 120',
      nowMs: now,
    });
    expect(rateRes.nextStatus).toBe('usageLimited');
    expect(rateRes.shouldContinue).toBe(false);
    expect(rateRes.patch.lastReason).toBe(USAGE_LIMIT_REASON);
    expect(rateRes.patch.usageResetAt).toBe(now + 120_000);

    const overloadCap = computeGoalRecoveryDecision(
      makeGoal({ networkOnlineAttempts: MAX_CONSECUTIVE_OVERLOAD_ATTEMPTS }),
      '503 temporarily unavailable',
      now,
    );
    expect(overloadCap.nextStatus).toBe('blocked');

    const overloadRetry = computeGoalRecoveryDecision(
      makeGoal({ networkOnlineAttempts: 0 }),
      '529 overloaded',
      now,
    );
    expect(overloadRetry.nextStatus).toBe('usageLimited');
    expect(overloadRetry.patch.lastReason).toBe(CAPACITY_OVERLOAD_REASON);

    const netRetry = computeGoalRecoveryDecision(
      makeGoal({ networkFirstFailedAt: null, networkOnlineAttempts: 0 }),
      'ECONNRESET socket hang up',
      now,
    );
    expect(netRetry.nextStatus).toBe('usageLimited');
    expect(netRetry.patch.lastReason).toBe(NETWORK_OUTAGE_REASON);
    expect(netRetry.patch.networkFirstFailedAt).toBe(now);

    const netWindowCap = computeGoalRecoveryDecision(
      makeGoal({
        networkFirstFailedAt: now - MAX_NETWORK_RECOVERY_WINDOW_MS - 1000,
        networkOnlineAttempts: 1,
      }),
      'Failed to fetch',
      now,
    );
    expect(netWindowCap.nextStatus).toBe('blocked');

    const netAttemptsCap = computeGoalRecoveryDecision(
      makeGoal({
        networkFirstFailedAt: now - 10_000,
        networkOnlineAttempts: MAX_NETWORK_ONLINE_ATTEMPTS,
      }),
      'Failed to fetch',
      now,
    );
    expect(netAttemptsCap.nextStatus).toBe('blocked');
  });

  it('redacts secrets in error reasons and formats retry countdown & goal list entries', () => {
    const raw = 'Error calling https://api.example.com?api_key=abc123456&token=xyz999 with Bearer secret_token_123 and sk-abcdefghij12345';
    const cleaned = redactGoalSecretText(raw);
    expect(cleaned).not.toContain('abc123456');
    expect(cleaned).not.toContain('xyz999');
    expect(cleaned).not.toContain('secret_token_123');
    expect(cleaned).not.toContain('sk-abcdefghij12345');

    const now = 1_700_000_000_000;
    expect(formatGoalRetryTime(now + 25_000, now)).toBe('25s');
    expect(formatGoalRetryTime(now - 5_000, now)).toBe('now');

    expect(
      formatGoalListEntry({
        title: 'Ship v2',
        status: 'active',
        waitingSince: now,
        turnsUsed: 3,
        maxTurns: 10,
        tokensUsed: 15_400,
      }),
    ).toBe('[active · waiting] Ship v2 · 3/10 turns · 15.4k tok');

    expect(
      formatGoalListEntry({
        title: 'Audit deps',
        status: 'usageLimited',
        turnsUsed: 2,
        usageResetAt: now + 30_000,
      }),
    ).toContain('[usageLimited] Audit deps · 2 turns · retry ');
  });
});

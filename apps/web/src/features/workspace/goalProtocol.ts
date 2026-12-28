import type { GoalStatus, GoalUpdatePatch, SessionGoalRecord } from './goalApi';

export type GoalSlashCommand =
  | { action: 'open-dialog' }
  | { action: 'list' }
  | { action: 'clear' }
  | { action: 'pause' }
  | { action: 'resume' }
  | { action: 'set'; objective: string };

const CLEAR_ALIASES = new Set(['clear', 'stop', 'off', 'cancel', 'reset', 'none', '停止', '清除', '取消']);
const PAUSE_ALIASES = new Set(['pause', 'hold', '暂停']);
const RESUME_ALIASES = new Set(['resume', 'wake', 'continue', 'start', '继续', '恢复', '唤醒']);
const LIST_ALIASES = new Set(['list', 'ls', 'status', 'all', '查看', '列表', '进度']);

export function parseGoalSlashCommand(raw: string): GoalSlashCommand | null {
  const trimmed = raw.trim();
  const match = /^\/goal(?:\s+([\s\S]*))?$/i.exec(trimmed);
  if (!match) return null;
  const arg = (match[1] ?? '').trim();
  if (!arg) return { action: 'open-dialog' };
  const lower = arg.toLowerCase();
  if (LIST_ALIASES.has(lower)) return { action: 'list' };
  if (CLEAR_ALIASES.has(lower)) return { action: 'clear' };
  if (PAUSE_ALIASES.has(lower)) return { action: 'pause' };
  if (RESUME_ALIASES.has(lower)) return { action: 'resume' };
  return { action: 'set', objective: arg };
}

export type GoalVerdictStatus = 'complete' | 'continue' | 'blocked' | 'waiting';

export interface GoalVerdict {
  status: GoalVerdictStatus;
  reason: string;
  refinedObjective?: string;
}

const VALID_VERDICT_STATUS = new Set<GoalVerdictStatus>([
  'complete',
  'continue',
  'blocked',
  'waiting',
]);

function extractFencedBlocks(text: string): string[] {
  const blocks: string[] = [];
  const re = /```(?:json|jsonc)?\s*([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[1] != null) blocks.push(m[1].trim());
  }
  return blocks;
}

function tryParseVerdict(candidate: string): GoalVerdict | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const status = obj.goal_status;
  if (typeof status !== 'string' || !VALID_VERDICT_STATUS.has(status as GoalVerdictStatus)) {
    return null;
  }
  const reason = typeof obj.reason === 'string' ? obj.reason.trim() : '';
  const refinedRaw = typeof obj.refined_objective === 'string' ? obj.refined_objective.trim() : '';
  return {
    status: status as GoalVerdictStatus,
    reason,
    ...(refinedRaw ? { refinedObjective: refinedRaw } : {}),
  };
}

export function parseGoalVerdict(finalText: string | null | undefined): GoalVerdict | null {
  if (!finalText || typeof finalText !== 'string') return null;

  const fenced = extractFencedBlocks(finalText);
  let lastFenced: GoalVerdict | null = null;
  for (const block of fenced) {
    const v = tryParseVerdict(block);
    if (v) lastFenced = v;
  }
  if (lastFenced) return lastFenced;

  const bareRe = /\{[^{}]*"goal_status"[^{}]*\}/gi;
  let m: RegExpExecArray | null;
  let lastBare: GoalVerdict | null = null;
  while ((m = bareRe.exec(finalText)) !== null) {
    const v = tryParseVerdict(m[0]);
    if (v) lastBare = v;
  }
  return lastBare;
}

const FENCE_OPEN_SUFFIX = /```(?:json|jsonc)?$/i;

function hasGoalVerdictKey(inner: string): boolean {
  const lower = inner.toLowerCase();
  return lower.includes('"goal_status"') || lower.includes('"goal_setup"');
}

export function stripGoalVerdictBlock(content: string): string {
  if (
    !content ||
    typeof content !== 'string' ||
    (!content.includes('goal_status') && !content.includes('goal_setup'))
  ) {
    return content;
  }
  const trimmed = content.trimEnd();
  const openBrace = trimmed.lastIndexOf('{');
  if (openBrace < 0) return content;
  const closeBrace = trimmed.indexOf('}', openBrace + 1);
  if (closeBrace < 0) return content;
  const inner = trimmed.slice(openBrace + 1, closeBrace);
  if (!hasGoalVerdictKey(inner)) return content;
  const afterClose = trimmed.slice(closeBrace + 1);
  if (afterClose.endsWith('```') && afterClose.slice(0, -3).trim() === '') {
    const beforeBrace = trimmed.slice(0, openBrace).trimEnd();
    const fenceOpen = FENCE_OPEN_SUFFIX.exec(beforeBrace);
    if (fenceOpen) {
      return beforeBrace.slice(0, fenceOpen.index).trimEnd();
    }
  }
  if (afterClose === '') {
    return trimmed.slice(0, openBrace).trimEnd();
  }
  return content;
}

function buildVerdictContract(includeRefinedObjective: boolean): string {
  const blockLine = includeRefinedObjective
    ? '{"goal_status":"complete|continue|blocked|waiting","reason":"<one short sentence>","refined_objective":"<OPTIONAL — include only if you clarified a vague goal this turn>"}'
    : '{"goal_status":"complete|continue|blocked|waiting","reason":"<one short sentence>"}';
  const lines = [
    'When you finish working this turn, end your reply with EXACTLY this fenced block (and nothing after it):',
    '',
    '```json',
    blockLine,
    '```',
    '',
    'Rules for the verdict:',
    '- "complete": the goal is verifiably done. Actually run the check (tests/build/etc.) and show its output before claiming complete.',
    '- "continue": real work remains; you made progress and want another autonomous turn.',
    '- "blocked": you cannot proceed without human input (decision, credential, or permission). Put what you need in "reason".',
    '- "waiting": nothing actionable this turn because progress depends on external events (another task, long-running process, or user input). Auto-continuation pauses until woken.',
  ];
  if (includeRefinedObjective) {
    lines.push(
      '- "refined_objective": OPTIONAL. Include only if you clarified a vague goal and now have a concrete one-sentence objective.',
    );
  }
  lines.push('Do real work with tools each turn instead of chatting. Emit the verdict block every turn.');
  return lines.join('\n');
}

export function buildFirstTurnGoalDirective(
  objective: string,
  opts?: { maxTurns?: number | null; clarify?: boolean },
): string {
  const clarify = opts?.clarify !== false;
  const parts = [
    '[Goal] Work autonomously toward this goal across multiple turns until it is met:',
    '',
    objective.trim(),
  ];
  if (clarify) {
    parts.push(
      '',
      '---',
      'Sanity check: if this goal is clear enough to execute and verify, start working immediately without asking.',
      opts?.maxTurns != null
        ? `Current turn budget: ${opts.maxTurns} turns.`
        : '',
      'Only if the goal is genuinely too vague to know what "complete" means (e.g. "improve things"), briefly ask 2-3 concrete candidate goals and emit "goal_status":"waiting". When the user picks one, refine via "refined_objective".',
    );
  }
  parts.push('', '---', buildVerdictContract(clarify));
  return parts.filter((line, idx) => !(line === '' && parts[idx - 1] === '')).join('\n');
}

export function buildContinuationGoalDirective(
  objective: string,
  lastReason?: string | null,
): string {
  const lines = [
    '[Goal] Continue working toward this goal:',
    '',
    objective.trim(),
  ];
  if (lastReason?.trim()) {
    lines.push('', `Last status note: ${lastReason.trim()}`);
  }
  lines.push('', '---', buildVerdictContract(false));
  return lines.join('\n');
}

export interface GoalTurnOutcomeInput {
  origin: 'goal' | 'user';
  sawToolUse: boolean;
  tokensThisTurn: number;
  verdict: GoalVerdict | null;
  errored: boolean;
  errorMessage?: string;
  aborted?: boolean;
  nowMs: number;
}

export interface GoalTurnDecision {
  patch: GoalUpdatePatch;
  nextStatus: GoalStatus;
  shouldContinue: boolean;
}

export const NO_PROGRESS_LIMIT_REASON = 'no_progress_limit';
export const BUDGET_TURNS_REASON = 'max_turns_reached';
export const BUDGET_TOKENS_REASON = 'budget_tokens_reached';

export function evaluateGoalTurnOutcome(
  goal: SessionGoalRecord,
  input: GoalTurnOutcomeInput,
): GoalTurnDecision {
  const isGoalTurn = input.origin === 'goal';
  const nextTurns = isGoalTurn ? goal.turnsUsed + 1 : goal.turnsUsed;
  const addedTokens =
    Number.isFinite(input.tokensThisTurn) && input.tokensThisTurn > 0
      ? Math.floor(input.tokensThisTurn)
      : 0;
  const nextTokens = goal.tokensUsed + addedTokens;
  const objectivePatch =
    input.verdict?.refinedObjective && input.verdict.refinedObjective !== goal.objective
      ? {
          objective: input.verdict.refinedObjective,
          title: input.verdict.refinedObjective.slice(0, 60),
        }
      : {};

  if (input.aborted) {
    return {
      nextStatus: 'paused',
      shouldContinue: false,
      patch: {
        ...objectivePatch,
        status: 'paused',
        turnsUsed: nextTurns,
        tokensUsed: nextTokens,
        waitingSince: null,
      },
    };
  }

  if (input.verdict?.status === 'complete') {
    return {
      nextStatus: 'complete',
      shouldContinue: false,
      patch: {
        ...objectivePatch,
        status: 'complete',
        progressPct: 100,
        turnsUsed: nextTurns,
        tokensUsed: nextTokens,
        noProgressStreak: 0,
        lastReason: input.verdict.reason || 'Goal completed',
        waitingSince: null,
        usageResetAt: null,
        networkFirstFailedAt: null,
        networkOnlineAttempts: 0,
      },
    };
  }

  if (input.verdict?.status === 'blocked') {
    return {
      nextStatus: 'blocked',
      shouldContinue: false,
      patch: {
        ...objectivePatch,
        status: 'blocked',
        turnsUsed: nextTurns,
        tokensUsed: nextTokens,
        noProgressStreak: 0,
        lastReason: input.verdict.reason || 'agent reported blocked',
        waitingSince: null,
        usageResetAt: null,
      },
    };
  }

  if (input.verdict?.status === 'waiting') {
    return {
      nextStatus: 'active',
      shouldContinue: false,
      patch: {
        ...objectivePatch,
        status: 'active',
        turnsUsed: nextTurns,
        tokensUsed: nextTokens,
        noProgressStreak: 0,
        lastReason: input.verdict.reason || 'waiting for external input',
        waitingSince: input.nowMs,
        usageResetAt: null,
      },
    };
  }

  if (input.errored) {
    return {
      nextStatus: 'blocked',
      shouldContinue: false,
      patch: {
        ...objectivePatch,
        status: 'blocked',
        turnsUsed: nextTurns,
        tokensUsed: nextTokens,
        lastReason: input.errorMessage?.trim()
          ? `turn failed: ${input.errorMessage.trim().slice(0, 240)}`
          : 'turn failed: unknown error',
        waitingSince: null,
      },
    };
  }

  const nextStreak = input.sawToolUse ? 0 : isGoalTurn ? goal.noProgressStreak + 1 : 0;

  if (goal.maxTurns != null && nextTurns >= goal.maxTurns) {
    return {
      nextStatus: 'budgetLimited',
      shouldContinue: false,
      patch: {
        ...objectivePatch,
        status: 'budgetLimited',
        turnsUsed: nextTurns,
        tokensUsed: nextTokens,
        noProgressStreak: nextStreak,
        lastReason: BUDGET_TURNS_REASON,
        waitingSince: null,
      },
    };
  }

  if (goal.budgetTokens != null && nextTokens >= goal.budgetTokens) {
    return {
      nextStatus: 'budgetLimited',
      shouldContinue: false,
      patch: {
        ...objectivePatch,
        status: 'budgetLimited',
        turnsUsed: nextTurns,
        tokensUsed: nextTokens,
        noProgressStreak: nextStreak,
        lastReason: BUDGET_TOKENS_REASON,
        waitingSince: null,
      },
    };
  }

  if (goal.noProgressLimit != null && nextStreak >= goal.noProgressLimit) {
    return {
      nextStatus: 'blocked',
      shouldContinue: false,
      patch: {
        ...objectivePatch,
        status: 'blocked',
        turnsUsed: nextTurns,
        tokensUsed: nextTokens,
        noProgressStreak: nextStreak,
        lastReason: NO_PROGRESS_LIMIT_REASON,
        waitingSince: null,
      },
    };
  }

  const progressPct =
    goal.maxTurns != null && goal.maxTurns > 0
      ? Math.min(95, Math.round((nextTurns / goal.maxTurns) * 100))
      : Math.min(90, nextTurns * 10);

  return {
    nextStatus: 'active',
    shouldContinue: true,
    patch: {
      ...objectivePatch,
      status: 'active',
      progressPct,
      turnsUsed: nextTurns,
      tokensUsed: nextTokens,
      noProgressStreak: nextStreak,
      lastReason: input.verdict?.reason || goal.lastReason,
      waitingSince: null,
      usageResetAt: null,
      networkFirstFailedAt: null,
      networkOnlineAttempts: 0,
    },
  };
}

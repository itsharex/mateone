import type { GoalStatus, GoalUpdatePatch, SessionGoalRecord } from './goalApi';
import { computeGoalRecoveryDecision } from './goalRecovery';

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

function findTrailingJsonObject(text: string): { start: number; end: number; raw: string } | null {
  const trimmed = text.trimEnd();
  if (!trimmed.endsWith('}')) return null;
  const end = trimmed.length;
  const searchStart = Math.max(0, end - 2048);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = end - 1; i >= searchStart; i -= 1) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '"') {
        // Count preceding backslashes to distinguish escaped quote vs string boundary
        let bs = 0;
        let k = i - 1;
        while (k >= 0 && trimmed[k] === '\\') {
          bs += 1;
          k -= 1;
        }
        if (bs % 2 === 0) {
          inString = false;
        }
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '}') {
      depth += 1;
    } else if (ch === '{') {
      depth -= 1;
      if (depth === 0) {
        const raw = trimmed.slice(i, end);
        return { start: i, end, raw };
      }
    }
  }
  return null;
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

  // Backward balanced-brace scan handles nested `{}` inside JSON string values like "reason"
  const trailing = findTrailingJsonObject(finalText);
  if (trailing) {
    const v = tryParseVerdict(trailing.raw);
    if (v) return v;
  }

  const bareRe = /\{[^{}]*"goal_status"[^{}]*\}/gi;
  let m: RegExpExecArray | null;
  let lastBare: GoalVerdict | null = null;
  while ((m = bareRe.exec(finalText)) !== null) {
    const v = tryParseVerdict(m[0]);
    if (v) lastBare = v;
  }
  return lastBare;
}

const STREAMING_VERDICT_FENCE_RE =
  /```(?:json|jsonc)?\s*\{\s*"goal_(?:status|setup)"[\s\S]*$/i;

function isGoalProtocolObject(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      ('goal_status' in parsed || 'goal_setup' in parsed)
    );
  } catch {
    return false;
  }
}

export function stripGoalVerdictBlock(
  content: string,
  opts?: { isStreaming?: boolean },
): string {
  if (!content || typeof content !== 'string') {
    return content;
  }
  if (!content.includes('goal_status') && !content.includes('goal_setup')) {
    return content;
  }

  const trimmed = content.trimEnd();

  // 1. Trailing complete fenced JSON/JSONC verdict block (handles `{}` inside reason)
  if (trimmed.endsWith('```')) {
    const withoutClose = trimmed.slice(0, -3);
    const openFenceIdx = withoutClose.lastIndexOf('```');
    if (openFenceIdx >= 0) {
      const fenceInner = withoutClose
        .slice(openFenceIdx + 3)
        .replace(/^(?:jsonc?)?\s*/i, '')
        .trim();
      if (isGoalProtocolObject(fenceInner)) {
        return trimmed.slice(0, openFenceIdx).trimEnd();
      }
    }
  }

  // 2. Trailing bare JSON verdict object (balanced-brace scan)
  const trailingObj = findTrailingJsonObject(trimmed);
  if (trailingObj && isGoalProtocolObject(trailingObj.raw)) {
    return trimmed.slice(0, trailingObj.start).trimEnd();
  }

  // 3. During live streaming, hide an in-progress trailing unclosed verdict fence
  if (opts?.isStreaming) {
    const m = STREAMING_VERDICT_FENCE_RE.exec(trimmed);
    if (m) {
      return trimmed.slice(0, m.index).trimEnd();
    }
  }

  return content;
}

export function hasTrailingGoalVerdictBlock(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  return stripGoalVerdictBlock(text) !== text;
}

export function shouldPrependGoalInactiveNote(input: {
  goal: { status: string; usageResetAt: number | null } | null;
  latestAssistantText: string;
}): boolean {
  const g = input.goal;
  const stillContinues =
    g != null &&
    (g.status === 'active' || (g.status === 'usageLimited' && g.usageResetAt != null));
  if (stillContinues) return false;
  return hasTrailingGoalVerdictBlock(input.latestAssistantText);
}

export function buildGoalInactiveNote(isZh = false): string {
  if (isZh) {
    return [
      '[目标状态] 本会话当前没有运行中的目标，此前回复末尾的 goal_status 裁决块仅属于目标模式。',
      '本轮回复末尾不要再输出 goal_status 裁决块，也不要承诺会自动继续推进。',
      '如需持续多轮推进，请提示用户开启 /goal 或设置定时任务。',
    ].join('\n');
  }
  return [
    '[Goal Status] No autonomous goal is currently running in this session; earlier goal_status blocks applied only to Goal Mode.',
    'Do NOT emit a goal_status verdict block at the end of this reply, and do NOT promise automatic continuation.',
    'If ongoing autonomous work is desired, suggest starting /goal or creating a schedule.',
  ].join('\n');
}

export function buildGoalUserPrompt(
  kind: 'first' | 'continue',
  objective: string,
  opts?: { turnNumber?: number; lastReason?: string | null },
): string {
  const cleanObj = objective.trim();
  if (kind === 'first') {
    return `[Goal] ${cleanObj}`;
  }
  const label = opts?.turnNumber ? `[Goal · #${opts.turnNumber}]` : '[Goal]';
  const note = opts?.lastReason?.trim();
  return note ? `${label} Continue: ${note}` : `${label} Continue: ${cleanObj}`;
}

export function buildGoalSystemDirective(
  kind: 'first' | 'continue',
  objective: string,
  opts?: { maxTurns?: number | null; clarify?: boolean; lastReason?: string | null },
): string {
  const clarify = kind === 'first' && opts?.clarify !== false;
  if (kind === 'first') {
    return buildFirstTurnGoalDirective(objective, {
      maxTurns: opts?.maxTurns ?? null,
      clarify,
    });
  }
  return buildContinuationGoalDirective(objective, opts?.lastReason ?? null);
}

export function exceedsGoalBudget(
  goal: Pick<SessionGoalRecord, 'maxTurns' | 'turnsUsed' | 'budgetTokens' | 'tokensUsed'>,
): boolean {
  return (
    (goal.maxTurns != null && goal.turnsUsed >= goal.maxTurns) ||
    (goal.budgetTokens != null && goal.tokensUsed >= goal.budgetTokens)
  );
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
    const recovery = computeGoalRecoveryDecision(goal, input.errorMessage, input.nowMs);
    const isTransientNoTokens =
      recovery.nextStatus === 'usageLimited' &&
      (recovery.patch.lastReason === 'network_outage' || addedTokens === 0);
    return {
      nextStatus: recovery.nextStatus,
      shouldContinue: false,
      patch: {
        ...objectivePatch,
        turnsUsed: isTransientNoTokens ? goal.turnsUsed : nextTurns,
        tokensUsed: nextTokens,
        ...recovery.patch,
      },
    };
  }

  // User follow-up turn wakes a waiting goal or unblocks a blocked goal without burning turnsUsed
  if (!isGoalTurn) {
    return {
      nextStatus: 'active',
      shouldContinue: true,
      patch: {
        ...objectivePatch,
        status: 'active',
        turnsUsed: goal.turnsUsed,
        tokensUsed: nextTokens,
        noProgressStreak: 0,
        lastReason: null,
        waitingSince: null,
        usageResetAt: null,
        networkFirstFailedAt: null,
        networkOnlineAttempts: 0,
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

export const IN_FLIGHT_TURNS_STORAGE_KEY = 'mateone.inFlightTurns.v1';
export const AUTO_RESUMED_LEGACY_MSG_IDS_KEY = 'mateone.autoResumedLegacyMsgIds.v1';
export const CLI_HARNESSES_CACHE_KEY = 'mateone.cliHarnesses.cache.v1';

export const IN_FLIGHT_TTL_MS = 6 * 60 * 60 * 1000;
export const MAX_AUTO_RESUME_ATTEMPTS = 2;
export const LEGACY_ORPHAN_WINDOW_MS = 15 * 60 * 1000;

export interface InFlightTurnRecord {
  sessionId: string;
  prompt: string;
  modelSelection?: string;
  harnessKind?: string;
  workspaceRoot?: string;
  startedAtMs: number;
  updatedAtMs: number;
  resumeAttempts: number;
}

export interface AutoResumeClaim {
  source: 'journal' | 'recent_orphan';
  prompt: string;
  modelSelection?: string;
  attempt: number;
}

export interface MinimalSessionMessage {
  id: string;
  role: string;
  contentText: string | null;
  createdAt: number;
}

const claimedThisBoot = new Set<string>();

export function resetBootAutoResumeClaimsForTest(): void {
  claimedThisBoot.clear();
}

function readJournalMap(): Record<string, InFlightTurnRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(IN_FLIGHT_TURNS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, InFlightTurnRecord>;
  } catch {
    return {};
  }
}

function writeJournalMap(map: Record<string, InFlightTurnRecord>): void {
  if (typeof window === 'undefined') return;
  try {
    const keys = Object.keys(map);
    if (keys.length === 0) {
      window.localStorage.removeItem(IN_FLIGHT_TURNS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(IN_FLIGHT_TURNS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // ignore storage quota errors
  }
}

function readLegacyResumedIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(AUTO_RESUMED_LEGACY_MSG_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function rememberLegacyResumedId(msgId: string): void {
  if (typeof window === 'undefined' || !msgId) return;
  try {
    const prev = readLegacyResumedIds().filter((id) => id !== msgId);
    prev.unshift(msgId);
    window.localStorage.setItem(
      AUTO_RESUMED_LEGACY_MSG_IDS_KEY,
      JSON.stringify(prev.slice(0, 60)),
    );
  } catch {
    // ignore
  }
}

export function recordInFlightTurn(params: {
  sessionId: string;
  prompt: string;
  modelSelection?: string;
  harnessKind?: string;
  workspaceRoot?: string;
  startedAtMs?: number;
}): void {
  const sid = params.sessionId.trim();
  const prompt = params.prompt.trim();
  if (!sid || !prompt) return;
  const now = params.startedAtMs ?? Date.now();
  const map = readJournalMap();
  const prev = map[sid];
  const sameTurn = prev && prev.prompt === prompt;
  map[sid] = {
    sessionId: sid,
    prompt,
    modelSelection: params.modelSelection ?? prev?.modelSelection,
    harnessKind: params.harnessKind ?? prev?.harnessKind,
    workspaceRoot: params.workspaceRoot ?? prev?.workspaceRoot,
    startedAtMs: sameTurn ? prev.startedAtMs : now,
    updatedAtMs: now,
    resumeAttempts: sameTurn ? prev.resumeAttempts : 0,
  };
  writeJournalMap(map);
}

export function clearInFlightTurn(sessionId: string | null | undefined): void {
  if (!sessionId) return;
  const map = readJournalMap();
  if (sessionId in map) {
    delete map[sessionId];
    writeJournalMap(map);
  }
}

export function listResumableInFlightTurns(nowMs = Date.now()): InFlightTurnRecord[] {
  const map = readJournalMap();
  let mutated = false;
  const valid: InFlightTurnRecord[] = [];
  for (const [sid, rec] of Object.entries(map)) {
    const age = nowMs - (rec?.updatedAtMs || rec?.startedAtMs || 0);
    if (
      !rec ||
      !rec.sessionId ||
      !rec.prompt ||
      age > IN_FLIGHT_TTL_MS ||
      rec.resumeAttempts >= MAX_AUTO_RESUME_ATTEMPTS
    ) {
      delete map[sid];
      mutated = true;
      continue;
    }
    valid.push(rec);
  }
  if (mutated) writeJournalMap(map);
  valid.sort((a, b) => b.startedAtMs - a.startedAtMs);
  return valid;
}

export function getLatestResumableTurn(nowMs = Date.now()): InFlightTurnRecord | null {
  return listResumableInFlightTurns(nowMs)[0] ?? null;
}

export function claimTurnForAutoResume(
  sessionId: string,
  messages: readonly MinimalSessionMessage[],
  nowMs = Date.now(),
): AutoResumeClaim | null {
  if (!sessionId || messages.length === 0) {
    clearInFlightTurn(sessionId);
    return null;
  }
  const lastMsg = messages[messages.length - 1];
  if (!lastMsg || lastMsg.role !== 'user') {
    // Already answered or not a dangling user prompt.
    clearInFlightTurn(sessionId);
    return null;
  }
  const promptText = (lastMsg.contentText ?? '').trim();
  if (!promptText) {
    clearInFlightTurn(sessionId);
    return null;
  }
  if (claimedThisBoot.has(sessionId)) {
    return null;
  }

  // 1) Primary source: durable journal entry surviving force-quit / crash.
  const map = readJournalMap();
  const rec = map[sessionId];
  if (rec) {
    const age = nowMs - (rec.updatedAtMs || rec.startedAtMs || 0);
    if (age > IN_FLIGHT_TTL_MS || rec.resumeAttempts >= MAX_AUTO_RESUME_ATTEMPTS) {
      delete map[sessionId];
      writeJournalMap(map);
      return null;
    }
    const nextAttempt = rec.resumeAttempts + 1;
    map[sessionId] = {
      ...rec,
      updatedAtMs: nowMs,
      resumeAttempts: nextAttempt,
    };
    writeJournalMap(map);
    claimedThisBoot.add(sessionId);
    return {
      source: 'journal',
      prompt: promptText,
      modelSelection: rec.modelSelection,
      attempt: nextAttempt,
    };
  }

  // 2) Fallback: pre-upgrade / unflushed fresh orphan inside recent window.
  const msgAge = nowMs - (lastMsg.createdAt || 0);
  if (lastMsg.createdAt > 0 && msgAge >= 0 && msgAge <= LEGACY_ORPHAN_WINDOW_MS) {
    const seen = readLegacyResumedIds();
    if (!seen.includes(lastMsg.id)) {
      rememberLegacyResumedId(lastMsg.id);
      claimedThisBoot.add(sessionId);
      return {
        source: 'recent_orphan',
        prompt: promptText,
        modelSelection: undefined,
        attempt: 1,
      };
    }
  }

  return null;
}

export function scheduleIdleTask(fn: () => void, timeoutMs = 1500): () => void {
  if (typeof window === 'undefined') {
    fn();
    return () => {};
  }
  const w = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(fn, { timeout: timeoutMs });
    return () => {
      if (typeof w.cancelIdleCallback === 'function') w.cancelIdleCallback(id);
    };
  }
  const timer = window.setTimeout(fn, Math.min(timeoutMs, 250));
  return () => window.clearTimeout(timer);
}

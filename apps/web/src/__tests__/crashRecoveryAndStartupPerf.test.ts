import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import appShellSrc from '../components/AppShell.tsx?raw';
import workspaceIdeSrc from '../features/workspace/WorkspaceIdeView.tsx?raw';
import {
  IN_FLIGHT_TTL_MS,
  LEGACY_ORPHAN_WINDOW_MS,
  MAX_AUTO_RESUME_ATTEMPTS,
  claimTurnForAutoResume,
  clearInFlightTurn,
  getLatestResumableTurn,
  recordInFlightTurn,
  resetBootAutoResumeClaimsForTest,
} from '../features/workspace/inFlightTurnJournal';

const memoryStorage = new Map<string, string>();

beforeAll(() => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (k: string) => memoryStorage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          memoryStorage.set(k, v);
        },
        removeItem: (k: string) => {
          memoryStorage.delete(k);
        },
        clear: () => {
          memoryStorage.clear();
        },
      },
    },
  });
});

describe('crash-evidenced auto-resume journal & startup perf', () => {
  beforeEach(() => {
    memoryStorage.clear();
    resetBootAutoResumeClaimsForTest();
  });

  it('clears journal on normal finish and leaves nothing to resume', () => {
    recordInFlightTurn({
      sessionId: 'sess-ok',
      prompt: 'write report',
      modelSelection: 'cloud::deepseek-flash',
    });
    expect(getLatestResumableTurn()?.sessionId).toBe('sess-ok');
    clearInFlightTurn('sess-ok');
    expect(getLatestResumableTurn()).toBeNull();
  });

  it('resumes surviving journal turn once per boot when trailing message is user', () => {
    const now = 1_700_000_000_000;
    recordInFlightTurn({
      sessionId: 'sess-crash',
      prompt: 'build presentation',
      modelSelection: 'local::qwen3',
      startedAtMs: now - 10_000,
    });

    const msgs = [{ id: 'm1', role: 'user', contentText: 'build presentation', createdAt: now - 10_000 }];
    const claim1 = claimTurnForAutoResume('sess-crash', msgs, now);
    expect(claim1).toEqual({
      source: 'journal',
      prompt: 'build presentation',
      modelSelection: 'local::qwen3',
      attempt: 1,
    });

    // StrictMode / second render in same boot is deduped
    expect(claimTurnForAutoResume('sess-crash', msgs, now)).toBeNull();

    // Next boot still within MAX_AUTO_RESUME_ATTEMPTS allows retry #2
    resetBootAutoResumeClaimsForTest();
    const claim2 = claimTurnForAutoResume('sess-crash', msgs, now + 5_000);
    expect(claim2?.attempt).toBe(MAX_AUTO_RESUME_ATTEMPTS);

    // Next boot after exhausting attempts stops auto-resuming to prevent crash loops
    resetBootAutoResumeClaimsForTest();
    expect(claimTurnForAutoResume('sess-crash', msgs, now + 10_000)).toBeNull();
  });

  it('clears journal and skips resume when trailing message is already assistant', () => {
    const now = 1_700_000_000_000;
    recordInFlightTurn({
      sessionId: 'sess-done',
      prompt: 'hello',
      startedAtMs: now - 1_000,
    });
    const msgs = [
      { id: 'm1', role: 'user', contentText: 'hello', createdAt: now - 1_000 },
      { id: 'm2', role: 'assistant', contentText: 'hi!', createdAt: now - 500 },
    ];
    expect(claimTurnForAutoResume('sess-done', msgs, now)).toBeNull();
    expect(getLatestResumableTurn(now)).toBeNull();
  });

  it('prunes expired records and resumes fresh pre-upgrade orphan only once', () => {
    const now = 1_700_000_000_000;
    recordInFlightTurn({
      sessionId: 'sess-old',
      prompt: 'stale',
      startedAtMs: now - IN_FLIGHT_TTL_MS - 1_000,
    });
    expect(getLatestResumableTurn(now)).toBeNull();

    const freshMsgs = [
      { id: 'legacy-1', role: 'user', contentText: 'fresh crash prompt', createdAt: now - 60_000 },
    ];
    const claim = claimTurnForAutoResume('sess-legacy', freshMsgs, now);
    expect(claim).toEqual({
      source: 'recent_orphan',
      prompt: 'fresh crash prompt',
      modelSelection: undefined,
      attempt: 1,
    });

    resetBootAutoResumeClaimsForTest();
    expect(claimTurnForAutoResume('sess-legacy', freshMsgs, now + 1000)).toBeNull();

    const oldOrphan = [
      {
        id: 'legacy-old',
        role: 'user',
        contentText: 'ancient',
        createdAt: now - LEGACY_ORPHAN_WINDOW_MS - 10_000,
      },
    ];
    expect(claimTurnForAutoResume('sess-ancient', oldOrphan, now)).toBeNull();
  });

  it('lazy-loads heavy overlays and eliminates focus CLI probe storms on startup', () => {
    expect(workspaceIdeSrc).toContain("import('../database/DatabaseConnectorDrawer')");
    expect(workspaceIdeSrc).toContain("import('./WorkspaceInspectorDrawer')");
    expect(workspaceIdeSrc).toContain("import('../workflow/WorkflowRunnerModal')");
    expect(workspaceIdeSrc).toContain('scheduleIdleTask');
    expect(workspaceIdeSrc).not.toContain("window.addEventListener('focus', onRefreshIfEmpty)");

    expect(appShellSrc).toContain('if (children) return;');
    expect(appShellSrc).toContain("import('./CommandPaletteModal')");
    expect(appShellSrc).toContain("import('../features/workbench/DevToolkitModal')");
    expect(appShellSrc).not.toContain("import { OPEN_DEV_TOOLKIT_EVENT }");
  });
});

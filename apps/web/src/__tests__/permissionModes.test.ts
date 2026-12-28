import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_PERMISSION_MODES,
  PRIMARY_PERMISSION_MODES,
  cycleWorkspacePermissionMode,
  evaluateAutoPermissionViaRuntime,
  isReadOnlyToolName,
  normalizeWorkspacePermissionMode,
} from '../features/workspace/permissionModes';
import {
  readSavedPermissionMode,
  writeSavedPermissionMode,
} from '../features/workspace/workspaceTypes';

describe('permissionModes', () => {
  const mem = new Map<string, string>();
  beforeEach(() => {
    mem.clear();
    const mockStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, String(v)),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => mem.clear(),
    };
    Object.defineProperty(globalThis, 'localStorage', { value: mockStorage, configurable: true });
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: mockStorage },
      configurable: true,
    });
  });

  it('exposes the three primary modes matching the selector menu', () => {
    expect(PRIMARY_PERMISSION_MODES).toEqual(['default', 'auto', 'bypassPermissions']);
    expect(ALL_PERMISSION_MODES).toEqual(['default', 'auto', 'bypassPermissions', 'plan']);
  });

  it('normalizes legacy acceptEdits to auto and rejects unknown values', () => {
    expect(normalizeWorkspacePermissionMode('default')).toBe('default');
    expect(normalizeWorkspacePermissionMode('auto')).toBe('auto');
    expect(normalizeWorkspacePermissionMode('bypassPermissions')).toBe('bypassPermissions');
    expect(normalizeWorkspacePermissionMode('plan')).toBe('plan');
    expect(normalizeWorkspacePermissionMode('acceptEdits')).toBe('auto');
    expect(normalizeWorkspacePermissionMode('unknown')).toBe('default');
    expect(normalizeWorkspacePermissionMode(null)).toBe('default');
  });

  it('cycles default -> auto -> bypassPermissions -> default cleanly', () => {
    expect(cycleWorkspacePermissionMode('default')).toBe('auto');
    expect(cycleWorkspacePermissionMode('auto')).toBe('bypassPermissions');
    expect(cycleWorkspacePermissionMode('acceptEdits')).toBe('bypassPermissions');
    expect(cycleWorkspacePermissionMode('bypassPermissions')).toBe('default');
    expect(cycleWorkspacePermissionMode('plan')).toBe('default');
  });

  it('persists and restores all supported modes in localStorage', () => {
    for (const mode of ALL_PERMISSION_MODES) {
      writeSavedPermissionMode(mode);
      expect(readSavedPermissionMode()).toBe(mode);
    }
    window.localStorage.setItem('mateone.workspace.cliPermissionMode', 'acceptEdits');
    expect(readSavedPermissionMode()).toBe('auto');
  });

  it('classifies read-only tool names accurately', () => {
    expect(isReadOnlyToolName('read_file')).toBe(true);
    expect(isReadOnlyToolName('search_code')).toBe(true);
    expect(isReadOnlyToolName('git_status')).toBe(true);
    expect(isReadOnlyToolName('write_file')).toBe(false);
    expect(isReadOnlyToolName('shell_exec')).toBe(false);
  });

  it('returns runtime verdict and falls back safely to ask on errors', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          verdict: 'allow',
          risk: 'low',
          reason: 'Read-only action',
          source: 'deterministic',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    try {
      const res = await evaluateAutoPermissionViaRuntime({
        kind: 'read_file',
        title: 'Read README.md',
        detail: 'README.md',
      });
      expect(res.verdict).toBe('allow');
      expect(res.source).toBe('deterministic');
    } finally {
      spy.mockRestore();
    }

    const failSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('offline'));
    try {
      const fallback = await evaluateAutoPermissionViaRuntime({
        kind: 'command',
        title: 'Delete',
        detail: 'rm -rf /tmp/x',
      });
      expect(fallback.verdict).toBe('ask');
      expect(fallback.source).toBe('fallback');
    } finally {
      failSpy.mockRestore();
    }
  });
});

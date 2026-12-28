import { describe, expect, it, vi } from 'vitest';
import { parseSectionFromPath, sectionToPath } from '../lib/router';
import { DEFAULT_NAV_ORDER, DEFAULT_PINNED_NAV_IDS } from '../components/sidebarNavPrefs';
import {
  changeKindShort,
  fetchCodeFile,
  searchProjectCode,
  statusBadgeColor,
} from '../features/git-studio/gitStudioApi';
import { escapeHtml, highlightCodeLine, inferLanguageFromPath } from '../features/git-studio/syntaxHighlight';
import { computeGraphSvgWidth, graphColor, laneX } from '../features/git-studio/GitLogGraphSvg';
import { buildGitProjectPickerSections } from '../features/git-studio/GitProjectPicker';
import type { ManagedProject } from '../features/projects/projectsStore';

describe('Git Studio navigation and helpers', () => {
  it('routes /git, /code, and /git-studio to git section', () => {
    expect(parseSectionFromPath('/git')).toBe('git');
    expect(parseSectionFromPath('/code')).toBe('git');
    expect(parseSectionFromPath('/git-studio')).toBe('git');
    expect(sectionToPath('git')).toBe('/git');
  });

  it('places git right after projects inside More menu by default', () => {
    const pIdx = DEFAULT_NAV_ORDER.indexOf('projects');
    const gIdx = DEFAULT_NAV_ORDER.indexOf('git');
    expect(pIdx).toBeGreaterThanOrEqual(0);
    expect(gIdx).toBe(pIdx + 1);
    expect(DEFAULT_PINNED_NAV_IDS).not.toContain('git');
    expect(DEFAULT_PINNED_NAV_IDS).not.toContain('projects');
    expect(DEFAULT_PINNED_NAV_IDS).not.toContain('artifacts');
  });

  it('maps change kinds and status colors consistently', () => {
    expect(changeKindShort('modified')).toBe('M');
    expect(changeKindShort('added')).toBe('A');
    expect(changeKindShort('deleted')).toBe('D');
    expect(changeKindShort('renamed')).toBe('R');
    expect(changeKindShort('untracked')).toBe('?');
    expect(statusBadgeColor('A')).toBe('#10b981');
    expect(statusBadgeColor('D')).toBe('#ef4444');
  });

  it('infers languages and escapes unsafe HTML when highlighting', () => {
    expect(inferLanguageFromPath('rust/crates/git-studio/src/lib.rs')).toBe('rust');
    expect(inferLanguageFromPath('apps/web/src/App.tsx')).toBe('typescript');
    expect(escapeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    const html = highlightCodeLine('const x = "<img onerror=1>";', 'typescript');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('computes graph lane positions and SVG widths cleanly', () => {
    expect(laneX(0)).toBe(10);
    expect(laneX(2)).toBe(38);
    expect(computeGraphSvgWidth(1)).toBeGreaterThanOrEqual(20);
    expect(computeGraphSvgWidth(4)).toBeGreaterThan(computeGraphSvgWidth(1));
    expect(graphColor(0)).not.toBe(graphColor(1));
    expect(graphColor(8)).toBe(graphColor(0));
  });

  it('sends true/false boolean query strings for file blame and search', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    try {
      await fetchCodeFile('/repo', 'a.rs', true);
      expect(String(fetchSpy.mock.calls[0][0])).toContain('blame=true');
      await fetchCodeFile('/repo', 'a.rs', false);
      expect(String(fetchSpy.mock.calls[1][0])).toContain('blame=false');
      await searchProjectCode('/repo', 'foo', true, 10);
      expect(String(fetchSpy.mock.calls[2][0])).toContain('caseSensitive=true');
      await searchProjectCode('/repo', 'foo', false, 10);
      expect(String(fetchSpy.mock.calls[3][0])).toContain('caseSensitive=false');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('deduplicates and filters GitProjectPicker sections cleanly', () => {
    const mkProj = (id: string, name: string, rootPath: string): ManagedProject => ({
      id,
      name,
      summary: `${name} summary`,
      rootPath,
      kind: 'code',
      appIds: [],
      companionIds: [],
      tasks: [],
      createdAt: 1,
      updatedAt: 1,
      lastActiveAt: 1,
    });
    const res = buildGitProjectPickerSections({
      favorites: [{ path: '/work/mateone', name: 'mateone', pinnedAt: 1 }],
      projects: [
        mkProj('1', 'MateOne', '/work/mateone'),
        mkProj('2', 'Docs Hub', '/work/docs-hub'),
      ],
      recents: [
        { path: '/work/docs-hub', name: 'docs-hub', usedAt: 2 },
        { path: '/tmp/scratch-repo', name: 'scratch-repo', usedAt: 3 },
      ],
    });
    expect(res.pinned.map((x) => x.name)).toEqual(['MateOne']);
    expect(res.projects.map((x) => x.name)).toEqual(['Docs Hub']);
    expect(res.recent.map((x) => x.name)).toEqual(['scratch-repo']);
    expect(res.flat).toHaveLength(3);

    const filtered = buildGitProjectPickerSections({
      favorites: [{ path: '/work/mateone', name: 'mateone', pinnedAt: 1 }],
      projects: [mkProj('2', 'Docs Hub', '/work/docs-hub')],
      recents: [{ path: '/tmp/scratch-repo', name: 'scratch-repo', usedAt: 3 }],
      query: 'SCRATCH',
    });
    expect(filtered.flat.map((x) => x.name)).toEqual(['scratch-repo']);
  });
});

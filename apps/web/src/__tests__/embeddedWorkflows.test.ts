import { describe, expect, it } from 'vitest';
import appDetailSource from '../features/apps/AppDetailModal.tsx?raw';
import pluginDetailSource from '../features/marketplace/PluginDetailModal.tsx?raw';
import { DEFAULT_NAV_ORDER } from '../components/sidebarNavPrefs';
import { parseSectionFromPath } from '../lib/router';
import { BUILTIN_SLASH_COMMANDS } from '../features/workspace/composerPalette';
import {
  buildWorkflowHandoffPrompt,
  parseWorkflowSlashCommand,
  type WorkflowDef,
  type WorkflowRunRecord,
} from '../features/workflow/workflowApi';

describe('Embedded deterministic workflows (Apps, Plugins, Dev Chat)', () => {
  it('removes standalone workflows nav item and redirects /workflows to apps', () => {
    expect(DEFAULT_NAV_ORDER).not.toContain('workflows');
    expect(parseSectionFromPath('/workflows')).toBe('apps');
  });

  it('exposes /workflow slash command and parses /workflow & /wf queries', () => {
    const cmd = BUILTIN_SLASH_COMMANDS.find((c) => c.name === 'workflow');
    expect(cmd).toBeDefined();
    expect(cmd?.actionKind).toBe('action');

    expect(parseWorkflowSlashCommand('hello')).toBeNull();
    expect(parseWorkflowSlashCommand('/workflow')).toEqual({ query: '' });
    expect(parseWorkflowSlashCommand('/wf dev-git-preflight')).toEqual({
      query: 'dev-git-preflight',
    });
  });

  it('embeds workflow runner sections inside both AppDetailModal and PluginDetailModal', () => {
    expect(appDetailSource).toContain('EmbeddedWorkflowsSection');
    expect(pluginDetailSource).toContain('EmbeddedWorkflowsSection');
  });

  it('builds structured AI repair and handoff prompts from workflow runs', () => {
    const wf: WorkflowDef = {
      id: 'dev-git-preflight',
      name: 'Git Preflight',
      description: 'Check git status',
      source: 'builtin',
      appIds: ['full-stack-dev'],
      pluginIds: [],
      inputs: [],
      steps: [],
    };
    const failedRun: WorkflowRunRecord = {
      id: 'wfrun_1',
      workflowId: wf.id,
      workflowName: wf.name,
      workspaceRoot: '/repo',
      status: 'failed',
      dryRun: false,
      inputsMasked: {},
      variables: {},
      steps: [
        {
          stepId: 's1',
          stepName: 'Run tests',
          kind: 'shell',
          status: 'failed',
          durationMs: 240,
          output: 'AssertionError: expected 1 to be 2',
          error: 'Exit code 1',
        },
      ],
      nextStepIndex: 0,
      startedAt: 1000,
    };
    const repairPrompt = buildWorkflowHandoffPrompt(wf, failedRun, false);
    expect(repairPrompt).toContain('Git Preflight');
    expect(repairPrompt).toContain('Exit code 1');
    expect(repairPrompt).toContain('AssertionError');

    const handoffRun: WorkflowRunRecord = {
      ...failedRun,
      status: 'handoff',
      steps: [
        {
          stepId: 's2',
          stepName: 'Brief',
          kind: 'agentPrompt',
          status: 'handoff',
          durationMs: 1,
          handoffPrompt: 'Summarize these memory hits',
        },
      ],
    };
    expect(buildWorkflowHandoffPrompt(wf, handoffRun, true)).toBe('Summarize these memory hits');
  });
});

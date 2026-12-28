import { describe, expect, it } from 'vitest';
import { BUILTIN_SLASH_COMMANDS } from '../features/workspace/composerPalette';
import {
  isConversationalSetupPrompt,
  parseSetupIntent,
} from '../lib/setupConcierge';

describe('Inline /goal slash command and legacy team removal', () => {
  it('exposes /goal template command and removes /team command', () => {
    const goalCmd = BUILTIN_SLASH_COMMANDS.find((c) => c.name === 'goal');
    expect(goalCmd).toBeDefined();
    expect(goalCmd?.actionKind).toBe('template');
    expect(goalCmd?.template).toBe('/goal ');

    const teamCmd = BUILTIN_SLASH_COMMANDS.find((c) => c.name === 'team');
    expect(teamCmd).toBeUndefined();
  });

  it('detects bare /goal and /goal <desc> as conversational setup commands', () => {
    expect(isConversationalSetupPrompt('/goal')).toBe(true);
    expect(isConversationalSetupPrompt('/goal list')).toBe(true);
    expect(isConversationalSetupPrompt('/goal 达成 99.9% 可用性')).toBe(true);
  });

  it('routes bare /goal and /goal list to auto-executable goal_list', () => {
    const zhList = parseSetupIntent('/goal', 'all', undefined, 'zh-CN');
    expect(zhList.kind).toBe('goal_list');
    expect(zhList.autoExecutable).toBe(true);

    const enList = parseSetupIntent('/goal list', 'all', undefined, 'en');
    expect(enList.kind).toBe('goal_list');
    expect(enList.autoExecutable).toBe(true);

    const zhStatus = parseSetupIntent('/goal 查看', 'all', undefined, 'zh-CN');
    expect(zhStatus.kind).toBe('goal_list');
    expect(zhStatus.autoExecutable).toBe(true);
  });

  it('routes /goal <description> to editable goal_create confirmation card', () => {
    const plan = parseSetupIntent('/goal 每周优化一次构建速度', 'all', undefined, 'zh-CN');
    expect(plan.kind).toBe('goal_create');
    expect(plan.autoExecutable).toBeFalsy();
    expect(plan.fields.some((f) => f.key === 'title')).toBe(true);
  });
});

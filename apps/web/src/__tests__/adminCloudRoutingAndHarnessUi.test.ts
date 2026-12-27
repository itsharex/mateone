import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TOOL_POLICY,
  DEVICE_COMMAND_TYPES,
  formatPriceMultiplier,
  getCooldownRemainingSeconds,
  parseListInput,
} from '../features/admin/adminTypes';
import adminConsoleSource from '../features/admin/AdminConsoleView.tsx?raw';
import routingPanelsSource from '../features/admin/AdminCloudRoutingPanels.tsx?raw';
import harnessTabSource from '../features/admin/AdminHarnessTab.tsx?raw';
import enLocale from '../i18n/locales/en.json';
import zhLocale from '../i18n/locales/zh-CN.json';

function extractI18nKeys(source: string): string[] {
  const keys = new Set<string>();
  for (const m of source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) {
    const key = m[1];
    if (key.startsWith('admin.routing.') || key.startsWith('admin.harness.') || key === 'admin.tabHarness') {
      keys.add(key);
    }
  }
  return Array.from(keys).sort();
}

describe('admin cloud routing & harness capability UI', () => {
  it('parses comma/newline separated lists with trimming and deduplication', () => {
    expect(parseListInput(' claude-code, codex\nopencode, claude-code ,  ')).toEqual([
      'claude-code',
      'codex',
      'opencode',
    ]);
    expect(parseListInput('   ')).toEqual([]);
  });

  it('formats price multiplier bps and cooldown remaining seconds safely', () => {
    expect(formatPriceMultiplier(10_000)).toBe('1.00x');
    expect(formatPriceMultiplier(15_000)).toBe('1.50x');
    expect(formatPriceMultiplier(0)).toBe('0.00x');
    expect(formatPriceMultiplier(-100)).toBe('1.00x');

    const now = 1_700_000_000_000;
    expect(getCooldownRemainingSeconds(now + 12_200, now)).toBe(13);
    expect(getCooldownRemainingSeconds(now - 1000, now)).toBe(0);
    expect(getCooldownRemainingSeconds(0, now)).toBe(0);
  });

  it('exposes default tool policy and all control-to-edge device command types', () => {
    expect(DEFAULT_TOOL_POLICY.pathDenylist).toContain('.ssh');
    expect(DEFAULT_TOOL_POLICY.commandDenylist).toContain('rm -rf /');
    expect(DEVICE_COMMAND_TYPES).toEqual([
      'sync_bundle',
      'apply_tool_policy',
      'run_harness_probe',
      'install_skill',
      'stop_session',
      'revoke_credentials',
    ]);
  });

  it('wires AdminConsoleView, cloud routing panels, and harness tab to REST & SSE endpoints', () => {
    expect(adminConsoleSource).toContain("id: 'harness'");
    expect(adminConsoleSource).toContain("testId: 'admin-tab-harness'");
    expect(adminConsoleSource).toContain('<AdminCloudRoutingPanels');
    expect(adminConsoleSource).toContain('<AdminHarnessTab');
    expect(adminConsoleSource).toContain('enterprise.models.updated');

    expect(routingPanelsSource).toContain('/api/v1/billing/channels');
    expect(routingPanelsSource).toContain('/reset-health');
    expect(routingPanelsSource).toContain('/api/v1/billing/distribution-policies');
    expect(routingPanelsSource).toContain('enterprise.models.updated');

    expect(harnessTabSource).toContain('/api/v1/harness/bundles');
    expect(harnessTabSource).toContain('/api/v1/harness/fleet/compliance');
    expect(harnessTabSource).toContain('/api/v1/harness/devices/');
    expect(harnessTabSource).toContain('/commands');
    expect(harnessTabSource).toContain("'X-Tenant-Id'");
    expect(harnessTabSource).toContain('enterprise.harness.bundle.updated');
    expect(harnessTabSource).toContain('enterprise.device.sync.updated');
    expect(harnessTabSource).toContain('device.command.acked');
  });

  it('defines every referenced admin.routing.* and admin.harness.* i18n key in en and zh-CN', () => {
    const keys = new Set<string>([
      ...extractI18nKeys(adminConsoleSource),
      ...extractI18nKeys(routingPanelsSource),
      ...extractI18nKeys(harnessTabSource),
    ]);
    expect(keys.size).toBeGreaterThan(80);
    const enMap = enLocale as Record<string, string>;
    const zhMap = zhLocale as Record<string, string>;
    for (const key of keys) {
      expect(enMap[key], `Missing en key: ${key}`).toBeTruthy();
      expect(zhMap[key], `Missing zh-CN key: ${key}`).toBeTruthy();
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildAutomationApiUrl,
  isPermissionGranted,
} from '../features/settings/SettingsComputerUseSection';

describe('SettingsComputerUseSection helpers', () => {
  it('builds computer-use and android-use API URLs cleanly', () => {
    expect(buildAutomationApiUrl('/api/local/computer-use/status', 'http://127.0.0.1:8082/')).toBe(
      'http://127.0.0.1:8082/api/local/computer-use/status',
    );
    expect(buildAutomationApiUrl('api/local/android-use/status', 'http://127.0.0.1:9001')).toBe(
      'http://127.0.0.1:9001/api/local/android-use/status',
    );
  });

  it('detects granted permissions strictly', () => {
    expect(isPermissionGranted('granted')).toBe(true);
    expect(isPermissionGranted('missing')).toBe(false);
    expect(isPermissionGranted('unknown')).toBe(false);
    expect(isPermissionGranted(undefined)).toBe(false);
  });
});

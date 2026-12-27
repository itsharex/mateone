import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildWsUrl,
  computeReconnectDelayMs,
  detectBrowserFamily,
  isAllowedHttpUrl,
  isPageChanged,
  normalizeRuntimeUrl,
  redactSensitiveUrl,
  stripUrlHash,
} from '../lib/protocol.js';

const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('manifest.json is valid MV3 without debugger permission', () => {
  const raw = fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(raw);

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'MateOne Browser Bridge');
  assert.equal(manifest.background?.type, 'module');
  assert.equal(manifest.background?.service_worker, 'background.js');
  assert.ok(Array.isArray(manifest.permissions));
  assert.ok(!manifest.permissions.includes('debugger'), 'must not request chrome.debugger');
  assert.ok(manifest.permissions.includes('tabs'));
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(manifest.permissions.includes('alarms'));
  assert.deepEqual(manifest.host_permissions, ['http://*/*', 'https://*/*']);

  for (const size of ['16', '32', '48', '128']) {
    const iconPath = path.join(extRoot, manifest.icons[size]);
    assert.ok(fs.existsSync(iconPath), `missing icon: ${iconPath}`);
  }
});

test('isAllowedHttpUrl enforces http/https and rejects credentials or privileged schemes', () => {
  assert.equal(isAllowedHttpUrl('https://github.com/mateaix/mateone'), true);
  assert.equal(isAllowedHttpUrl('http://127.0.0.1:5173/'), true);

  for (const bad of [
    '',
    'chrome://extensions',
    'edge://settings',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,hi',
    'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html',
    'https://user:pass@example.com/',
  ]) {
    assert.equal(isAllowedHttpUrl(bad), false, `expected rejected: ${bad}`);
  }
});

test('normalizeRuntimeUrl restricts bridge to loopback hosts', () => {
  assert.equal(normalizeRuntimeUrl(''), 'http://127.0.0.1:8082');
  assert.equal(normalizeRuntimeUrl('http://localhost:8082/'), 'http://localhost:8082');
  assert.equal(normalizeRuntimeUrl('https://127.0.0.1:8443'), 'https://127.0.0.1:8443');
  assert.throws(() => normalizeRuntimeUrl('https://evil.example.com:8082'));
  assert.throws(() => normalizeRuntimeUrl('http://user:pw@127.0.0.1:8082'));
});

import {
  checkWaitCondition,
  collectDomSnapshot,
  ensurePageObserver,
  extractStructuredData,
  mountAutomationIndicator,
  performDomAction,
  uploadFilesToInput,
} from '../lib/dom_snapshot.js';
import {
  checkWaitCondition as obsCheckWaitCondition,
  ensurePageObserver as obsEnsurePageObserver,
  mountAutomationIndicator as obsMountAutomationIndicator,
  uploadFilesToInput as obsUploadFilesToInput,
} from '../lib/page_observer.js';
import { createJobExecutor } from '../lib/jobs.js';

test('dom_snapshot, page_observer, and jobs export all modular helpers cleanly', () => {
  for (const fn of [
    collectDomSnapshot,
    performDomAction,
    extractStructuredData,
    checkWaitCondition,
    uploadFilesToInput,
    ensurePageObserver,
    mountAutomationIndicator,
    obsCheckWaitCondition,
    obsUploadFilesToInput,
    obsEnsurePageObserver,
    obsMountAutomationIndicator,
    createJobExecutor,
  ]) {
    assert.equal(typeof fn, 'function');
  }
  assert.equal(checkWaitCondition, obsCheckWaitCondition);
  assert.equal(ensurePageObserver, obsEnsurePageObserver);
  assert.equal(mountAutomationIndicator, obsMountAutomationIndicator);
  assert.equal(uploadFilesToInput, obsUploadFilesToInput);
});

test('buildWsUrl omits query token, handles reconnect backoff, browser family, redaction, and stale-ref detection', () => {
  const wsUrl = buildWsUrl('http://127.0.0.1:8082');
  assert.equal(wsUrl, 'ws://127.0.0.1:8082/api/local/browser-ext/ws');
  assert.ok(!wsUrl.includes('token='));

  assert.equal(stripUrlHash('https://example.com/a?x=1#section'), 'https://example.com/a?x=1');
  const snap = { urlNoHash: 'https://example.com/a', snapshotId: 'snap-1' };
  assert.equal(isPageChanged(snap, 'https://example.com/a#hash2', 'snap-1'), false);
  assert.equal(isPageChanged(snap, 'https://example.com/b', 'snap-1'), true);
  assert.equal(isPageChanged(snap, 'https://example.com/a', 'snap-old'), true);

  assert.equal(computeReconnectDelayMs(0), 1000);
  assert.equal(computeReconnectDelayMs(1), 2000);
  assert.equal(computeReconnectDelayMs(2), 4000);
  assert.equal(computeReconnectDelayMs(3), 8000);
  assert.equal(computeReconnectDelayMs(10), 15000);

  assert.equal(detectBrowserFamily('Mozilla/5.0 Chrome/131.0 Edg/131.0'), 'edge');
  assert.equal(detectBrowserFamily('Mozilla/5.0 Chrome/131.0 Safari/537.36'), 'chrome');
  assert.equal(detectBrowserFamily('Mozilla/5.0 CustomBrowser/1.0'), 'chromium');

  assert.equal(
    redactSensitiveUrl('https://example.com/cb?token=secret123&tab=2#access_token=xyz'),
    'https://example.com/cb?token=[REDACTED]&tab=2#access_token=[REDACTED]',
  );
});

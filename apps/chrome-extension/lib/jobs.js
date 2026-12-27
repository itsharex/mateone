import {
  isAllowedHttpUrl,
  isPageChanged,
  normalizeRuntimeUrl,
  redactSensitiveUrl,
  stripUrlHash,
} from './protocol.js';
import {
  collectDomSnapshot,
  extractStructuredData,
  performDomAction,
} from './dom_snapshot.js';
import {
  checkWaitCondition,
  ensurePageObserver,
  mountAutomationIndicator,
  uploadFilesToInput,
} from './page_observer.js';

const INTERACT_ACTIONS = new Set([
  'act', 'click', 'clickCoords', 'drag', 'resize', 'type', 'press', 'select', 'hover', 'scroll', 'focus', 'close', 'upload', 'dialog', 'evaluate',
]);

export function createJobExecutor({
  state,
  agentTabIds,
  tabSnapshots,
  getAgentWindowId,
  setAgentWindowId,
  pushLiveState,
}) {
  async function resolveTargetTab(tabId, { requireOwned = false } = {}) {
    if (typeof tabId === 'number' && Number.isInteger(tabId)) {
      const tab = await chrome.tabs.get(tabId);
      if (requireOwned && !agentTabIds.has(tab.id)) {
        throw new Error('TAB_NOT_OWNED: Refusing to mutate a user tab directly. Call browser_open to open a dedicated MateOne tab.');
      }
      return tab;
    }
    const ownedIds = [...agentTabIds];
    for (let i = ownedIds.length - 1; i >= 0; i--) {
      try {
        return await chrome.tabs.get(ownedIds[i]);
      } catch {
        agentTabIds.delete(ownedIds[i]);
      }
    }
    if (requireOwned) {
      throw new Error('NO_AGENT_TAB: Call browser_open first to open a MateOne-managed tab.');
    }
    const active = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (active[0]) return active[0];
    const all = await chrome.tabs.query({});
    if (all[0]) return all[0];
    throw new Error('NO_TABS_AVAILABLE');
  }

  async function ensureAgentTab(url, background = true) {
    const existingWinId = getAgentWindowId();
    if (existingWinId !== null) {
      try {
        const win = await chrome.windows.get(existingWinId);
        if (win?.id) {
          const tab = await chrome.tabs.create({ windowId: win.id, url, active: !background });
          agentTabIds.add(tab.id);
          pushLiveState();
          return tab;
        }
      } catch {
        setAgentWindowId(null);
      }
    }
    const win = await chrome.windows.create({ url, focused: !background, type: 'normal' });
    setAgentWindowId(win.id ?? null);
    const tab = win.tabs?.[0];
    if (tab?.id) {
      agentTabIds.add(tab.id);
      pushLiveState();
    }
    return tab;
  }

  async function waitForTabComplete(tabId, timeoutMs = 15_000) {
    try {
      const current = await chrome.tabs.get(tabId);
      if (current.status === 'complete') return current;
    } catch {
      return null;
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve(val);
      };
      const timer = setTimeout(() => finish(null), timeoutMs);
      const onUpdated = (id, info, tab) => {
        if (id === tabId && info.status === 'complete') finish(tab);
      };
      chrome.tabs.onUpdated.addListener(onUpdated);
    });
  }

  async function installObserver(tabId) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: ensurePageObserver });
    } catch {
      // Ignore tabs where MAIN-world injection is unavailable
    }
    if (agentTabIds.has(tabId)) {
      try {
        await chrome.scripting.executeScript({ target: { tabId }, func: mountAutomationIndicator });
      } catch {
        // Ignore indicator failures on restricted pages
      }
    }
  }

  async function sendPageClip({ tab, op = 'send_to_chat', selection = '' }) {
    if (!state.paired || !state.sessionToken || !state.clientId) {
      throw new Error('Pair MateOne Browser Bridge before clipping pages.');
    }
    const url = String(tab?.url || '');
    if (!isAllowedHttpUrl(url)) {
      throw new Error('Only http:// and https:// pages can be clipped.');
    }
    let pageText = '';
    try {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => (document.body?.innerText || '').trim().slice(0, 20000),
      });
      pageText = String(res?.result || '');
    } catch {
      pageText = '';
    }
    const runtimeUrl = normalizeRuntimeUrl(state.runtimeUrl);
    const resp = await fetch(`${runtimeUrl}/api/local/browser-ext/clip`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-mateone-client-id': state.clientId,
        Authorization: `Bearer ${state.sessionToken}`,
      },
      body: JSON.stringify({
        op,
        url: redactSensitiveUrl(url),
        title: String(tab?.title || ''),
        selection: String(selection || '').slice(0, 16000),
        pageText,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      throw new Error(data.message || `Clip failed (${resp.status})`);
    }
    return data.clip;
  }

  async function runConditionWait(tabId, payload) {
    const timeoutMs = Math.min(Math.max(Number(payload.timeoutMs) || 15_000, 500), 30_000);
    const hasCondition = Boolean(
      payload.selector || payload.text || payload.textGone || payload.urlIncludes || payload.loadState,
    );
    if (!hasCondition) {
      const ms = Math.min(Math.max(Number(payload.timeMs ?? payload.waitMs) || 1000, 100), 30_000);
      await new Promise((r) => setTimeout(r, ms));
      return { ok: true, waitedMs: ms };
    }
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) return { ok: false, error: 'TAB_CLOSED', message: 'Tab closed while waiting.' };
      if (payload.urlIncludes && !String(tab.url || '').includes(String(payload.urlIncludes))) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      if (payload.loadState === 'complete' && tab.status !== 'complete') {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      if (payload.selector || payload.text || payload.textGone || payload.loadState === 'domcontentloaded') {
        const [res] = await chrome.scripting
          .executeScript({
            target: { tabId },
            func: checkWaitCondition,
            args: [{ selector: payload.selector, text: payload.text, textGone: payload.textGone, loadState: payload.loadState }],
          })
          .catch(() => [null]);
        if (!res?.result?.ready) {
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
      }
      return { ok: true, waitedMs: Date.now() - started, url: redactSensitiveUrl(tab.url || ''), title: tab.title || '' };
    }
    return { ok: false, error: 'WAIT_TIMEOUT', message: `Condition wait timed out after ${timeoutMs}ms.` };
  }

  async function executeJob(action, payload = {}) {
    if (state.paused && INTERACT_ACTIONS.has(action)) {
      return { ok: false, error: 'AGENT_PAUSED', message: 'Agent control is paused from the MateOne Browser Bridge popup.' };
    }
    try {
      if (action === 'tabs') {
        const tabs = await chrome.tabs.query({});
        return {
          ok: true,
          tabs: tabs.slice(0, 100).map((t) => {
            const owner = agentTabIds.has(t.id) ? 'mateone' : 'user';
            if (!isAllowedHttpUrl(t.url || '')) {
              return { id: t.id, windowId: t.windowId, active: Boolean(t.active), owner, redacted: true };
            }
            return {
              id: t.id,
              windowId: t.windowId,
              active: Boolean(t.active),
              title: (t.title || '').slice(0, 200),
              url: redactSensitiveUrl(t.url || ''),
              owner,
            };
          }),
        };
      }

      if (action === 'open') {
        const url = String(payload.url || '').trim();
        if (!isAllowedHttpUrl(url)) {
          return { ok: false, error: 'URL_NOT_ALLOWED', message: 'Only http:// and https:// URLs without credentials are allowed.' };
        }
        const tab = await ensureAgentTab(url, payload.background !== false);
        if (tab?.id) {
          await waitForTabComplete(tab.id, 12_000);
          await installObserver(tab.id);
        }
        const latest = tab?.id ? await chrome.tabs.get(tab.id).catch(() => tab) : tab;
        return { ok: true, tabId: latest?.id, windowId: latest?.windowId, url: redactSensitiveUrl(latest?.url || url), title: latest?.title || '', owner: 'mateone' };
      }

      if (action === 'navigate') {
        const url = String(payload.url || '').trim();
        if (!isAllowedHttpUrl(url)) {
          return { ok: false, error: 'URL_NOT_ALLOWED', message: 'Only http:// and https:// URLs without credentials are allowed.' };
        }
        const tab = await resolveTargetTab(payload.tabId, { requireOwned: true });
        tabSnapshots.delete(tab.id);
        await chrome.tabs.update(tab.id, { url });
        await waitForTabComplete(tab.id, 15_000);
        await installObserver(tab.id);
        const latest = await chrome.tabs.get(tab.id).catch(() => tab);
        return { ok: true, tabId: latest.id, url: redactSensitiveUrl(latest.url || url), title: latest.title || '' };
      }

      if (action === 'snapshot') {
        const tab = await resolveTargetTab(payload.tabId);
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: collectDomSnapshot,
          args: [{ maxChars: payload.maxChars, maxElements: payload.maxElements }],
        });
        const out = res?.result || { ok: false, error: 'EMPTY_SNAPSHOT' };
        if (out.ok) {
          const snapshotId = crypto.randomUUID();
          tabSnapshots.set(tab.id, { urlNoHash: stripUrlHash(out.url || tab.url || ''), snapshotId, capturedAt: Date.now() });
          return { ...out, tabId: tab.id, snapshotId };
        }
        return out;
      }

      if (action === 'extract') {
        const tab = await resolveTargetTab(payload.tabId);
        const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractStructuredData, args: [payload] });
        return res?.result || { ok: false, error: 'EMPTY_EXTRACT' };
      }

      if (action === 'screenshot') {
        const tab = await resolveTargetTab(payload.tabId);
        const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
        return { ok: true, tabId: tab.id, url: redactSensitiveUrl(tab.url || ''), title: tab.title || '', mimeType: 'image/png', dataUrl };
      }

      if (action === 'focus') {
        const tab = await resolveTargetTab(payload.tabId);
        await chrome.windows.update(tab.windowId, { focused: true });
        await chrome.tabs.update(tab.id, { active: true });
        return { ok: true, tabId: tab.id };
      }

      if (action === 'close') {
        const tab = await resolveTargetTab(payload.tabId, { requireOwned: true });
        await chrome.tabs.remove(tab.id);
        agentTabIds.delete(tab.id);
        tabSnapshots.delete(tab.id);
        pushLiveState();
        return { ok: true, closedTabId: tab.id };
      }

      if (action === 'wait') {
        const tab = await resolveTargetTab(payload.tabId);
        return await runConditionWait(tab.id, payload);
      }

      if (action === 'console') {
        const tab = await resolveTargetTab(payload.tabId);
        await installObserver(tab.id);
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          func: (opts) => {
            const store = window.__mateoneObsV1;
            if (!store) return { ok: true, messages: [] };
            let list = [...store.console];
            if (opts.level) list = list.filter((m) => m.level === opts.level);
            if (opts.clear) store.console.length = 0;
            return { ok: true, messages: list.slice(-200), url: location.href, title: document.title };
          },
          args: [{ level: payload.level, clear: Boolean(payload.clear) }],
        });
        return res?.result || { ok: true, messages: [] };
      }

      if (action === 'requests') {
        const tab = await resolveTargetTab(payload.tabId);
        await installObserver(tab.id);
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          func: (opts) => {
            const store = window.__mateoneObsV1;
            if (!store) return { ok: true, requests: [] };
            let list = [...store.requests];
            if (opts.filter) {
              const needle = String(opts.filter).toLowerCase();
              list = list.filter((r) => String(r.url || '').toLowerCase().includes(needle));
            }
            if (opts.clear) store.requests.length = 0;
            return { ok: true, requests: list.slice(-200), url: location.href, title: document.title };
          },
          args: [{ filter: payload.filter, clear: Boolean(payload.clear) }],
        });
        return res?.result || { ok: true, requests: [] };
      }

      if (action === 'dialog') {
        const tab = await resolveTargetTab(payload.tabId, { requireOwned: true });
        await installObserver(tab.id);
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          func: (opts) => {
            const store = window.__mateoneObsV1;
            if (!store) return { ok: false, error: 'OBSERVER_MISSING' };
            if (typeof opts.accept === 'boolean' || typeof opts.promptText === 'string' || typeof opts.armed === 'boolean') {
              store.dialogPolicy = {
                armed: typeof opts.armed === 'boolean' ? opts.armed : true,
                accept: typeof opts.accept === 'boolean' ? opts.accept : true,
                promptText: typeof opts.promptText === 'string' ? opts.promptText : '',
              };
            }
            const dialogs = [...store.dialogs];
            if (opts.clear) store.dialogs.length = 0;
            return { ok: true, armed: store.dialogPolicy.armed, dialogs, url: location.href, title: document.title };
          },
          args: [payload],
        });
        return res?.result || { ok: false, error: 'DIALOG_FAILED' };
      }

      if (action === 'upload') {
        const tab = await resolveTargetTab(payload.tabId, { requireOwned: true });
        const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: uploadFilesToInput, args: [payload] });
        return res?.result || { ok: false, error: 'UPLOAD_FAILED' };
      }

      if (action === 'resize') {
        const tab = await resolveTargetTab(payload.tabId, { requireOwned: true });
        const width = Math.min(Math.max(Math.round(Number(payload.width) || 1280), 320), 3840);
        const height = Math.min(Math.max(Math.round(Number(payload.height) || 800), 240), 2160);
        await chrome.windows.update(tab.windowId, { width, height });
        return { ok: true, width, height, windowId: tab.windowId };
      }

      if (action === 'evaluate') {
        const tab = await resolveTargetTab(payload.tabId);
        const script = String(payload.script || '').trim();
        if (!script) return { ok: false, error: 'INVALID_SCRIPT', message: 'script is required' };
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          func: (source) => {
            try {
              // eslint-disable-next-line no-new-func
              const fn = new Function(`return (${source})`);
              const out = fn();
              const resolved = typeof out === 'function' ? out() : out;
              return { ok: true, value: resolved === undefined ? null : resolved };
            } catch (err) {
              return { ok: false, error: 'EVAL_ERROR', message: String(err?.message || err) };
            }
          },
          args: [script],
        });
        return res?.result || { ok: false, error: 'EMPTY_EVAL' };
      }

      if (
        action === 'act' ||
        ['click', 'clickCoords', 'drag', 'type', 'press', 'select', 'hover', 'scroll'].includes(action)
      ) {
        const kind = action === 'act' ? String(payload.kind || 'click') : action;
        if (kind === 'wait') return await runConditionWait((await resolveTargetTab(payload.tabId)).id, payload);
        if (kind === 'resize') {
          const tab = await resolveTargetTab(payload.tabId, { requireOwned: true });
          const width = Math.min(Math.max(Math.round(Number(payload.width) || 1280), 320), 3840);
          const height = Math.min(Math.max(Math.round(Number(payload.height) || 800), 240), 2160);
          await chrome.windows.update(tab.windowId, { width, height });
          return { ok: true, kind, width, height, windowId: tab.windowId };
        }
        if (kind === 'focus') {
          const tab = await resolveTargetTab(payload.tabId);
          await chrome.windows.update(tab.windowId, { focused: true });
          await chrome.tabs.update(tab.id, { active: true });
          return { ok: true, kind, tabId: tab.id };
        }
        if (kind === 'close') {
          const tab = await resolveTargetTab(payload.tabId, { requireOwned: true });
          await chrome.tabs.remove(tab.id);
          agentTabIds.delete(tab.id);
          pushLiveState();
          return { ok: true, kind, closedTabId: tab.id };
        }
        const tab = await resolveTargetTab(payload.tabId, { requireOwned: true });
        if (payload.ref && ['click', 'clickCoords', 'type', 'press', 'select', 'hover'].includes(kind)) {
          const snap = tabSnapshots.get(tab.id);
          if (isPageChanged(snap, tab.url || '', payload.snapshotId)) {
            return { ok: false, error: 'PAGE_CHANGED', message: 'Tab navigated since last snapshot. Capture a fresh browser_snapshot before reusing refs.' };
          }
        }
        const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: performDomAction, args: [{ ...payload, kind }] });
        return res?.result || { ok: false, error: 'ACTION_FAILED' };
      }

      return { ok: false, error: 'UNSUPPORTED_ACTION', message: `Unsupported action: ${action}` };
    } catch (err) {
      return { ok: false, error: 'EXECUTION_ERROR', message: String(err?.message || err) };
    }
  }

  return { executeJob, sendPageClip };
}

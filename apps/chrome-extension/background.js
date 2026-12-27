import {
  buildWsUrl,
  computeReconnectDelayMs,
  detectBrowserFamily,
  isAllowedHttpUrl,
  isPageChanged,
  normalizeRuntimeUrl,
  redactSensitiveUrl,
  stripUrlHash,
} from './lib/protocol.js';
import {
  checkWaitCondition,
  collectDomSnapshot,
  ensurePageObserver,
  extractStructuredData,
  mountAutomationIndicator,
  performDomAction,
  uploadFilesToInput,
} from './lib/dom_snapshot.js';

const STORAGE_KEY = 'mateone.browserBridge.v1';
const KEEPALIVE_ALARM = 'mateone-keepalive';
const PING_INTERVAL_MS = 20_000;
const DEFAULT_RUNTIME_URL = 'http://127.0.0.1:8082';

const bootId = crypto.randomUUID();
const agentTabIds = new Set();
const tabSnapshots = new Map();
let agentWindowId = null;

let state = {
  clientId: null,
  runtimeUrl: DEFAULT_RUNTIME_URL,
  sessionToken: null,
  profileLabel: '',
  paused: false,
  paired: false,
  connected: false,
  lastError: null,
  lastConnectedAt: null,
};

let ws = null;
let reconnectTimer = null;
let pingTimer = null;
let reconnectAttempt = 0;

async function loadState() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const saved = stored?.[STORAGE_KEY] || {};
  let clientId = saved.clientId;
  if (!clientId) {
    clientId = crypto.randomUUID();
    await chrome.storage.local.set({
      [STORAGE_KEY]: { ...saved, clientId },
    });
  }
  state = {
    ...state,
    clientId,
    runtimeUrl: saved.runtimeUrl || DEFAULT_RUNTIME_URL,
    sessionToken: saved.sessionToken || null,
    profileLabel: saved.profileLabel || '',
    paused: Boolean(saved.paused),
    paired: Boolean(saved.sessionToken),
  };
}

async function saveState() {
  await chrome.storage.local.set({
    [STORAGE_KEY]: {
      clientId: state.clientId,
      runtimeUrl: state.runtimeUrl,
      sessionToken: state.sessionToken,
      profileLabel: state.profileLabel,
      paused: state.paused,
    },
  });
}

function getExtensionVersion() {
  return chrome.runtime.getManifest?.()?.version || '0.3.1';
}

function updateBadge() {
  if (state.paused && state.paired) {
    chrome.action.setBadgeText({ text: 'II' });
    chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
  } else if (state.connected) {
    chrome.action.setBadgeText({ text: 'ON' });
    chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
  } else if (state.paired) {
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}

function sendWsJson(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(obj));
    } catch {
      // Ignore closed socket errors
    }
  }
}

function pushLiveState() {
  sendWsJson({
    type: 'state',
    paused: state.paused,
    agentTabCount: agentTabIds.size,
  });
}

function clearTimers() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect() {
  if (!state.paired || !state.sessionToken) return;
  if (reconnectTimer) return;
  const delay = computeReconnectDelayMs(reconnectAttempt++);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWs();
  }, delay);
}

function disconnectWs() {
  clearTimers();
  if (ws) {
    const old = ws;
    ws = null;
    try {
      old.onopen = null;
      old.onmessage = null;
      old.onclose = null;
      old.onerror = null;
      old.close();
    } catch {
      // Ignore close error
    }
  }
  state.connected = false;
  updateBadge();
}

function connectWs() {
  if (!state.paired || !state.sessionToken || !state.clientId) {
    updateBadge();
    return;
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  clearTimers();

  let url;
  try {
    url = buildWsUrl(state.runtimeUrl);
  } catch (err) {
    state.lastError = err.message;
    state.connected = false;
    updateBadge();
    return;
  }

  let socket;
  try {
    socket = new WebSocket(url);
  } catch (err) {
    state.lastError = err.message;
    state.connected = false;
    updateBadge();
    scheduleReconnect();
    return;
  }
  ws = socket;

  socket.onopen = () => {
    if (ws !== socket) return;
    // First-frame authentication: sessionToken is never passed in URL query strings.
    sendWsJson({
      type: 'auth',
      clientId: state.clientId,
      token: state.sessionToken,
      bootId,
      version: getExtensionVersion(),
      browser: detectBrowserFamily(navigator.userAgent),
      profileLabel: state.profileLabel || undefined,
      paused: state.paused,
      agentTabCount: agentTabIds.size,
    });
  };

  socket.onmessage = async (event) => {
    if (ws !== socket) return;
    let msg;
    try {
      msg = JSON.parse(String(event.data || '{}'));
    } catch {
      return;
    }
    if (msg.type === 'auth_ok') {
      reconnectAttempt = 0;
      state.connected = true;
      state.lastError = null;
      state.lastConnectedAt = Date.now();
      updateBadge();
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        sendWsJson({
          type: 'ping',
          paused: state.paused,
          agentTabCount: agentTabIds.size,
        });
      }, PING_INTERVAL_MS);
      return;
    }
    if (msg.type === 'auth_error') {
      state.connected = false;
      state.lastError = msg.message || msg.error || 'Authentication rejected by MateOne runtime';
      updateBadge();
      try {
        socket.close();
      } catch {
        // Ignore close error
      }
      return;
    }
    if (msg.type === 'job' && msg.id) {
      const result = await executeJob(msg.action, msg.payload || {});
      sendWsJson({
        type: 'job_result',
        id: msg.id,
        result,
      });
    }
  };

  socket.onerror = () => {
    if (ws !== socket) return;
    state.lastError = 'Connection error to MateOne runtime';
  };

  socket.onclose = (event) => {
    if (ws !== socket) return;
    ws = null;
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    state.connected = false;
    if (event.code === 4401 || event.code === 1008) {
      state.lastError = 'Pairing revoked or expired';
    }
    updateBadge();
    scheduleReconnect();
  };
}

async function resolveTargetTab(tabId, { requireOwned = false } = {}) {
  if (typeof tabId === 'number' && Number.isInteger(tabId)) {
    const tab = await chrome.tabs.get(tabId);
    if (requireOwned && !agentTabIds.has(tab.id)) {
      throw new Error('TAB_NOT_OWNED: Refusing to mutate a user tab directly. Call browser_open to open a dedicated MateOne tab.');
    }
    return tab;
  }
  // Prefer the last MateOne-owned tab if present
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
  if (agentWindowId !== null) {
    try {
      const win = await chrome.windows.get(agentWindowId);
      if (win?.id) {
        const tab = await chrome.tabs.create({
          windowId: win.id,
          url,
          active: !background,
        });
        agentTabIds.add(tab.id);
        pushLiveState();
        return tab;
      }
    } catch {
      agentWindowId = null;
    }
  }
  const win = await chrome.windows.create({
    url,
    focused: !background,
    type: 'normal',
  });
  agentWindowId = win.id ?? null;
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
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: ensurePageObserver,
    });
  } catch {
    // Ignore tabs where MAIN-world injection is unavailable
  }
  if (agentTabIds.has(tabId)) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: mountAutomationIndicator,
      });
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

function registerContextMenus() {
  if (!chrome.contextMenus?.create) return;
  const isZh = (chrome.i18n?.getUILanguage?.() || navigator.language || '').toLowerCase().startsWith('zh');
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'mateone-summarize-page',
      title: isZh ? '用 MateOne 总结此页面' : 'Summarize page with MateOne',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: 'mateone-send-selection',
      title: isZh ? '发送选中文本到 MateOne' : 'Send selection to MateOne',
      contexts: ['selection'],
    });
  });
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
          args: [
            {
              selector: payload.selector,
              text: payload.text,
              textGone: payload.textGone,
              loadState: payload.loadState,
            },
          ],
        })
        .catch(() => [null]);
      if (!res?.result?.ready) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
    }
    return {
      ok: true,
      waitedMs: Date.now() - started,
      url: redactSensitiveUrl(tab.url || ''),
      title: tab.title || '',
    };
  }
  return {
    ok: false,
    error: 'WAIT_TIMEOUT',
    message: `Condition wait timed out after ${timeoutMs}ms.`,
  };
}

async function executeJob(action, payload) {
  const interactActions = new Set([
    'act', 'click', 'clickCoords', 'drag', 'resize', 'type', 'press', 'select', 'hover', 'scroll', 'focus', 'close', 'upload', 'dialog', 'evaluate',
  ]);
  if (state.paused && interactActions.has(action)) {
    return {
      ok: false,
      error: 'AGENT_PAUSED',
      message: 'Agent control is paused from the MateOne Browser Bridge popup.',
    };
  }

  try {
    if (action === 'tabs') {
      const tabs = await chrome.tabs.query({});
      return {
        ok: true,
        tabs: tabs.slice(0, 100).map((t) => {
          const owner = agentTabIds.has(t.id) ? 'mateone' : 'user';
          if (!isAllowedHttpUrl(t.url || '')) {
            return {
              id: t.id,
              windowId: t.windowId,
              active: Boolean(t.active),
              owner,
              redacted: true,
            };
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
      return {
        ok: true,
        tabId: latest?.id,
        windowId: latest?.windowId,
        url: redactSensitiveUrl(latest?.url || url),
        title: latest?.title || '',
        owner: 'mateone',
      };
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
      return {
        ok: true,
        tabId: latest.id,
        url: redactSensitiveUrl(latest.url || url),
        title: latest.title || '',
      };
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
        tabSnapshots.set(tab.id, {
          urlNoHash: stripUrlHash(out.url || tab.url || ''),
          snapshotId,
          capturedAt: Date.now(),
        });
        return { ...out, tabId: tab.id, snapshotId };
      }
      return out;
    }

    if (action === 'extract') {
      const tab = await resolveTargetTab(payload.tabId);
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: extractStructuredData,
        args: [payload],
      });
      return res?.result || { ok: false, error: 'EMPTY_EXTRACT' };
    }

    if (action === 'screenshot') {
      const tab = await resolveTargetTab(payload.tabId);
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      return {
        ok: true,
        tabId: tab.id,
        url: redactSensitiveUrl(tab.url || ''),
        title: tab.title || '',
        mimeType: 'image/png',
        dataUrl,
      };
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
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: uploadFilesToInput,
        args: [payload],
      });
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
      if (!script) {
        return { ok: false, error: 'INVALID_SCRIPT', message: 'script is required' };
      }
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
      if (kind === 'wait') {
        const tab = await resolveTargetTab(payload.tabId);
        return await runConditionWait(tab.id, payload);
      }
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
          return {
            ok: false,
            error: 'PAGE_CHANGED',
            message: 'Tab navigated since last snapshot. Capture a fresh browser_snapshot before reusing refs.',
          };
        }
      }
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: performDomAction,
        args: [{ ...payload, kind }],
      });
      return res?.result || { ok: false, error: 'ACTION_FAILED' };
    }

    return { ok: false, error: 'UNSUPPORTED_ACTION', message: `Unsupported action: ${action}` };
  } catch (err) {
    return {
      ok: false,
      error: 'EXECUTION_ERROR',
      message: String(err?.message || err),
    };
  }
}

async function pairWithRuntime(runtimeUrlInput, codeInput, profileLabelInput) {
  const runtimeUrl = normalizeRuntimeUrl(runtimeUrlInput);
  const code = String(codeInput || '').trim();
  if (!/^\d{6}$/.test(code)) {
    throw new Error('Please enter the 6-digit pairing code shown in MateOne Settings.');
  }
  const resp = await fetch(`${runtimeUrl}/api/local/browser-ext/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code,
      extensionId: chrome.runtime.id,
      browser: detectBrowserFamily(navigator.userAgent),
      version: getExtensionVersion(),
      profileLabel: profileLabelInput ? String(profileLabelInput).trim() : undefined,
      clientId: state.clientId,
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.message || `Pairing failed (${resp.status})`);
  }
  state.runtimeUrl = runtimeUrl;
  state.clientId = data.clientId;
  state.sessionToken = data.sessionToken;
  state.profileLabel = data.profileLabel || '';
  state.paired = true;
  state.lastError = null;
  await saveState();
  disconnectWs();
  connectWs();
  return getPublicState();
}

async function unpair() {
  disconnectWs();
  state.sessionToken = null;
  state.profileLabel = '';
  state.paired = false;
  state.lastError = null;
  await saveState();
  updateBadge();
  return getPublicState();
}

function getPublicState() {
  return {
    clientId: state.clientId,
    runtimeUrl: state.runtimeUrl,
    profileLabel: state.profileLabel,
    paused: state.paused,
    paired: state.paired,
    connected: state.connected,
    agentTabCount: agentTabIds.size,
    version: getExtensionVersion(),
    browser: detectBrowserFamily(navigator.userAgent),
    lastError: state.lastError,
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      await initPromise;
      switch (message?.type) {
        case 'getState':
          sendResponse({ ok: true, state: getPublicState() });
          break;
        case 'pair':
          sendResponse({
            ok: true,
            state: await pairWithRuntime(message.runtimeUrl, message.code, message.profileLabel),
          });
          break;
        case 'unpair':
          sendResponse({ ok: true, state: await unpair() });
          break;
        case 'togglePause':
          state.paused = typeof message.paused === 'boolean' ? message.paused : !state.paused;
          await saveState();
          updateBadge();
          pushLiveState();
          sendResponse({ ok: true, state: getPublicState() });
          break;
        case 'reconnect':
          disconnectWs();
          connectWs();
          sendResponse({ ok: true, state: getPublicState() });
          break;
        case 'clipActiveTab': {
          const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          if (!activeTab) {
            sendResponse({ ok: false, error: 'NO_ACTIVE_TAB' });
            break;
          }
          const clip = await sendPageClip({
            tab: activeTab,
            op: message.op || 'summarize',
            selection: '',
          });
          sendResponse({ ok: true, clip });
          break;
        }
        default:
          sendResponse({ ok: false, error: 'UNKNOWN_MESSAGE' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: String(err?.message || err) });
    }
  })();
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabSnapshots.delete(tabId);
  if (agentTabIds.delete(tabId)) {
    pushLiveState();
  }
});

chrome.windows.onRemoved.addListener((winId) => {
  if (winId === agentWindowId) {
    agentWindowId = null;
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== KEEPALIVE_ALARM) return;
  await initPromise;
  if (state.paired && !state.connected) {
    connectWs();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
  registerContextMenus();
});

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    await initPromise;
    if (!tab?.id) return;
    try {
      const op = info.menuItemId === 'mateone-send-selection' ? 'send_to_chat' : 'summarize';
      await sendPageClip({ tab, op, selection: info.selectionText || '' });
    } catch (err) {
      state.lastError = String(err?.message || err);
      updateBadge();
    }
  });
}

const initPromise = loadState().then(() => {
  chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
  registerContextMenus();
  updateBadge();
  if (state.paired) {
    connectWs();
  }
});

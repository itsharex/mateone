import {
  buildWsUrl,
  computeReconnectDelayMs,
  detectBrowserFamily,
  normalizeRuntimeUrl,
} from './lib/protocol.js';
import { createJobExecutor } from './lib/jobs.js';

const STORAGE_KEY = 'mateone.browserBridge.v1';
const KEEPALIVE_ALARM = 'mateone-keepalive';
const PING_INTERVAL_MS = 20_000;
const DEFAULT_RUNTIME_URL = 'http://127.0.0.1:8082';

const bootId = crypto.randomUUID();
const agentTabIds = new Set();
const tabSnapshots = new Map();
let agentWindowId = null;

const state = {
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
  sendWsJson({ type: 'state', paused: state.paused, agentTabCount: agentTabIds.size });
}

const { executeJob, sendPageClip } = createJobExecutor({
  state,
  agentTabIds,
  tabSnapshots,
  getAgentWindowId: () => agentWindowId,
  setAgentWindowId: (id) => {
    agentWindowId = id;
  },
  pushLiveState,
});

async function loadState() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const saved = stored?.[STORAGE_KEY] || {};
  let clientId = saved.clientId;
  if (!clientId) {
    clientId = crypto.randomUUID();
    await chrome.storage.local.set({ [STORAGE_KEY]: { ...saved, clientId } });
  }
  Object.assign(state, {
    clientId,
    runtimeUrl: saved.runtimeUrl || DEFAULT_RUNTIME_URL,
    sessionToken: saved.sessionToken || null,
    profileLabel: saved.profileLabel || '',
    paused: Boolean(saved.paused),
    paired: Boolean(saved.sessionToken),
  });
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
  if (!state.paired || !state.sessionToken || reconnectTimer) return;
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
        sendWsJson({ type: 'ping', paused: state.paused, agentTabCount: agentTabIds.size });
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
      sendWsJson({ type: 'job_result', id: msg.id, result });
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
  Object.assign(state, {
    runtimeUrl,
    clientId: data.clientId,
    sessionToken: data.sessionToken,
    profileLabel: data.profileLabel || '',
    paired: true,
    lastError: null,
  });
  await saveState();
  disconnectWs();
  connectWs();
  return getPublicState();
}

async function unpair() {
  disconnectWs();
  Object.assign(state, { sessionToken: null, profileLabel: '', paired: false, lastError: null });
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
          const clip = await sendPageClip({ tab: activeTab, op: message.op || 'summarize', selection: '' });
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
  if (agentTabIds.delete(tabId)) pushLiveState();
});

chrome.windows.onRemoved.addListener((winId) => {
  if (winId === agentWindowId) agentWindowId = null;
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== KEEPALIVE_ALARM) return;
  await initPromise;
  if (state.paired && !state.connected) connectWs();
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
  if (state.paired) connectWs();
});

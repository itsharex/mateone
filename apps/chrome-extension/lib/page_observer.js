/**
 * Self-contained page observer, wait-condition checker, file upload injector,
 * and closed Shadow DOM automation indicator helpers.
 * Serialized via chrome.scripting.executeScript — must have zero external closure deps.
 */

export function checkWaitCondition(spec = {}) {
  const findInShadow = (root, selector) => {
    try {
      const hit = root.querySelector(selector);
      if (hit) return hit;
    } catch {
      return null;
    }
    const all = root.querySelectorAll('*');
    for (const el of all) {
      if (el.shadowRoot) {
        const hit = findInShadow(el.shadowRoot, selector);
        if (hit) return hit;
      }
    }
    return null;
  };
  if (spec.selector && !findInShadow(document, spec.selector)) return { ready: false };
  const bodyText = document.body?.innerText || '';
  if (spec.text && !bodyText.includes(String(spec.text))) return { ready: false };
  if (spec.textGone && bodyText.includes(String(spec.textGone))) return { ready: false };
  if (spec.loadState === 'domcontentloaded' && document.readyState === 'loading') return { ready: false };
  if (spec.loadState === 'complete' && document.readyState !== 'complete') return { ready: false };
  return { ready: true, url: location.href, title: document.title };
}

export function uploadFilesToInput(spec = {}) {
  const files = Array.isArray(spec.files) ? spec.files : [];
  if (!files.length) {
    return { ok: false, error: 'NO_FILES', message: 'No files provided for upload.' };
  }
  const input = spec.ref
    ? document.querySelector(`[data-mateone-ref="${CSS.escape(spec.ref)}"]`)
    : spec.selector
      ? document.querySelector(spec.selector)
      : document.querySelector('input[type="file"]');
  if (!input || (input.tagName || '').toLowerCase() !== 'input' || input.type !== 'file') {
    return { ok: false, error: 'FILE_INPUT_NOT_FOUND', message: 'Target <input type="file"> not found.' };
  }
  const dt = new DataTransfer();
  const names = [];
  for (const f of files) {
    const binStr = atob(String(f.data || ''));
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
    const file = new File([bytes], String(f.name || 'upload.bin'), {
      type: String(f.mimeType || 'application/octet-stream'),
    });
    dt.items.add(file);
    names.push(file.name);
  }
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, files: names, count: names.length, url: location.href, title: document.title };
}

export function ensurePageObserver() {
  const CAP = 200;
  const DIALOG_CAP = 50;
  if (window.__mateoneObsV1) {
    return { ok: true, alreadyInstalled: true };
  }
  const store = {
    console: [],
    requests: [],
    dialogs: [],
    dialogPolicy: { armed: false, accept: true, promptText: '' },
  };
  const pushCap = (arr, item, max) => {
    arr.push(item);
    if (arr.length > max) arr.splice(0, arr.length - max);
  };
  for (const level of ['log', 'info', 'warn', 'error']) {
    const orig = console[level];
    if (typeof orig !== 'function') continue;
    console[level] = function (...args) {
      try {
        const text = args
          .map((a) => {
            if (typeof a === 'string') return a;
            try {
              return JSON.stringify(a);
            } catch {
              return String(a);
            }
          })
          .join(' ')
          .slice(0, 1000);
        pushCap(store.console, { level, text, ts: Date.now() }, CAP);
      } catch {
        // Ignore observer errors
      }
      return orig.apply(this, args);
    };
  }
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = async function (input, init) {
      const started = Date.now();
      const url = typeof input === 'string' ? input : input?.url || '';
      const method = (init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase();
      try {
        const resp = await origFetch.apply(this, arguments);
        let preview = '';
        try {
          const clone = resp.clone();
          const ct = clone.headers?.get?.('content-type') || '';
          if (ct.includes('json') || ct.includes('text')) {
            preview = (await clone.text()).slice(0, 2048);
          }
        } catch {
          // Ignore body read failures
        }
        pushCap(
          store.requests,
          { kind: 'fetch', method, url, status: resp.status, ok: resp.ok, durationMs: Date.now() - started, ts: started, preview: preview || undefined },
          CAP,
        );
        return resp;
      } catch (err) {
        pushCap(
          store.requests,
          { kind: 'fetch', method, url, status: 0, ok: false, durationMs: Date.now() - started, ts: started, error: String(err?.message || err).slice(0, 300) },
          CAP,
        );
        throw err;
      }
    };
  }
  if (typeof window.XMLHttpRequest === 'function') {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) {
      this.__moMethod = String(method || 'GET').toUpperCase();
      this.__moUrl = String(url || '');
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      const started = Date.now();
      this.addEventListener('loadend', () => {
        try {
          pushCap(
            store.requests,
            {
              kind: 'xhr',
              method: this.__moMethod || 'GET',
              url: this.__moUrl || '',
              status: this.status || 0,
              ok: this.status >= 200 && this.status < 400,
              durationMs: Date.now() - started,
              ts: started,
            },
            CAP,
          );
        } catch {
          // Ignore XHR observer errors
        }
      });
      return origSend.apply(this, arguments);
    };
  }
  const origAlert = window.alert?.bind(window);
  const origConfirm = window.confirm?.bind(window);
  const origPrompt = window.prompt?.bind(window);
  if (origAlert) {
    window.alert = (msg) => {
      if (!store.dialogPolicy.armed) return origAlert(msg);
      pushCap(store.dialogs, { type: 'alert', message: String(msg ?? '').slice(0, 500), handled: 'accepted', ts: Date.now() }, DIALOG_CAP);
    };
  }
  if (origConfirm) {
    window.confirm = (msg) => {
      if (!store.dialogPolicy.armed) return origConfirm(msg);
      const accept = Boolean(store.dialogPolicy.accept);
      pushCap(store.dialogs, { type: 'confirm', message: String(msg ?? '').slice(0, 500), handled: accept ? 'accepted' : 'dismissed', ts: Date.now() }, DIALOG_CAP);
      return accept;
    };
  }
  if (origPrompt) {
    window.prompt = (msg, defVal) => {
      if (!store.dialogPolicy.armed) return origPrompt(msg, defVal);
      const accept = Boolean(store.dialogPolicy.accept);
      const val = accept ? String(store.dialogPolicy.promptText ?? defVal ?? '') : null;
      pushCap(store.dialogs, { type: 'prompt', message: String(msg ?? '').slice(0, 500), handled: accept ? 'accepted' : 'dismissed', ts: Date.now() }, DIALOG_CAP);
      return val;
    };
  }
  window.__mateoneObsV1 = store;
  return { ok: true, alreadyInstalled: false };
}

export function mountAutomationIndicator() {
  const HOST_ID = 'mateone-automation-pill-host';
  if (document.getElementById(HOST_ID)) return { ok: true, mounted: true };
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;pointer-events:auto;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const isZh = (navigator.language || '').toLowerCase().startsWith('zh');
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.textContent = isZh ? '● MateOne 自动化运行中（点击隐藏）' : '● MateOne automation active (click to hide)';
  pill.style.cssText = [
    'all:initial',
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif',
    'font-size:11px',
    'font-weight:600',
    'color:#ecfdf5',
    'background:rgba(15,23,42,0.88)',
    'border:1px solid rgba(16,185,129,0.55)',
    'border-radius:999px',
    'padding:5px 10px',
    'cursor:pointer',
    'box-shadow:0 4px 14px rgba(0,0,0,0.22)',
  ].join(';');
  pill.addEventListener('click', () => host.remove());
  shadow.appendChild(pill);
  (document.documentElement || document.body)?.appendChild(host);
  return { ok: true, mounted: true };
}

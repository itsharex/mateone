/**
 * Self-contained DOM snapshot, action, and structured extraction helpers.
 * These functions are serialized by chrome.scripting.executeScript into the target tab,
 * so they must not depend on module-scope closures or external imports.
 */

export function collectDomSnapshot(options = {}) {
  const maxChars = Math.min(Math.max(Number(options.maxChars) || 12000, 500), 30000);
  const maxElements = Math.min(Math.max(Number(options.maxElements) || 120, 10), 200);
  const interactiveSelector = [
    'a[href]',
    'button',
    'input',
    'select',
    'textarea',
    '[role="button"]',
    '[role="link"]',
    '[role="textbox"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="menuitem"]',
    '[role="tab"]',
    '[contenteditable="true"]',
  ].join(',');

  const elements = [];
  const seen = new Set();
  let refCounter = 1;

  const isVisible = (el) => {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const labelFor = (el) => {
    const aria = el.getAttribute?.('aria-label')?.trim();
    if (aria) return aria.slice(0, 140);
    const title = el.getAttribute?.('title')?.trim();
    if (title) return title.slice(0, 140);
    const placeholder = el.getAttribute?.('placeholder')?.trim();
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text) return text.slice(0, 140);
    if (placeholder) return placeholder.slice(0, 140);
    return (el.getAttribute?.('name') || el.id || '').slice(0, 140);
  };

  const walkRoot = (root, framePrefix) => {
    if (!root || elements.length >= maxElements) return;
    let nodes = [];
    try {
      nodes = root.querySelectorAll(interactiveSelector);
    } catch {
      return;
    }
    for (const el of nodes) {
      if (elements.length >= maxElements) break;
      if (seen.has(el) || !isVisible(el)) continue;
      seen.add(el);
      const ref = `e${refCounter++}`;
      try {
        el.setAttribute('data-mateone-ref', ref);
      } catch {
        // Ignore read-only elements
      }
      const tag = (el.tagName || '').toLowerCase();
      const type = el.getAttribute?.('type') || undefined;
      const href = tag === 'a' ? el.getAttribute?.('href') || undefined : undefined;
      const val =
        tag === 'input' || tag === 'textarea' || tag === 'select'
          ? type === 'password'
            ? '[REDACTED]'
            : String(el.value ?? '').slice(0, 120)
          : undefined;
      elements.push({
        ref,
        tag,
        role: el.getAttribute?.('role') || undefined,
        type,
        label: labelFor(el),
        href: href ? String(href).slice(0, 240) : undefined,
        value: val || undefined,
        frame: framePrefix || undefined,
      });
    }

    // Traverse open Shadow DOM roots
    let allNodes = [];
    try {
      allNodes = root.querySelectorAll('*');
    } catch {
      return;
    }
    for (const el of allNodes) {
      if (elements.length >= maxElements) break;
      if (el.shadowRoot) {
        walkRoot(el.shadowRoot, framePrefix ? `${framePrefix}>shadow` : 'shadow');
      }
      if ((el.tagName || '').toLowerCase() === 'iframe') {
        try {
          if (el.contentDocument) {
            walkRoot(el.contentDocument, framePrefix ? `${framePrefix}>iframe` : 'iframe');
          }
        } catch {
          // Cross-origin iframe skipped safely
        }
      }
    }
  };

  walkRoot(document, '');

  const rawText = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
  const truncated = rawText.length > maxChars;
  const hasPasswordField = Boolean(document.querySelector('input[type="password"]'));
  const hasOtpField = Boolean(
    document.querySelector('input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="2fa" i]'),
  );

  return {
    ok: true,
    url: location.href,
    title: document.title,
    elements,
    text: truncated ? rawText.slice(0, maxChars) : rawText,
    truncated,
    loginWall: {
      hasPasswordField,
      hasOtpField,
    },
  };
}

export function performDomAction(spec = {}) {
  const findTarget = (ref, selector) => {
    const queryIn = (root) => {
      if (ref) {
        const direct = root.querySelector(`[data-mateone-ref="${CSS.escape(ref)}"]`);
        if (direct) return direct;
      }
      if (selector) {
        const direct = root.querySelector(selector);
        if (direct) return direct;
      }
      const all = root.querySelectorAll('*');
      for (const el of all) {
        if (el.shadowRoot) {
          const hit = queryIn(el.shadowRoot);
          if (hit) return hit;
        }
        if ((el.tagName || '').toLowerCase() === 'iframe') {
          try {
            if (el.contentDocument) {
              const hit = queryIn(el.contentDocument);
              if (hit) return hit;
            }
          } catch {
            // Cross-origin iframe
          }
        }
      }
      return null;
    };
    return queryIn(document);
  };

  const kind = String(spec.kind || 'click').toLowerCase();
  if (kind === 'scroll') {
    const el = spec.ref || spec.selector ? findTarget(spec.ref, spec.selector) : null;
    const dy = Number.isFinite(Number(spec.deltaY)) ? Number(spec.deltaY) : 500;
    const dx = Number.isFinite(Number(spec.deltaX)) ? Number(spec.deltaX) : 0;
    if (el) {
      el.scrollBy({ left: dx, top: dy, behavior: 'auto' });
    } else {
      window.scrollBy({ left: dx, top: dy, behavior: 'auto' });
    }
    return { ok: true, kind, scrollY: window.scrollY, url: location.href, title: document.title };
  }

  if (kind === 'clickcoords') {
    const x = Number(spec.x);
    const y = Number(spec.y);
    const target =
      spec.ref || spec.selector
        ? findTarget(spec.ref, spec.selector)
        : Number.isFinite(x) && Number.isFinite(y)
          ? document.elementFromPoint(x, y)
          : null;
    if (!target) {
      return { ok: false, error: 'ELEMENT_NOT_FOUND', message: 'No element found at target coordinates/selector.' };
    }
    const rect = target.getBoundingClientRect?.() || { left: 0, top: 0, width: 0, height: 0 };
    const cx = Number.isFinite(x) ? x : rect.left + rect.width / 2;
    const cy = Number.isFinite(y) ? y : rect.top + rect.height / 2;
    const buttonMap = { left: 0, middle: 1, right: 2 };
    const button = buttonMap[String(spec.button || 'left').toLowerCase()] ?? 0;
    const mods = Array.isArray(spec.modifiers) ? spec.modifiers : [];
    const evInit = {
      bubbles: true,
      cancelable: true,
      clientX: cx,
      clientY: cy,
      button,
      altKey: mods.includes('Alt'),
      ctrlKey: mods.includes('Control'),
      metaKey: mods.includes('Meta'),
      shiftKey: mods.includes('Shift'),
    };
    target.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    target.dispatchEvent(new MouseEvent('mousedown', evInit));
    target.dispatchEvent(new MouseEvent('mouseup', evInit));
    if (button === 2) {
      target.dispatchEvent(new MouseEvent('contextmenu', evInit));
    } else if (spec.doubleClick) {
      target.dispatchEvent(new MouseEvent('click', { ...evInit, detail: 1 }));
      target.dispatchEvent(new MouseEvent('click', { ...evInit, detail: 2 }));
      target.dispatchEvent(new MouseEvent('dblclick', { ...evInit, detail: 2 }));
    } else {
      target.dispatchEvent(new MouseEvent('click', { ...evInit, detail: 1 }));
      if (button === 0 && typeof target.click === 'function' && mods.length === 0) {
        target.click();
      }
    }
    return { ok: true, kind: 'clickCoords', x: cx, y: cy, url: location.href, title: document.title };
  }

  if (kind === 'drag') {
    const start = findTarget(spec.startRef, spec.startSelector);
    const end = findTarget(spec.endRef, spec.endSelector);
    if (!start || !end) {
      return { ok: false, error: 'ELEMENT_NOT_FOUND', message: 'drag requires valid start and end elements.' };
    }
    const sr = start.getBoundingClientRect();
    const er = end.getBoundingClientRect();
    const dt = typeof DataTransfer !== 'undefined' ? new DataTransfer() : undefined;
    start.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: sr.left + sr.width / 2, clientY: sr.top + sr.height / 2 }));
    start.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    end.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    end.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    end.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    end.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: er.left + er.width / 2, clientY: er.top + er.height / 2 }));
    start.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return { ok: true, kind: 'drag', url: location.href, title: document.title };
  }

  const el = findTarget(spec.ref, spec.selector);
  if (!el) {
    return {
      ok: false,
      error: 'ELEMENT_NOT_FOUND',
      message: `Element not found for ref=${spec.ref || ''} selector=${spec.selector || ''}`,
    };
  }

  el.scrollIntoView?.({ block: 'center', inline: 'nearest' });

  if (kind === 'hover') {
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true }));
    return { ok: true, kind, url: location.href, title: document.title };
  }

  if (kind === 'click') {
    el.focus?.();
    el.click();
    return { ok: true, kind, url: location.href, title: document.title };
  }

  if (kind === 'type') {
    const value = String(spec.text ?? '');
    el.focus?.();
    if ('value' in el) {
      const proto = Object.getPrototypeOf(el);
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (el.isContentEditable) {
      el.textContent = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (spec.submit) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true, cancelable: true }));
      if (el.form && typeof el.form.requestSubmit === 'function') {
        el.form.requestSubmit();
      }
    }
    return { ok: true, kind, typedLength: value.length, url: location.href, title: document.title };
  }

  if (kind === 'press') {
    const key = String(spec.key || 'Enter');
    el.focus?.();
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    el.dispatchEvent(new KeyboardEvent('keypress', { key, bubbles: true, cancelable: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
    if (key === 'Enter' && el.form && typeof el.form.requestSubmit === 'function') {
      el.form.requestSubmit();
    }
    return { ok: true, kind, key, url: location.href, title: document.title };
  }

  if (kind === 'select') {
    if ((el.tagName || '').toLowerCase() !== 'select') {
      return { ok: false, error: 'NOT_A_SELECT', message: 'Target element is not a <select>.' };
    }
    if (Array.isArray(spec.values) && el.multiple) {
      const wantedSet = new Set(spec.values.map(String));
      for (const opt of el.options) {
        opt.selected = wantedSet.has(opt.value) || wantedSet.has(opt.text);
      }
    } else {
      el.value = String(spec.value ?? (Array.isArray(spec.values) ? spec.values[0] ?? '' : ''));
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    const selected = [...el.selectedOptions].map((o) => o.value);
    return { ok: true, kind, value: el.value, values: selected, url: location.href, title: document.title };
  }

  return { ok: false, error: 'UNSUPPORTED_ACTION', message: `Unsupported action kind: ${kind}` };
}

export function extractStructuredData(spec = {}) {
  const fields = spec.fields && typeof spec.fields === 'object' ? spec.fields : {};
  const multiple = Boolean(spec.multiple);
  const rootSelector = typeof spec.selector === 'string' && spec.selector.trim() ? spec.selector.trim() : null;

  const readField = (scope, fSpec) => {
    const sel = typeof fSpec === 'string' ? fSpec : fSpec?.selector;
    const attr = typeof fSpec === 'object' ? fSpec?.attr : null;
    if (!sel) return null;
    const node = scope.querySelector(sel);
    if (!node) return null;
    if (attr) return node.getAttribute(attr);
    return (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
  };

  if (multiple && rootSelector) {
    const rows = [...document.querySelectorAll(rootSelector)].slice(0, 100);
    const records = rows.map((row) => {
      const rec = {};
      for (const [k, fSpec] of Object.entries(fields)) {
        rec[k] = readField(row, fSpec);
      }
      return rec;
    });
    return { ok: true, url: location.href, title: document.title, records };
  }

  const record = {};
  for (const [k, fSpec] of Object.entries(fields)) {
    record[k] = readField(document, fSpec);
  }
  return { ok: true, url: location.href, title: document.title, record };
}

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

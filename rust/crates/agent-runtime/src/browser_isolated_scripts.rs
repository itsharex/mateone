//! JavaScript evaluation script builders for the isolated Chrome/Edge CDP backend.
//! Shares the exact `__mateoneObsV1` observability store schema with the MV3 extension.

pub fn cdp_snapshot_script(max_chars: usize, max_elements: usize) -> String {
    format!(
        r#"(() => {{
  const maxChars = {max_chars};
  const maxElements = {max_elements};
  const sel = 'a[href],button,input,select,textarea,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="tab"],[contenteditable="true"]';
  const elements = [];
  const seen = new Set();
  let refNum = 1;
  const isVisible = (el) => {{
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const st = window.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }};
  const walk = (root) => {{
    if (!root || elements.length >= maxElements) return;
    let nodes = [];
    try {{ nodes = root.querySelectorAll(sel); }} catch {{ return; }}
    for (const el of nodes) {{
      if (elements.length >= maxElements) break;
      if (seen.has(el) || !isVisible(el)) continue;
      seen.add(el);
      const ref = 'e' + (refNum++);
      try {{ el.setAttribute('data-mateone-ref', ref); }} catch {{}}
      const tag = (el.tagName || '').toLowerCase();
      const type = el.getAttribute?.('type') || undefined;
      const label = (el.getAttribute?.('aria-label') || el.innerText || el.textContent || el.getAttribute?.('placeholder') || el.getAttribute?.('name') || el.id || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      const val = (tag === 'input' || tag === 'textarea' || tag === 'select')
        ? (type === 'password' ? '[REDACTED]' : String(el.value ?? '').slice(0, 120))
        : undefined;
      elements.push({{ ref, tag, role: el.getAttribute?.('role') || undefined, type, label, value: val || undefined, href: tag === 'a' ? (el.getAttribute?.('href') || undefined) : undefined }});
    }}
    let all = [];
    try {{ all = root.querySelectorAll('*'); }} catch {{ return; }}
    for (const el of all) {{
      if (elements.length >= maxElements) break;
      if (el.shadowRoot) walk(el.shadowRoot);
    }}
  }};
  walk(document);
  const rawText = (document.body?.innerText || '').replace(/\n{{3,}}/g, '\n\n').trim();
  const truncated = rawText.length > maxChars;
  return {{
    ok: true,
    url: location.href,
    title: document.title,
    elements,
    text: truncated ? rawText.slice(0, maxChars) : rawText,
    truncated,
    loginWall: {{
      hasPasswordField: Boolean(document.querySelector('input[type="password"]')),
      hasOtpField: Boolean(document.querySelector('input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="2fa" i]'))
    }}
  }};
}})()"#
    )
}

pub fn cdp_act_script(payload_json: &str) -> String {
    format!(
        r#"(() => {{
  const spec = {payload_json};
  const findTarget = (ref, selector) => {{
    if (ref) {{
      const hit = document.querySelector('[data-mateone-ref="' + CSS.escape(ref) + '"]');
      if (hit) return hit;
    }}
    if (selector) return document.querySelector(selector);
    return null;
  }};
  const kind = String(spec.kind || 'click').toLowerCase();
  if (kind === 'scroll') {{
    const el = (spec.ref || spec.selector) ? findTarget(spec.ref, spec.selector) : null;
    const dy = Number.isFinite(Number(spec.deltaY)) ? Number(spec.deltaY) : 500;
    const dx = Number.isFinite(Number(spec.deltaX)) ? Number(spec.deltaX) : 0;
    if (el) el.scrollBy({{ left: dx, top: dy, behavior: 'auto' }});
    else window.scrollBy({{ left: dx, top: dy, behavior: 'auto' }});
    return {{ ok: true, kind, scrollY: window.scrollY, url: location.href, title: document.title }};
  }}
  if (kind === 'drag') {{
    const start = findTarget(spec.startRef, spec.startSelector);
    const end = findTarget(spec.endRef, spec.endSelector);
    if (!start || !end) return {{ ok: false, error: 'ELEMENT_NOT_FOUND', message: 'drag requires valid start and end elements' }};
    const sr = start.getBoundingClientRect();
    const er = end.getBoundingClientRect();
    const dt = typeof DataTransfer !== 'undefined' ? new DataTransfer() : undefined;
    start.dispatchEvent(new MouseEvent('mousedown', {{ bubbles: true, clientX: sr.left + sr.width / 2, clientY: sr.top + sr.height / 2 }}));
    start.dispatchEvent(new DragEvent('dragstart', {{ bubbles: true, cancelable: true, dataTransfer: dt }}));
    end.dispatchEvent(new DragEvent('dragenter', {{ bubbles: true, cancelable: true, dataTransfer: dt }}));
    end.dispatchEvent(new DragEvent('dragover', {{ bubbles: true, cancelable: true, dataTransfer: dt }}));
    end.dispatchEvent(new DragEvent('drop', {{ bubbles: true, cancelable: true, dataTransfer: dt }}));
    end.dispatchEvent(new MouseEvent('mouseup', {{ bubbles: true, clientX: er.left + er.width / 2, clientY: er.top + er.height / 2 }}));
    start.dispatchEvent(new DragEvent('dragend', {{ bubbles: true, cancelable: true, dataTransfer: dt }}));
    return {{ ok: true, kind: 'drag', url: location.href, title: document.title }};
  }}
  const el = findTarget(spec.ref, spec.selector);
  if (!el) return {{ ok: false, error: 'ELEMENT_NOT_FOUND', message: 'Element not found' }};
  el.scrollIntoView?.({{ block: 'center', inline: 'nearest' }});
  if (kind === 'click') {{ el.focus?.(); el.click(); return {{ ok: true, kind, url: location.href, title: document.title }}; }}
  if (kind === 'hover') {{
    el.dispatchEvent(new MouseEvent('mouseover', {{ bubbles: true, cancelable: true }}));
    el.dispatchEvent(new MouseEvent('mouseenter', {{ bubbles: true, cancelable: true }}));
    return {{ ok: true, kind, url: location.href, title: document.title }};
  }}
  if (kind === 'type') {{
    const val = String(spec.text ?? '');
    el.focus?.();
    const shouldClear = spec.clear !== false;
    if ('value' in el) {{
      const nextVal = shouldClear ? val : String(el.value ?? '') + val;
      const proto = Object.getPrototypeOf(el);
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, nextVal);
      else el.value = nextVal;
      el.dispatchEvent(new Event('input', {{ bubbles: true }}));
      el.dispatchEvent(new Event('change', {{ bubbles: true }}));
    }} else if (el.isContentEditable) {{
      el.textContent = shouldClear ? val : String(el.textContent ?? '') + val;
      el.dispatchEvent(new Event('input', {{ bubbles: true }}));
    }}
    if (spec.submit) {{
      el.dispatchEvent(new KeyboardEvent('keydown', {{ key: 'Enter', bubbles: true, cancelable: true }}));
      el.dispatchEvent(new KeyboardEvent('keyup', {{ key: 'Enter', bubbles: true, cancelable: true }}));
      if (el.form && typeof el.form.requestSubmit === 'function') el.form.requestSubmit();
    }}
    return {{ ok: true, kind, typedLength: val.length, url: location.href, title: document.title }};
  }}
  if (kind === 'press') {{
    const key = String(spec.key || 'Enter');
    el.focus?.();
    el.dispatchEvent(new KeyboardEvent('keydown', {{ key, bubbles: true, cancelable: true }}));
    el.dispatchEvent(new KeyboardEvent('keypress', {{ key, bubbles: true, cancelable: true }}));
    el.dispatchEvent(new KeyboardEvent('keyup', {{ key, bubbles: true, cancelable: true }}));
    if (key === 'Enter' && el.form && typeof el.form.requestSubmit === 'function') el.form.requestSubmit();
    return {{ ok: true, kind, key, url: location.href, title: document.title }};
  }}
  if (kind === 'select') {{
    if ((el.tagName || '').toLowerCase() !== 'select') return {{ ok: false, error: 'NOT_A_SELECT' }};
    if (Array.isArray(spec.values) && el.multiple) {{
      const wanted = new Set(spec.values.map(String));
      for (const opt of el.options) opt.selected = wanted.has(opt.value) || wanted.has(opt.text);
    }} else {{
      el.value = String(spec.value ?? (Array.isArray(spec.values) ? spec.values[0] ?? '' : ''));
    }}
    el.dispatchEvent(new Event('input', {{ bubbles: true }}));
    el.dispatchEvent(new Event('change', {{ bubbles: true }}));
    const selected = [...el.selectedOptions].map((o) => o.value);
    return {{ ok: true, kind, value: el.value, values: selected, url: location.href, title: document.title }};
  }}
  return {{ ok: false, error: 'UNSUPPORTED_ACTION', message: 'Unsupported action kind: ' + kind }};
}})()"#
    )
}

pub fn cdp_extract_script(payload_json: &str) -> String {
    format!(
        r#"(() => {{
  const spec = {payload_json};
  const fields = spec.fields && typeof spec.fields === 'object' ? spec.fields : {{}};
  const readField = (scope, fSpec) => {{
    const sel = typeof fSpec === 'string' ? fSpec : fSpec?.selector;
    const attr = typeof fSpec === 'object' ? fSpec?.attr : null;
    if (!sel) return null;
    const n = scope.querySelector(sel);
    if (!n) return null;
    return attr ? n.getAttribute(attr) : (n.innerText || n.textContent || '').replace(/\s+/g, ' ').trim();
  }};
  if (spec.multiple && spec.selector) {{
    const rows = [...document.querySelectorAll(spec.selector)].slice(0, 100);
    return {{ ok: true, url: location.href, title: document.title, records: rows.map((r) => {{ const rec = {{}}; for (const [k, f] of Object.entries(fields)) rec[k] = readField(r, f); return rec; }}) }};
  }}
  const record = {{}};
  for (const [k, f] of Object.entries(fields)) record[k] = readField(document, f);
  return {{ ok: true, url: location.href, title: document.title, record }};
}})()"#
    )
}

pub fn cdp_wait_script(spec_json: &str) -> String {
    format!(
        r#"(() => {{
  const spec = {spec_json};
  if (spec.urlIncludes && !String(location.href || '').includes(String(spec.urlIncludes))) return {{ ready: false }};
  if (spec.selector && !document.querySelector(spec.selector)) return {{ ready: false }};
  const bodyText = document.body?.innerText || '';
  if (spec.text && !bodyText.includes(String(spec.text))) return {{ ready: false }};
  if (spec.textGone && bodyText.includes(String(spec.textGone))) return {{ ready: false }};
  if (spec.loadState === 'domcontentloaded' && document.readyState === 'loading') return {{ ready: false }};
  if (spec.loadState === 'complete' && document.readyState !== 'complete') return {{ ready: false }};
  return {{ ready: true, url: location.href, title: document.title }};
}})()"#
    )
}

pub fn cdp_upload_script(payload_json: &str) -> String {
    format!(
        r#"(() => {{
  const spec = {payload_json};
  const files = Array.isArray(spec.files) ? spec.files : [];
  if (!files.length) return {{ ok: false, error: 'NO_FILES', message: 'No files provided for upload.' }};
  const input = spec.ref
    ? document.querySelector('[data-mateone-ref="' + CSS.escape(spec.ref) + '"]')
    : spec.selector
      ? document.querySelector(spec.selector)
      : document.querySelector('input[type="file"]');
  if (!input || (input.tagName || '').toLowerCase() !== 'input' || input.type !== 'file') {{
    return {{ ok: false, error: 'FILE_INPUT_NOT_FOUND', message: 'Target <input type="file"> not found.' }};
  }}
  const dt = new DataTransfer();
  const names = [];
  for (const f of files) {{
    const binStr = atob(String(f.data || ''));
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
    const file = new File([bytes], String(f.name || 'upload.bin'), {{ type: String(f.mimeType || 'application/octet-stream') }});
    dt.items.add(file);
    names.push(file.name);
  }}
  input.files = dt.files;
  input.dispatchEvent(new Event('input', {{ bubbles: true }}));
  input.dispatchEvent(new Event('change', {{ bubbles: true }}));
  return {{ ok: true, files: names, count: names.length, url: location.href, title: document.title }};
}})()"#
    )
}

pub fn cdp_observer_init_script() -> &'static str {
    r#"(() => {
  const CAP = 200;
  const DIALOG_CAP = 50;
  if (window.__mateoneObsV1) return { ok: true, alreadyInstalled: true };
  const store = {
    console: [],
    requests: [],
    dialogs: [],
    dialogPolicy: { armed: false, accept: true, promptText: '' }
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
        const text = args.map((a) => {
          if (typeof a === 'string') return a;
          try { return JSON.stringify(a); } catch { return String(a); }
        }).join(' ').slice(0, 1000);
        pushCap(store.console, { level, text, ts: Date.now() }, CAP);
      } catch {}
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
        pushCap(store.requests, { kind: 'fetch', method, url, status: resp.status, ok: resp.ok, durationMs: Date.now() - started, ts: started }, CAP);
        return resp;
      } catch (err) {
        pushCap(store.requests, { kind: 'fetch', method, url, status: 0, ok: false, durationMs: Date.now() - started, ts: started, error: String(err?.message || err).slice(0, 300) }, CAP);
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
          pushCap(store.requests, { kind: 'xhr', method: this.__moMethod || 'GET', url: this.__moUrl || '', status: this.status || 0, ok: this.status >= 200 && this.status < 400, durationMs: Date.now() - started, ts: started }, CAP);
        } catch {}
      });
      return origSend.apply(this, arguments);
    };
  }
  const origAlert = window.alert?.bind(window);
  const origConfirm = window.confirm?.bind(window);
  const origPrompt = window.prompt?.bind(window);
  if (origAlert) window.alert = (msg) => {
    if (!store.dialogPolicy.armed) return origAlert(msg);
    pushCap(store.dialogs, { type: 'alert', message: String(msg ?? '').slice(0, 500), handled: 'accepted', ts: Date.now() }, DIALOG_CAP);
  };
  if (origConfirm) window.confirm = (msg) => {
    if (!store.dialogPolicy.armed) return origConfirm(msg);
    const accept = Boolean(store.dialogPolicy.accept);
    pushCap(store.dialogs, { type: 'confirm', message: String(msg ?? '').slice(0, 500), handled: accept ? 'accepted' : 'dismissed', ts: Date.now() }, DIALOG_CAP);
    return accept;
  };
  if (origPrompt) window.prompt = (msg, defVal) => {
    if (!store.dialogPolicy.armed) return origPrompt(msg, defVal);
    const accept = Boolean(store.dialogPolicy.accept);
    const val = accept ? String(store.dialogPolicy.promptText ?? defVal ?? '') : null;
    pushCap(store.dialogs, { type: 'prompt', message: String(msg ?? '').slice(0, 500), handled: accept ? 'accepted' : 'dismissed', ts: Date.now() }, DIALOG_CAP);
    return val;
  };
  window.__mateoneObsV1 = store;
  return { ok: true, alreadyInstalled: false };
})()"#
}

pub fn cdp_console_read_script(opts_json: &str) -> String {
    format!(
        r#"(() => {{
  const opts = {opts_json};
  const store = window.__mateoneObsV1;
  if (!store) return {{ ok: true, messages: [], url: location.href, title: document.title }};
  let list = [...store.console];
  if (opts.level) list = list.filter((m) => m.level === opts.level);
  if (opts.clear) store.console.length = 0;
  return {{ ok: true, messages: list.slice(-200), url: location.href, title: document.title }};
}})()"#
    )
}

pub fn cdp_requests_read_script(opts_json: &str) -> String {
    format!(
        r#"(() => {{
  const opts = {opts_json};
  const store = window.__mateoneObsV1;
  if (!store) return {{ ok: true, requests: [], url: location.href, title: document.title }};
  let list = [...store.requests];
  if (opts.filter) {{
    const needle = String(opts.filter).toLowerCase();
    list = list.filter((r) => String(r.url || '').toLowerCase().includes(needle));
  }}
  if (opts.clear) store.requests.length = 0;
  return {{ ok: true, requests: list.slice(-200), url: location.href, title: document.title }};
}})()"#
    )
}

pub fn cdp_dialog_script(opts_json: &str) -> String {
    format!(
        r#"(() => {{
  const opts = {opts_json};
  const store = window.__mateoneObsV1;
  if (!store) return {{ ok: false, error: 'OBSERVER_MISSING' }};
  if (typeof opts.accept === 'boolean' || typeof opts.promptText === 'string' || typeof opts.armed === 'boolean') {{
    store.dialogPolicy = {{
      armed: typeof opts.armed === 'boolean' ? opts.armed : true,
      accept: typeof opts.accept === 'boolean' ? opts.accept : true,
      promptText: typeof opts.promptText === 'string' ? opts.promptText : ''
    }};
  }}
  const dialogs = [...store.dialogs];
  if (opts.clear) store.dialogs.length = 0;
  return {{ ok: true, armed: store.dialogPolicy.armed, dialogs, url: location.href, title: document.title }};
}})()"#
    )
}

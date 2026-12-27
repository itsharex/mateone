/**
 * Self-contained DOM snapshot, action, and structured extraction helpers.
 * These functions are serialized by chrome.scripting.executeScript into the target tab,
 * so they must not depend on module-scope closures or external imports.
 */

export {
  checkWaitCondition,
  ensurePageObserver,
  mountAutomationIndicator,
  uploadFilesToInput,
} from './page_observer.js';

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
    const shouldClear = spec.clear !== false;
    el.focus?.();
    if ('value' in el) {
      const nextVal = shouldClear ? value : String(el.value ?? '') + value;
      const proto = Object.getPrototypeOf(el);
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(el, nextVal);
      } else {
        el.value = nextVal;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (el.isContentEditable) {
      el.textContent = shouldClear ? value : String(el.textContent ?? '') + value;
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

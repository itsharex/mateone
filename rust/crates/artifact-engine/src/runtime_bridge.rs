use serde::Serialize;

use crate::types::ArtifactCapabilities;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInjectConfig {
    pub artifact_id: String,
    pub version: u32,
    pub api_base: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_token: Option<String>,
    pub capabilities: Vec<String>,
    pub read_only: bool,
}

/// Injects the lightweight sandboxed runtime bridge (`window.mateone.artifact` +
/// `window.claude.use` compatibility shim + live console/error telemetry forwarder)
/// right after `<head>` (or wraps HTML fragments in a complete HTML5 document).
pub fn inject_runtime_bridge(raw_html: &str, cfg: &RuntimeInjectConfig) -> String {
    let html = ensure_html_document(raw_html);
    let cfg_json = serde_json::to_string(cfg)
        .unwrap_or_else(|_| "{}".to_string())
        // Prevent </script> breakout inside inline config literal.
        .replace('<', "\\u003c");

    let script = format!(
        r#"<script data-mateone-runtime="v1">
(function(){{
  const CFG = {cfg_json};
  const caps = new Set((CFG.capabilities || []).map(String));
  const cache = new Map();
  const listeners = new Set();

  function postHost(type, payload){{
    try {{ window.parent && window.parent !== window && window.parent.postMessage({{ source: 'mateone-artifact', artifactId: CFG.artifactId, version: CFG.version, type, payload }}, '*'); }} catch (_e) {{}}
  }}

  // Live error & console diagnostics forwarded to Artifact Studio
  window.addEventListener('error', function(ev){{
    postHost('runtime-error', {{ level: 'error', message: String(ev.message || 'Script error'), line: ev.lineno || 0, col: ev.colno || 0 }});
  }});
  window.addEventListener('unhandledrejection', function(ev){{
    postHost('runtime-error', {{ level: 'error', message: 'Unhandled rejection: ' + String(ev.reason || '') }});
  }});
  const origErr = console.error ? console.error.bind(console) : null;
  if (origErr) {{
    console.error = function(){{
      try {{ postHost('runtime-error', {{ level: 'error', message: Array.from(arguments).map(String).join(' ') }}); }} catch (_e) {{}}
      return origErr.apply(console, arguments);
    }};
  }}

  // Host theme synchronization
  window.addEventListener('message', function(ev){{
    const d = ev && ev.data;
    if (!d || d.target !== 'mateone-artifact') return;
    if (d.type === 'theme' && (d.theme === 'dark' || d.theme === 'light')) {{
      document.documentElement.dataset.theme = d.theme;
    }}
  }});

  async function dbCall(op, body){{
    if (CFG.readOnly || !CFG.pageToken || !caps.has('db')) {{
      throw Object.assign(new Error('db capability not granted'), {{ code: 'not_granted' }});
    }}
    const res = await fetch(CFG.apiBase + '/_api/db', {{
      method: 'POST',
      headers: {{ 'Content-Type': 'text/plain;charset=utf-8' }},
      body: JSON.stringify(Object.assign({{ op, token: CFG.pageToken }}, body || {{}})),
    }});
    const json = await res.json();
    if (!res.ok) throw Object.assign(new Error(json.error || 'db error'), {{ code: json.code || 'db_error' }});
    return json;
  }}

  const impls = {{
    db: () => ({{
      get: (key) => dbCall('get', {{ key }}).then(r => r.doc ? r.doc.value : null),
      list: (prefix) => dbCall('list', {{ prefix: prefix || '' }}).then(r => r.keys || []),
      query: (opts) => dbCall('query', opts || {{}}),
      set: (key, value, opts) => dbCall('set', {{ key, value, ifVersion: opts && opts.ifVersion }}).then(r => {{ listeners.forEach(fn => fn()); return r; }}),
      update: (key, patch, opts) => dbCall('update', {{ key, patch, ifVersion: opts && opts.ifVersion }}).then(r => {{ listeners.forEach(fn => fn()); return r; }}),
      delete: (key, opts) => dbCall('delete', {{ key, ifVersion: opts && opts.ifVersion }}).then(r => {{ listeners.forEach(fn => fn()); return r; }}),
      onSnapshot: (fn) => {{ listeners.add(fn); return () => listeners.delete(fn); }},
    }}),
    user: () => ({{
      id: () => CFG.readOnly ? 'visitor' : 'owner',
      isOwner: () => !CFG.readOnly,
      canEdit: () => !CFG.readOnly,
      can: () => !CFG.readOnly,
    }}),
    downloads: () => ({{
      save: async function(opts){{
        const name = String((opts && opts.filename) || 'download.bin');
        const data = opts && opts.data;
        const blob = data instanceof Blob ? data : new Blob([data || '']);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return {{ saved: true, filename: name }};
      }}
    }}),
    comments: () => ({{
      openComposer: (anchor) => postHost('open-comment', {{ anchor: anchor || null }}),
    }}),
    assets: () => ({{
      list: () => Promise.resolve([]),
      url: (id) => '/_blob/' + encodeURIComponent(String(id || '')),
    }}),
  }};

  function use(name){{
    const key = String(name || '').toLowerCase();
    if (key === 'self') return use('artifact');
    if (cache.has(key)) return cache.get(key);
    if (CFG.readOnly && key !== 'downloads' && key !== 'user') return null;
    if (!caps.has(key) && key !== 'user' && key !== 'downloads') return null;
    const factory = impls[key];
    const mod = factory ? Object.freeze(factory()) : null;
    cache.set(key, mod);
    return mod;
  }}

  const api = Object.freeze({{ use, config: Object.freeze(CFG) }});
  window.mateone = Object.assign(window.mateone || {{}}, {{ artifact: api }});
  if (!window.claude) window.claude = api;
}})();
</script>"#
    );

    if let Some(pos) = find_tag_end_case_insensitive(&html, "<head") {
        let mut out = String::with_capacity(html.len() + script.len() + 2);
        out.push_str(&html[..pos]);
        out.push('\n');
        out.push_str(&script);
        out.push_str(&html[pos..]);
        return out;
    }
    if let Some(pos) = find_tag_end_case_insensitive(&html, "<html") {
        let mut out = String::with_capacity(html.len() + script.len() + 2);
        out.push_str(&html[..pos]);
        out.push_str("<head>");
        out.push_str(&script);
        out.push_str("</head>");
        out.push_str(&html[pos..]);
        return out;
    }
    format!("{script}\n{html}")
}

fn ensure_html_document(raw: &str) -> String {
    let lower = raw.trim_start().to_ascii_lowercase();
    if lower.starts_with("<!doctype") || lower.starts_with("<html") {
        return raw.to_string();
    }
    format!(
        "<!doctype html>\n<html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"></head><body>\n{raw}\n</body></html>"
    )
}

fn find_tag_end_case_insensitive(haystack: &str, prefix: &str) -> Option<usize> {
    let lower = haystack.to_ascii_lowercase();
    let start = lower.find(prefix)?;
    let rest = &haystack[start..];
    let gt = rest.find('>')?;
    Some(start + gt + 1)
}

pub fn cap_keys(caps: &ArtifactCapabilities) -> Vec<String> {
    caps.keys()
}

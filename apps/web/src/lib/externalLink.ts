export const OPEN_ARTIFACT_EVENT = 'mateone:open-artifact';

export interface ParsedArtifactLink {
  id: string;
  version?: number;
}

const ARTIFACT_PATH_RE = /^\/a\/([a-z2-7]{26})(?:@(\d+))?(?:\/|$)/i;

function isLoopbackOrSameOriginHost(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]') {
    return true;
  }
  if (typeof window !== 'undefined') {
    return url.origin === window.location.origin;
  }
  return false;
}

export function parseMateOneArtifactLink(href: string): ParsedArtifactLink | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed) return null;

  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8082';
    const isRelative = trimmed.startsWith('/');
    const url = new URL(trimmed, base);

    if (!isRelative && !isLoopbackOrSameOriginHost(url)) {
      return null;
    }

    const pathMatch = url.pathname.match(ARTIFACT_PATH_RE);
    if (pathMatch) {
      const id = pathMatch[1].toLowerCase();
      const rawVer = pathMatch[2] ? Number.parseInt(pathMatch[2], 10) : undefined;
      return rawVer && Number.isFinite(rawVer) && rawVer > 0 ? { id, version: rawVer } : { id };
    }

    if (url.pathname === '/artifacts') {
      const id = url.searchParams.get('id')?.trim().toLowerCase();
      if (id && /^[a-z2-7]{26}$/.test(id)) {
        return { id };
      }
    }
  } catch {
    return null;
  }
  return null;
}

interface TauriInternalsLike {
  invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

export function isTauriDesktopRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternalsLike })
    .__TAURI_INTERNALS__;
  return Boolean(tauri && typeof tauri.invoke === 'function');
}

export function openArtifactInStudio(id: string, version?: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<ParsedArtifactLink>(OPEN_ARTIFACT_EVENT, {
      detail: version ? { id, version } : { id },
    }),
  );
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!url) return;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return;

  if (isTauriDesktopRuntime()) {
    try {
      const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternalsLike })
        .__TAURI_INTERNALS__;
      await tauri?.invoke?.('open_external_url', { url: trimmed });
      return;
    } catch {
      // fall through to window.open fallback
    }
  }
  window.open(trimmed, '_blank', 'noopener,noreferrer');
}

export function installDesktopLinkInterceptor(): () => void {
  if (typeof document === 'undefined') return () => {};

  const onClick = (ev: MouseEvent) => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) {
      return;
    }
    const target = ev.target as Element | null;
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;

    const rawHref = anchor.getAttribute('href') || '';
    if (!rawHref || rawHref.startsWith('#')) return;

    const inDesktop = isTauriDesktopRuntime();

    // Explicit "open in system browser" links (e.g. Artifacts card/studio external icon)
    if (anchor.dataset.openExternal === 'true') {
      if (inDesktop && /^https?:\/\//i.test(anchor.href)) {
        ev.preventDefault();
        void openExternalUrl(anchor.href);
      }
      return;
    }

    // Intercept MateOne Artifact links to open inside Artifact Studio
    const artifactRef = parseMateOneArtifactLink(rawHref);
    if (artifactRef) {
      ev.preventDefault();
      openArtifactInStudio(artifactRef.id, artifactRef.version);
      return;
    }

    // Intercept target="_blank" http(s) links inside Tauri WKWebView where new windows are dropped
    if (inDesktop && anchor.target === '_blank' && /^https?:\/\//i.test(anchor.href)) {
      ev.preventDefault();
      void openExternalUrl(anchor.href);
    }
  };

  document.addEventListener('click', onClick);
  return () => document.removeEventListener('click', onClick);
}

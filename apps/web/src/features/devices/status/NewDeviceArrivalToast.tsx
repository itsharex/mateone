import { useEffect, useRef, useState } from 'react';
import { Monitor, X } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { UiButton } from '../../../components/ui';
import type { PairedPeerView } from '../remoteAccessApi';
import {
  diffNewPeerArrivals,
  openDeviceStatusModal,
  useDeviceStatusSummary,
} from './deviceStatusStore';

const SEEN_PEERS_STORAGE_KEY = 'mateone_seen_remote_peers_v1';

function readSeenPeerIds(): Set<string> | null {
  try {
    const raw = window.localStorage.getItem(SEEN_PEERS_STORAGE_KEY);
    if (!raw) return null;
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? new Set(arr.filter((v): v is string => typeof v === 'string')) : null;
  } catch {
    return null;
  }
}

function writeSeenPeerIds(ids: Set<string>): void {
  try {
    window.localStorage.setItem(SEEN_PEERS_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // ignore storage quota errors
  }
}

export function NewDeviceArrivalToast() {
  const { t } = useI18n();
  const summary = useDeviceStatusSummary();
  const [arrivals, setArrivals] = useState<PairedPeerView[]>([]);
  const seededRef = useRef(false);

  useEffect(() => {
    const peers = summary.overview?.peers;
    if (!peers) return;

    const stored = readSeenPeerIds();
    if (!seededRef.current && stored === null) {
      seededRef.current = true;
      writeSeenPeerIds(new Set(peers.map((p) => p.peerId)));
      return;
    }
    seededRef.current = true;

    const known = stored ?? new Set<string>();
    const fresh = diffNewPeerArrivals(peers, known);
    if (fresh.length > 0) {
      const nextSeen = new Set(known);
      for (const p of peers) nextSeen.add(p.peerId);
      writeSeenPeerIds(nextSeen);
      setArrivals((prev) => {
        const prevIds = new Set(prev.map((x) => x.peerId));
        return [...prev, ...fresh.filter((p) => !prevIds.has(p.peerId))];
      });
    }
  }, [summary.overview?.peers]);

  if (arrivals.length === 0) return null;

  const first = arrivals[0];
  const body =
    arrivals.length === 1
      ? t('statusDevices.arrivalBodyOne', { name: first.deviceName })
      : t('statusDevices.arrivalBodyMany', { name: first.deviceName, count: arrivals.length });

  return (
    <div
      role="status"
      data-testid="new-device-arrival-toast"
      className="mo-popover-panel fixed bottom-16 left-3 z-50 w-[290px] max-w-[calc(100vw-24px)] rounded-2xl p-3.5 shadow-xl"
    >
      <div className="flex items-start gap-2.5">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
          style={{ backgroundColor: 'rgba(16,185,129,0.14)', color: '#10b981' }}
        >
          <Monitor className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold">{t('statusDevices.arrivalTitle')}</div>
          <p className="mt-0.5 text-[11px] leading-relaxed" style={{ color: 'var(--mo-fg-muted)' }}>
            {body}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setArrivals([])}
          aria-label={t('statusDevices.arrivalDismiss')}
          className="mo-hover inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full"
          style={{ color: 'var(--mo-fg-muted)' }}
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      <div className="mt-2.5 flex justify-end gap-1.5">
        <UiButton size="sm" variant="secondary" onClick={() => setArrivals([])}>
          {t('statusDevices.arrivalDismiss')}
        </UiButton>
        <UiButton
          size="sm"
          variant="primary"
          onClick={() => {
            const targetKey = `peer:${first.peerId}`;
            setArrivals([]);
            openDeviceStatusModal({ tab: 'device', deviceKey: targetKey });
          }}
        >
          {t('statusDevices.arrivalView')}
        </UiButton>
      </div>
    </div>
  );
}

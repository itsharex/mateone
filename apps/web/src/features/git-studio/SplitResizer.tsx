import { useEffect, useRef, useState } from 'react';

export interface SplitResizerProps {
  direction: 'vertical' | 'horizontal';
  size: number;
  min: number;
  max: number;
  defaultSize: number;
  onChange: (next: number) => void;
  storageKey?: string;
  invert?: boolean;
  ariaLabel?: string;
}

export function readStoredSplitSize(storageKey: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
  } catch {
    return fallback;
  }
}

export function SplitResizer({
  direction,
  size,
  min,
  max,
  defaultSize,
  onChange,
  storageKey,
  invert = false,
  ariaLabel,
}: SplitResizerProps) {
  const [dragging, setDragging] = useState(false);
  const dragStateRef = useRef<{ startPos: number; startSize: number } | null>(null);

  useEffect(() => {
    if (!storageKey) return;
    try {
      window.localStorage.setItem(storageKey, String(Math.round(size)));
    } catch {
      // ignore storage quota errors
    }
  }, [size, storageKey]);

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (e: MouseEvent) => {
      const state = dragStateRef.current;
      if (!state) return;
      const currentPos = direction === 'vertical' ? e.clientX : e.clientY;
      const rawDelta = currentPos - state.startPos;
      const delta = invert ? -rawDelta : rawDelta;
      const next = Math.min(max, Math.max(min, Math.round(state.startSize + delta)));
      onChange(next);
    };

    const handleUp = () => {
      setDragging(false);
      dragStateRef.current = null;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };

    document.body.style.userSelect = 'none';
    document.body.style.cursor = direction === 'vertical' ? 'col-resize' : 'row-resize';
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [dragging, direction, invert, max, min, onChange]);

  const isVert = direction === 'vertical';

  return (
    <div
      role="separator"
      aria-orientation={isVert ? 'vertical' : 'horizontal'}
      aria-label={ariaLabel}
      aria-valuenow={Math.round(size)}
      aria-valuemin={min}
      aria-valuemax={max}
      onMouseDown={(e) => {
        e.preventDefault();
        dragStateRef.current = {
          startPos: isVert ? e.clientX : e.clientY,
          startSize: size,
        };
        setDragging(true);
      }}
      onDoubleClick={() => onChange(defaultSize)}
      className={`group relative shrink-0 select-none ${
        isVert ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'
      }`}
      style={{ zIndex: 10 }}
    >
      <div
        className={`absolute transition-colors ${
          isVert
            ? 'inset-y-0 left-1/2 w-[1px] -translate-x-1/2 group-hover:w-[2px]'
            : 'inset-x-0 top-1/2 h-[1px] -translate-y-1/2 group-hover:h-[2px]'
        }`}
        style={{
          backgroundColor: dragging ? '#10b981' : 'var(--mo-border-default)',
        }}
      />
      <div
        className={`absolute opacity-0 transition-opacity group-hover:opacity-100 ${
          isVert ? 'inset-y-0 -left-0.5 -right-0.5' : 'inset-x-0 -top-0.5 -bottom-0.5'
        }`}
        style={{
          backgroundColor: dragging ? 'rgba(16, 185, 129, 0.22)' : 'rgba(16, 185, 129, 0.14)',
        }}
      />
    </div>
  );
}

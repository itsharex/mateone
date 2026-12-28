import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type UiContextMenuItem =
  | {
      kind?: 'item';
      id: string;
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      testId?: string;
      onSelect: () => void;
    }
  | {
      kind: 'divider';
      id: string;
    };

export interface UiContextMenuProps {
  open: boolean;
  position: { x: number; y: number } | null;
  items: UiContextMenuItem[];
  onClose: () => void;
  testId?: string;
}

const VIEWPORT_PADDING = 8;

export function UiContextMenu({
  open,
  position,
  items,
  onClose,
  testId,
}: UiContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !position) {
      setCoords(null);
      return;
    }
    const el = menuRef.current;
    const width = el?.offsetWidth ?? 210;
    const height = el?.offsetHeight ?? Math.min(items.length * 32 + 12, 360);
    const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - width - VIEWPORT_PADDING);
    const maxTop = Math.max(VIEWPORT_PADDING, window.innerHeight - height - VIEWPORT_PADDING);
    setCoords({
      left: Math.min(Math.max(VIEWPORT_PADDING, position.x), maxLeft),
      top: Math.min(Math.max(VIEWPORT_PADDING, position.y), maxTop),
    });
  }, [open, position, items]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const handleScrollOrResize = () => {
      onClose();
    };

    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('contextmenu', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('blur', handleScrollOrResize);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('contextmenu', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('blur', handleScrollOrResize);
    };
  }, [open, onClose]);

  if (!open || !position || typeof document === 'undefined') return null;

  const left = coords?.left ?? position.x;
  const top = coords?.top ?? position.y;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      data-testid={testId}
      className="mo-popover-panel fixed z-[100] min-w-[196px] max-w-[280px] rounded-xl border py-1.5 shadow-xl"
      style={{
        left: `${left}px`,
        top: `${top}px`,
        borderColor: 'var(--mo-border-default)',
        backgroundColor: 'var(--mo-bg-surface)',
        color: 'var(--mo-fg-primary)',
        visibility: coords ? 'visible' : 'hidden',
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {items.map((item) => {
        if (item.kind === 'divider') {
          return (
            <div
              key={item.id}
              role="separator"
              className="my-1 border-t"
              style={{ borderColor: 'var(--mo-border-default)' }}
            />
          );
        }
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            data-testid={item.testId}
            disabled={item.disabled}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onSelect();
            }}
            className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[12px] transition-colors ${
              item.disabled
                ? 'cursor-not-allowed opacity-40'
                : item.danger
                  ? 'cursor-pointer text-red-600 hover:bg-red-500/10 dark:text-red-400'
                  : 'mo-hover cursor-pointer'
            }`}
            style={
              !item.danger
                ? { color: 'var(--mo-fg-primary)' }
                : undefined
            }
          >
            {item.icon && (
              <span
                className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center opacity-80"
                style={item.danger ? undefined : { color: 'var(--mo-fg-muted)' }}
              >
                {item.icon}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.shortcut && (
              <span
                className="shrink-0 font-mono text-[10px]"
                style={{ color: 'var(--mo-fg-muted)' }}
              >
                {item.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}

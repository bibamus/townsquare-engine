import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { SeatMenuItem } from './TownSquare.js';

export interface ActionMenuProps {
  /** Accessible name of the button and the menu. */
  label: string;
  items: SeatMenuItem[];
  children: ReactNode;
}

/** Wraps content in a button that opens a menu of actions below it (like the seat menu). */
export function ActionMenu({ label, items, children }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  if (items.length === 0) return <>{children}</>;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={label}
        onClick={() => setOpen((o) => !o)}
        className={`block cursor-pointer rounded-lg ${open ? 'ring-2 ring-indigo-400' : 'hover:ring-2 hover:ring-slate-600'}`}
      >
        {children}
      </button>
      {open && (
        <ul
          role="menu"
          aria-label={label}
          className="absolute left-0 top-full z-40 mt-1 flex w-max flex-col rounded-lg border border-slate-700 bg-slate-900 p-1 text-sm shadow-lg"
        >
          {items.map((item) => (
            <li key={item.label} role="none">
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onClick?.();
                }}
                className="w-full rounded-md px-3 py-1.5 text-left text-slate-100 hover:bg-slate-800 disabled:cursor-default disabled:text-slate-500 disabled:hover:bg-transparent"
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

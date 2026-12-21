import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';

export interface TabBadge {
  count: number;
  /** Screen reader text after the count, e.g. `unread messages`. */
  label: string;
  /** `dot` shows a marker without a number. */
  tone?: 'amber' | 'violet' | 'dot';
}

export interface RailItem {
  id: string;
  label: string;
  badges?: TabBadge[];
  content: ReactNode;
  /** The drawer can be dragged around by its header (double-click resets it). */
  movable?: boolean;
}

interface Offset {
  x: number;
  y: number;
}

interface DragStart {
  id: string;
  pointerX: number;
  pointerY: number;
  offset: Offset;
  /** Panel bounds without the offset, to keep it on screen. */
  base: { left: number; top: number; right: number; bottom: number };
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max));

const BADGE_TONES = {
  amber: 'bg-amber-400 text-slate-950',
  violet: 'bg-violet-400 text-slate-950',
};

function Badges({ badges = [] }: { badges?: TabBadge[] }) {
  return badges
    .filter((b) => b.count > 0)
    .map((b) => (
      <span key={b.label}>
        {b.tone === 'dot' ? (
          <span className="block h-2 w-2 rounded-full bg-amber-400" aria-hidden />
        ) : (
          <span
            className={`block rounded-full px-1 py-1.5 text-[10px] font-bold leading-none ${BADGE_TONES[b.tone ?? 'amber']}`}
            aria-hidden
          >
            {b.count}
          </span>
        )}
        <span className="sr-only">
          {b.tone === 'dot' ? `, ${b.label}` : `, ${b.count} ${b.label}`}
        </span>
      </span>
    ));
}

/**
 * Vertical tabs on a screen edge, each opening a drawer over the board. Clicking the open tab
 * closes it. Closed drawers stay mounted (hidden) so their local state survives.
 */
export function SideRail({
  side,
  label,
  items,
  open,
  onOpen,
}: {
  side: 'left' | 'right';
  label: string;
  items: RailItem[];
  open: string | undefined;
  onOpen: (id: string | undefined) => void;
}) {
  const baseId = useId();
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const current = items.some((t) => t.id === open) ? open : undefined;
  const left = side === 'left';
  const [offsets, setOffsets] = useState<Record<string, Offset>>({});
  const drag = useRef<DragStart | undefined>(undefined);

  const startDrag = (e: PointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const panel = e.currentTarget.parentElement;
    if (!panel) return;
    e.preventDefault();
    const offset = offsets[id] ?? { x: 0, y: 0 };
    const rect = panel.getBoundingClientRect();
    drag.current = {
      id,
      pointerX: e.clientX,
      pointerY: e.clientY,
      offset,
      base: {
        left: rect.left - offset.x,
        top: rect.top - offset.y,
        right: rect.right - offset.x,
        bottom: rect.bottom - offset.y,
      },
    };
    // Not available in every environment (e.g. jsdom).
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };
  const moveDrag = (e: PointerEvent<HTMLElement>) => {
    const start = drag.current;
    if (!start) return;
    const { base } = start;
    const x = clamp(
      start.offset.x + e.clientX - start.pointerX,
      -base.left,
      window.innerWidth - base.right,
    );
    const y = clamp(
      start.offset.y + e.clientY - start.pointerY,
      -base.top,
      window.innerHeight - base.bottom,
    );
    setOffsets((all) => ({ ...all, [start.id]: { x, y } }));
  };
  const endDrag = () => {
    drag.current = undefined;
  };
  const resetPosition = (id: string) =>
    setOffsets((all) => {
      const rest = { ...all };
      delete rest[id];
      return rest;
    });

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = items[(index + step + items.length) % items.length]!;
    refs.current.get(next.id)?.focus();
  };

  return (
    <>
      <div
        role="tablist"
        aria-label={label}
        aria-orientation="vertical"
        className={`absolute top-1/2 z-30 flex -translate-y-1/2 flex-col gap-1 ${left ? 'left-0' : 'right-0'}`}
      >
        {items.map((item, index) => {
          const selected = item.id === current;
          return (
            <button
              key={item.id}
              ref={(el) => {
                if (el) refs.current.set(item.id, el);
                else refs.current.delete(item.id);
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${item.id}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${item.id}`}
              tabIndex={selected || (current === undefined && index === 0) ? 0 : -1}
              onClick={() => onOpen(selected ? undefined : item.id)}
              onKeyDown={(e) => onKeyDown(e, index)}
              className={`flex items-center gap-1.5 rounded-l-lg border border-slate-700 px-2 py-3 text-xs font-semibold uppercase tracking-[0.2em] transition [writing-mode:vertical-rl] ${left ? 'rotate-180' : ''} ${
                selected
                  ? 'border-indigo-400 bg-indigo-500 text-white'
                  : 'bg-slate-900/90 text-slate-300 hover:bg-slate-800 hover:text-slate-100'
              }`}
            >
              {item.label}
              <Badges badges={item.badges} />
            </button>
          );
        })}
      </div>
      {items.map((item) => {
        const offset = item.movable ? offsets[item.id] : undefined;
        return (
          <div
            key={item.id}
            role="tabpanel"
            id={`${baseId}-panel-${item.id}`}
            aria-labelledby={`${baseId}-tab-${item.id}`}
            hidden={item.id !== current}
            style={offset && { transform: `translate(${offset.x}px, ${offset.y}px)` }}
            className={
              item.id === current
                ? `absolute top-16 z-20 flex max-h-[calc(100dvh-7rem)] w-[24rem] max-w-[calc(100vw-3.5rem)] flex-col gap-3 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950/95 p-3 shadow-2xl backdrop-blur ${left ? 'left-10' : 'right-10'}`
                : 'hidden'
            }
          >
            <div
              className={`flex items-center justify-between ${item.movable ? 'cursor-move touch-none select-none' : ''}`}
              data-testid={item.movable ? `drag-${item.id}` : undefined}
              title={item.movable ? 'Drag to move, double-click to reset' : undefined}
              onPointerDown={item.movable ? (e) => startDrag(e, item.id) : undefined}
              onPointerMove={item.movable ? moveDrag : undefined}
              onPointerUp={item.movable ? endDrag : undefined}
              onPointerCancel={item.movable ? endDrag : undefined}
              onDoubleClick={item.movable ? () => resetPosition(item.id) : undefined}
            >
              <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
                {item.label}
              </h2>
              <button
                type="button"
                aria-label={`Close ${item.label}`}
                onClick={() => onOpen(undefined)}
                className="rounded-md px-2 text-lg leading-none text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                ×
              </button>
            </div>
            {item.content}
          </div>
        );
      })}
    </>
  );
}

/** A modal dialog; Escape or a click on the backdrop closes it. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/70 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
      >
        <header className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-md px-2 text-xl leading-none text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            ×
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

/** A round toolbar button with an icon; `label` is its accessible name and tooltip. */
export function IconButton({
  label,
  pressed,
  pressedTone = 'off',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  pressed?: boolean;
  /** `off`: pressed means something is switched off (red); `on`: it is active (amber). */
  pressedTone?: 'off' | 'on';
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      {...rest}
      className={`flex h-10 w-10 items-center justify-center rounded-full border transition disabled:opacity-50 ${
        pressed
          ? pressedTone === 'on'
            ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
            : 'border-red-400/60 bg-red-500/20 text-red-200'
          : 'border-slate-700 bg-slate-900/90 text-slate-200 hover:bg-slate-800'
      } ${rest.className ?? ''}`}
    >
      {children}
    </button>
  );
}

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="w-full rounded-xl border border-slate-800 bg-slate-900/60 p-6 shadow-lg">
      <h2 className="mb-4 text-xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function TextField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-left text-sm">
      <span className="text-slate-300">{props.label}</span>
      <input
        className={`rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none focus:border-indigo-400 ${props.className ?? ''}`}
        value={props.value}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        autoFocus={props.autoFocus}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}

export function Button({
  children,
  variant = 'primary',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' }) {
  const styles = {
    primary: 'bg-indigo-500 hover:bg-indigo-400 text-white',
    secondary: 'bg-slate-800 hover:bg-slate-700 text-slate-100',
    danger: 'bg-transparent hover:bg-red-500/20 text-red-300 border border-red-500/40',
  }[variant];
  return (
    <button
      type="button"
      {...rest}
      className={`rounded-md px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${rest.className ?? ''}`}
    >
      {children}
    </button>
  );
}

export function ErrorMessage({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-sm text-red-300">
      {children}
    </p>
  );
}

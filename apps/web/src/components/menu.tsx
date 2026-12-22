import clsx from 'clsx';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Button } from './ui.tsx';

/** A button that opens a small panel. Closes on Escape, outside click, or when an item asks it to. */
export function Popover({
  trigger,
  label,
  align = 'right',
  className,
  children,
}: {
  trigger: ReactNode;
  label?: string;
  align?: 'left' | 'right';
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLSpanElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <span ref={button}>
        <Button aria-expanded={open} aria-controls={id} aria-label={label} onClick={() => setOpen((o) => !o)}>
          {trigger}
        </Button>
      </span>
      {open && (
        <div
          id={id}
          className={clsx(
            'absolute top-11 z-30 w-72 max-w-[calc(100vw-2rem)] animate-[rise_0.12s_ease-out] rounded-lg border bg-surface p-1.5 shadow-xl',
            align === 'right' ? 'right-0' : 'left-0',
            className,
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export const menuItemClass =
  'flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left hover:bg-hover';

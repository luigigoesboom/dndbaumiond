import { useEffect, useRef, useState, type ReactNode } from 'react';

/** A small dropdown (a "⋯" menu, a colour picker…) that closes on Escape or a click elsewhere. */
export function Menu({
  label,
  icon = '⋯',
  className = '',
  buttonClassName = 'nb-menu-button',
  title,
  children,
}: {
  label: string;
  icon?: ReactNode;
  className?: string;
  buttonClassName?: string;
  title?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className={`nb-menu ${className}`} ref={ref}>
      <button
        type="button"
        className={buttonClassName}
        aria-label={label}
        title={title ?? label}
        aria-expanded={open}
        // Keep the editor's selection when opening toolbar menus.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
      >
        {icon}
      </button>
      {open && (
        <div className="nb-menu-list" role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

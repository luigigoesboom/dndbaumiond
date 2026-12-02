import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MoreIcon } from '../icons.tsx';

/**
 * A small dropdown (a "⋯" menu, a colour picker…) that closes on Escape, a click elsewhere, or
 * scrolling. The list floats above the whole page (rendered at the end of <body>), placed next to
 * its button and flipped upwards when there's no room below, so scrolling panels never cut it off.
 */
export function Menu({
  label,
  icon = <MoreIcon />,
  className = '',
  buttonClassName = 'nb-menu-button',
  title,
  align = 'right',
  children,
}: {
  label: string;
  icon?: ReactNode;
  className?: string;
  buttonClassName?: string;
  title?: string;
  /** Which edge of the button the list lines up with. */
  align?: 'left' | 'right';
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' });
  const wrap = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const inside = (n: EventTarget | null) => !!n && (wrap.current?.contains(n as Node) || list.current?.contains(n as Node));
    const onDown = (e: MouseEvent) => {
      if (!inside(e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (!inside(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  // Place the list once it's rendered (its size is known then).
  useLayoutEffect(() => {
    if (!open) return setStyle({ visibility: 'hidden' });
    const button = wrap.current?.getBoundingClientRect();
    const menu = list.current?.getBoundingClientRect();
    if (!button || !menu) return;
    const gap = 4;
    const below = window.innerHeight - button.bottom - gap;
    const top = below >= menu.height || button.top < menu.height ? button.bottom + gap : button.top - gap - menu.height;
    let left = align === 'right' ? button.right - menu.width : button.left;
    left = Math.max(8, Math.min(left, window.innerWidth - menu.width - 8));
    setStyle({ top: Math.max(8, top), left, visibility: 'visible' });
  }, [open, align]);

  return (
    <div className={`nb-menu ${className}`} ref={wrap}>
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
      {open &&
        createPortal(
          <div className={`nb-menu-list floating ${className}`} role="menu" ref={list} style={style}>
            {children(() => setOpen(false))}
          </div>,
          document.body,
        )}
    </div>
  );
}

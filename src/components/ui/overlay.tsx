/**
 * @fileoverview Backdrop for pop-up windows. Moves keyboard focus in, keeps it in, gives it back
 * on closing, and lets Escape press the window's own Close or Cancel button.
 */
import { useEffect, useRef, type HTMLAttributes } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

export function Overlay({ children, ...props }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const overlay = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    const heading = overlay.querySelector('h1, h2, h3, h4');
    if (heading?.textContent && !overlay.hasAttribute('aria-label')) overlay.setAttribute('aria-label', heading.textContent);
    if (!overlay.contains(document.activeElement)) {
      (overlay.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]), select, textarea') ?? overlay).focus();
    }
    const scroll = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      // With one window over another, only the top one answers.
      if ([...document.querySelectorAll('[data-overlay]')].at(-1) !== overlay) return;
      const controls = [...overlay.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (event.key === 'Escape') {
        controls
          .find((el) => /^(close|cancel|dismiss|not now)\b/i.test(el.getAttribute('aria-label') ?? el.textContent?.trim() ?? ''))
          ?.click();
      } else if (event.key === 'Tab' && controls.length > 0) {
        const edge = event.shiftKey ? controls[0] : controls.at(-1);
        const active = document.activeElement;
        if (active === edge || active === overlay || !overlay.contains(active)) {
          event.preventDefault();
          (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = scroll;
      opener?.focus?.();
    };
  }, []);

  return (
    <div {...props} ref={ref} role="dialog" aria-modal="true" tabIndex={-1} data-overlay="">
      {children}
    </div>
  );
}

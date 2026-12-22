import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';

const widths = { narrow: 'max-w-[560px] max-h-[86vh]', medium: 'max-w-[860px] max-h-[88vh]', wide: 'max-w-[1680px] h-[92vh]' };

/**
 * The centred dialog shell. Escape closes it without deciding anything. A click outside does too, unless something was
 * typed. A wide one lays out its own content and scrolls inside it.
 */
export function Modal({ eyebrow, title, onClose, children, footer, size = 'narrow', dirty = false }: { eyebrow: ReactNode; title: string; onClose: () => void; children: ReactNode; footer: ReactNode; size?: keyof typeof widths; dirty?: boolean }) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      opener?.focus();
    };
  }, []);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') return onClose();
    if (e.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex="0"]')].filter((el) => !el.matches(':disabled'));
    const first = items[0];
    const last = items.at(-1);
    if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-sm sm:p-lg bg-slate-900/55 backdrop-blur-xs animate-page-enter" onClick={dirty ? undefined : onClose} role="presentation">
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}
        className={`w-full ${widths[size]} bg-surface-raised text-on-surface-raised border border-border-strong rounded-xl shadow-2xl ring-1 ring-slate-900/10 overflow-hidden flex flex-col outline-none`}>
        <header className="bg-surface-sunken border-b border-border px-lg sm:px-xl py-md flex items-center justify-between gap-md shrink-0">
          <div className="min-w-0">
            <span className="font-mono text-mono text-accent tabular-nums">{eyebrow}</span>
            <h2 id={titleId} className="font-h2 text-h2 text-foreground mt-xs break-words">{title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close dialog" className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-surface hover:bg-border text-foreground-muted hover:text-foreground border border-border transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        {size === 'wide' ? <div className="flex-1 min-h-0">{children}</div> : <div className="px-lg sm:px-xl py-lg overflow-y-auto flex flex-col gap-md">{children}</div>}
        <footer className="bg-surface-sunken/60 border-t border-border px-lg sm:px-xl py-md flex flex-wrap items-center justify-between gap-sm shrink-0">{footer}</footer>
      </div>
    </div>
  );
}

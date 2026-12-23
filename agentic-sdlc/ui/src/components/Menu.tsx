import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { button } from './ui.ts';

export interface MenuItem { label: string; icon: string; onSelect: () => void; disabled?: boolean; danger?: boolean }

/** Actions that are needed now and then, behind one button. Arrow keys move, Escape closes. */
export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const entries = () => [...(box.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
  useEffect(() => {
    if (!open) return;
    entries()[0]?.focus();
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const close = () => { setOpen(false); opener.current?.focus(); };
  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') { e.stopPropagation(); return close(); }
    if (e.key === 'Tab') return setOpen(false);
    const list = entries();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? (at + 1) % list.length : e.key === 'ArrowUp' ? (at - 1 + list.length) % list.length : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    list[to]?.focus();
  }
  return (
    <div ref={box} className="relative" onKeyDown={onKeyDown}>
      <button ref={opener} type="button" className={button.secondary} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}<ChevronDown size={14} aria-hidden="true" className={`transition-transform duration-state-change ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="menu" aria-label={label} className="absolute left-0 sm:left-auto sm:right-0 top-full mt-xs z-40 min-w-52 rounded-lg border border-border-strong bg-surface-raised p-xs shadow-lg flex flex-col">
          {items.map((item) => (
            <button key={item.label} type="button" role="menuitem" tabIndex={-1} disabled={item.disabled} onClick={() => { close(); item.onSelect(); }}
              className={`flex items-center gap-sm rounded-md px-md py-sm font-body text-body-sm text-left cursor-pointer enabled:hover:bg-surface-sunken focus:bg-surface-sunken disabled:opacity-50 disabled:cursor-not-allowed ${item.danger ? 'text-on-danger-muted' : 'text-foreground'}`}>
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">{item.icon}</span>{item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

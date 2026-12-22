import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface SelectOption { value: string; label: string; hint?: string }

/**
 * The one drop-down control. The button keeps the focus while the list is open, so it works from the keyboard
 * and inside a dialog. Give it a visible <label htmlFor={id}>.
 */
export function Select({ id, value, options, onChange, disabled = false, className = '' }: { id: string; value: string; options: SelectOption[]; onChange: (value: string) => void; disabled?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  /** The option the mouse or the arrow keys are on. -1 until one of them moves: opening highlights nothing. */
  const [active, setActive] = useState(-1);
  const [place, setPlace] = useState<{ left: number; width: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const chosen = options.findIndex((o) => o.value === value);

  function show() {
    if (disabled) return;
    setActive(-1);
    setOpen(true);
  }
  function choose(index: number) {
    const option = options[index];
    setOpen(false);
    if (option && option.value !== value) onChange(option.value);
  }

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const box = button.current.getBoundingClientRect();
    const below = window.innerHeight - box.bottom - 12;
    const above = box.top - 12;
    const up = below < 200 && above > below;
    setPlace({ left: box.left, width: box.width, maxHeight: Math.max(120, Math.min(320, up ? above : below)), ...(up ? { bottom: window.innerHeight - box.top + 4 } : { top: box.bottom + 4 }) });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    // The list is placed once. Moving the page under it closes it.
    const close = (e: Event) => { if (!(e.target instanceof Node && list.current?.contains(e.target))) setOpen(false); };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [open]);
  useEffect(() => { if (open) list.current?.children[active < 0 ? chosen : active]?.scrollIntoView?.({ block: 'nearest' }); }, [open, active]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(); }
      return;
    }
    const move = (to: number) => { e.preventDefault(); setActive(Math.min(options.length - 1, Math.max(0, to))); };
    const from = active < 0 ? chosen : active;
    if (e.key === 'ArrowDown') move(from + 1);
    else if (e.key === 'ArrowUp') move(from - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(options.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(from); }
    else if (e.key === 'Tab') setOpen(false);
    else if (e.key === 'Escape') {
      // Only the list closes, not the dialog around it.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + e.key.toLowerCase(), at: now };
      const hit = options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text));
      if (hit >= 0) setActive(hit);
    }
  }

  return (
    <div className={`relative ${className}`}>
      <button ref={button} id={id} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-list`} aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined} disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={onKeyDown} onBlur={() => setOpen(false)}
        className={`w-full min-h-10 flex items-center justify-between gap-sm rounded-md border bg-surface pl-md pr-sm py-sm text-left font-body text-body-sm text-foreground cursor-pointer transition-colors duration-state-change disabled:opacity-50 disabled:cursor-not-allowed ${open ? 'border-foreground-subtle' : 'border-border-strong hover:border-foreground-subtle'}`}>
        <span className="truncate">{options[chosen]?.label ?? 'Choose…'}</span>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-foreground-muted transition-transform duration-state-change ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-labelledby={id} onMouseDown={(e) => e.preventDefault()} onMouseLeave={() => setActive(-1)} style={place ?? { visibility: 'hidden' }}
          className="fixed z-[60] overflow-y-auto rounded-lg border border-border-strong bg-surface-raised p-xs shadow-lg">
          {options.map((o, i) => (
            <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={o.value === value} onMouseEnter={() => setActive(i)} onClick={() => choose(i)}
              className={`flex items-start justify-between gap-sm rounded-md px-md py-sm font-body text-body-sm cursor-pointer ${i === active ? 'bg-primary-muted text-on-primary-muted' : 'text-foreground'}`}>
              <span className="min-w-0">
                <span className={`block break-words ${o.value === value ? 'font-semibold' : ''}`}>{o.label}</span>
                {o.hint && <span className="block text-foreground-muted">{o.hint}</span>}
              </span>
              {o.value === value && <Check size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

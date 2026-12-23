import { useRef, useState } from 'react';
import { button } from './ui.ts';

/** The one control for choosing a file: a button, the name of what was chosen, and a place to drop a file on. */
export function FilePicker({ label, hint, accept, disabled = false, onFile }: { label: string; hint: string; accept: string; disabled?: boolean; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const take = (file: File | undefined) => {
    if (!file || disabled) return;
    setName(file.name);
    onFile(file);
  };
  return (
    <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); }}
      className={`flex items-center gap-md rounded-md border border-dashed p-md transition-colors duration-state-change ${over ? 'border-primary bg-primary-muted' : 'border-border-strong bg-surface-sunken'} ${disabled ? 'opacity-50' : ''}`}>
      <span className="material-symbols-outlined text-[22px] text-foreground-muted shrink-0" aria-hidden="true">{name ? 'description' : 'upload_file'}</span>
      <span className="flex-1 min-w-0">
        <span className="block font-label text-label text-foreground break-all">{name ?? label}</span>
        <span className="block font-body text-body-sm text-foreground-muted">{name ? 'Chosen. Drop another file here to replace it.' : hint}</span>
      </span>
      <button type="button" className={button.secondary} disabled={disabled} onClick={() => input.current?.click()}>{name ? 'Choose another' : 'Choose file'}</button>
      <input ref={input} type="file" hidden aria-label={label} accept={accept} disabled={disabled} onChange={(e) => { take(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}

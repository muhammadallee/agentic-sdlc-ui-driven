import { useState, type ReactNode } from 'react';
import { save } from '../download.ts';
import { Markdown } from '../markdown.tsx';
import type { ArtifactVersion } from '../types.ts';
import { useArtifact } from '../useArtifact.ts';
import { DocumentDiff } from './DocumentDiff.tsx';
import { Modal } from './Modal.tsx';
import { button, note, phaseLabels } from './ui.ts';

const views = [['formatted', 'Formatted'], ['raw', 'Raw']] as const;

/** One artifact in full: set for reading, or the file exactly as it is. */
export function ArtifactDialog({ iterationId, version, previous = null, actions, onClose }: { iterationId: string; version: ArtifactVersion; previous?: number | null; actions?: ReactNode; onClose: () => void }) {
  const [view, setView] = useState<'formatted' | 'raw'>('formatted');
  const [comparing, setComparing] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const now = useArtifact(iterationId, version.phase, version.generation);
  const before = useArtifact(iterationId, version.phase, comparing ? previous : null);
  const content = now.kind === 'ready' ? now.content : null;
  const show = (next: typeof view) => { setView(next); setComparing(false); };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content ?? '');
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  };
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = view === 'raw' ? 'formatted' : 'raw';
    show(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-view="${next}"]`)?.focus();
  }
  const footer = (
    <>
      <div className="flex flex-wrap items-center gap-sm">
        <button type="button" className={button.secondary} disabled={content === null} onClick={() => void copy()}><span className="material-symbols-outlined text-[16px]" aria-hidden="true">content_copy</span>Copy</button>
        <button type="button" className={button.secondary} disabled={content === null} onClick={() => save(`${iterationId}-${version.phase.replaceAll('_', '-')}-v${version.generation}.md`, new Blob([content ?? ''], { type: 'text/markdown' }))}><span className="material-symbols-outlined text-[16px]" aria-hidden="true">download</span>Download</button>
        {previous !== null && <button type="button" className={button.secondary} aria-pressed={comparing} onClick={() => setComparing(!comparing)}>{comparing ? 'Show the artifact' : `Compare with version ${previous}`}</button>}
        <span role="status" className={note}>{copied === 'yes' ? 'Copied as raw text.' : copied === 'no' ? 'The browser did not allow copying. Use Download, or select the raw text.' : ''}</span>
      </div>
      <div className="flex flex-wrap items-center gap-sm">{actions}<button type="button" className={button.primary} onClick={onClose}>Close</button></div>
    </>
  );
  return (
    <Modal size="wide" eyebrow={`${iterationId}, version ${version.generation}`} title={phaseLabels[version.phase] ?? version.phase} onClose={onClose} footer={footer} error={now.kind === 'failed' ? `This version could not be loaded: ${now.message}` : null}>
      <div className="h-full flex flex-col">
        <div role="tablist" aria-label="How to show it" onKeyDown={onKeyDown} className="flex gap-xs px-lg sm:px-xl pt-sm border-b border-border shrink-0">
          {views.map(([id, label]) => (
            <button key={id} type="button" role="tab" id={`view-${id}`} data-view={id} aria-selected={view === id} aria-controls="artifact-view" tabIndex={view === id ? 0 : -1} onClick={() => show(id)}
              className={`font-label text-label px-md py-sm -mb-px border-b-2 cursor-pointer ${view === id ? 'border-primary text-foreground font-semibold' : 'border-transparent text-foreground-muted hover:text-foreground'}`}>{label}</button>
          ))}
        </div>
        <div id="artifact-view" role="tabpanel" aria-labelledby={`view-${view}`} tabIndex={0} className="flex-1 min-h-0 overflow-auto px-lg sm:px-xl py-lg -outline-offset-2">
          {now.kind === 'loading' && <p className={note}>Loading…</p>}
          {content !== null && (comparing
            ? before.kind === 'ready' ? <><h3 className="font-label text-label text-foreground mb-sm">Changes from version {previous}</h3><DocumentDiff before={before.content} after={content} /></>
              : <p className={note}>{before.kind === 'failed' ? `Version ${previous} could not be loaded: ${before.message}` : 'Loading…'}</p>
            : view === 'raw' ? <pre data-testid="raw" className="font-mono text-mono text-foreground whitespace-pre-wrap break-words">{content}</pre>
              : <div className="max-w-[1000px]"><Markdown text={content} /></div>)}
        </div>
      </div>
    </Modal>
  );
}

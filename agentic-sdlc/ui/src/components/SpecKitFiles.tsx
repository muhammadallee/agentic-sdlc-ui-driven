import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.ts';
import { save } from '../download.ts';
import { Markdown } from '../markdown.tsx';
import type { Iteration, SpecKitFile } from '../types.ts';
import { Modal } from './Modal.tsx';
import { button, note } from './ui.ts';

/** Its name, and for a contract also which one, since there can be several. */
export const tabNameOf = (f: SpecKitFile) => (f.kind === 'contract' ? `${nameOf(f)} ${f.file.split('/').at(-1) ?? ''}` : nameOf(f));
const NAMES: Record<string, string> = { spec: 'Specification', plan: 'Plan', tasks: 'Tasks', checklist: 'Requirements checklist', research: 'Research', 'data-model': 'Data model', contract: 'Contract', quickstart: 'Quickstart' };
const nameOf = (f: SpecKitFile) => NAMES[f.kind] ?? f.kind;

export function SpecKitContent({ file, content }: { file: string; content: string }) {
  return file.endsWith('.md') ? <Markdown text={content} /> : <pre className="font-mono text-mono text-foreground whitespace-pre-wrap break-words">{content}</pre>;
}

function FileDialog({ iterationId, file, onClose }: { iterationId: string; file: SpecKitFile; onClose: () => void }) {
  const [content, setContent] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    api.specKitFile(iterationId, file.id).then(
      (r) => { if (current) setContent(r.content); },
      (e: Error) => { if (current) setFailure(e.message); },
    );
    return () => { current = false; };
  }, [iterationId, file.id]);
  const footer = (
    <>
      <button type="button" className={button.secondary} disabled={content === null} onClick={() => save(`${iterationId}-${file.file.replaceAll('/', '-')}`, new Blob([content ?? ''], { type: 'text/plain' }))}>Download</button>
      <button type="button" className={button.primary} onClick={onClose}>Close</button>
    </>
  );
  return (
    <Modal size="wide" eyebrow={`${iterationId}, ${file.file}`} title={nameOf(file)} onClose={onClose} footer={footer} error={failure && `This file could not be loaded: ${failure}`}>
      <div tabIndex={0} role="region" aria-label={file.file} className="h-full overflow-auto px-lg sm:px-xl py-lg -outline-offset-2">
        {content === null ? !failure && <p className={note}>Loading…</p>
          : <div className={file.file.endsWith('.md') ? 'max-w-[1000px]' : ''}><SpecKitContent file={file.file} content={content} /></div>}
      </div>
    </Modal>
  );
}

/** What Spec Kit wrote, file by file. The stages show the parts a person decides about. */
export function SpecKitFiles({ iteration }: { iteration: Pick<Iteration, 'id' | 'mode' | 'revision'> }) {
  const [files, setFiles] = useState<SpecKitFile[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [open, setOpen] = useState<SpecKitFile | null>(null);
  const live = iteration.mode === 'live';
  useEffect(() => {
    if (!live) return;
    let current = true;
    api.specKitFiles(iteration.id).then(
      (list) => { if (current) { setFiles(list); setFailure(null); } },
      (e: Error) => { if (current) setFailure(e.message); },
    );
    return () => { current = false; };
  }, [iteration.id, iteration.revision, live]);
  return (
    <section aria-label="Spec Kit files">
      <h2 className="px-lg py-sm bg-surface-sunken border-b border-border font-label text-label text-foreground-muted">Spec Kit files</h2>
      {!live ? <p className={`${note} px-lg py-md`}>A practice run does not use Spec Kit. In a live run its files are listed here.</p>
        : failure ? <p role="alert" className="px-lg py-md font-body text-body-sm text-on-danger-muted">They could not be loaded: {failure}</p>
          : !files ? <p className={`${note} px-lg py-md`}>Loading…</p>
            : files.length === 0 ? <p className={`${note} px-lg py-md`}>None yet. The first one is written with the specification.</p>
              : (
                <ul className="divide-y divide-border">
                  {files.map((f) => (
                    <li key={f.id}>
                      <button type="button" onClick={() => setOpen(f)} className="w-full px-lg py-sm text-left cursor-pointer -outline-offset-2 hover:bg-surface-sunken">
                        <span className="block font-body text-body text-foreground">{nameOf(f)}</span>
                        <span className="block font-mono text-mono text-foreground-muted break-all">{f.file}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
      {/* Outside the list: that stays in place while scrolling, and what is in it is drawn below the top bar. */}
      {open && createPortal(<FileDialog key={open.id} iterationId={iteration.id} file={open} onClose={() => setOpen(null)} />, document.body)}
    </section>
  );
}

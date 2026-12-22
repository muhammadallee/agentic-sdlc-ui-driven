import { useState } from 'react';
import type { Iteration } from '../types.ts';
import { Modal } from './Modal.tsx';
import { button, note } from './ui.ts';

/** Imports an iteration from a package. It brings its own workspace, so nothing has to exist first. */
export function ImportDialog({ onClose, onImport }: { onClose: () => void; onImport: (file: File) => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal eyebrow="Package" title="Import a package" onClose={onClose} dirty={busy} footer={(
      <>
        <button type="button" className={button.secondary} onClick={onClose}>Close</button>
        <button type="button" className={button.primary} disabled={!file || busy} onClick={() => { if (file) { setBusy(true); void onImport(file).finally(() => setBusy(false)); } }}>{busy ? 'Importing…' : 'Import'}</button>
      </>
    )}>
      <p className="font-body text-body text-foreground">Choose the zip that Export package saved. It brings the workspace, the documents, the code and the state, and the iteration goes on from there. You do not need to create anything first.</p>
      <label className="flex flex-col gap-xs font-label text-label text-foreground">
        Package file
        <input type="file" accept=".zip,application/zip,.json,application/json" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="font-body text-body-sm max-w-full rounded-md border border-dashed border-border-strong bg-surface-sunken p-md cursor-pointer file:mr-md file:cursor-pointer file:rounded-md file:border file:border-solid file:border-border-strong file:bg-surface file:px-md file:py-sm file:font-label file:text-label" />
      </label>
      <p className={note}>The package says which gates were approved, and importing it accepts those approvals. Only import one you exported yourself or got from someone you trust.</p>
    </Modal>
  );
}

export function CancelDialog({ iteration, onClose, onConfirm }: { iteration: Iteration; onClose: () => void; onConfirm: (exportFirst: boolean) => Promise<void> }) {
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <Modal eyebrow={iteration.id} title="Cancel this iteration?" onClose={onClose} dirty={busy} footer={(
      <>
        <button type="button" className={button.secondary} onClick={onClose}>Keep working on it</button>
        <button type="button" className={button.danger} disabled={busy} onClick={() => { setBusy(true); void onConfirm(keep).finally(() => setBusy(false)); }}>{busy ? (keep ? 'Exporting and canceling…' : 'Canceling…') : keep ? 'Export and cancel' : 'Cancel iteration'}</button>
      </>
    )}>
      <p className="font-body text-body text-foreground">Work on <strong className="font-semibold">{iteration.title}</strong> stops, including an agent that is running now. A canceled iteration cannot be resumed.</p>
      <label className="flex items-start gap-sm font-body text-body text-foreground cursor-pointer">
        <input type="checkbox" className="mt-1 accent-primary" checked={keep} disabled={busy} onChange={(e) => setKeep(e.target.checked)} />
        <span>Export the package first<span className={`block ${note}`}>Import it again later to go on from exactly this point. If the export fails, nothing is canceled.</span></span>
      </label>
      {iteration.mode === 'live' && <p className={note}>To go on with it on another computer, close this and use Hand off to another computer in Details. It passes on the right to write to the repositories too.</p>}
    </Modal>
  );
}

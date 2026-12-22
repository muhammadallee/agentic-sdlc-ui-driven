import { useState } from 'react';
import { api, createSubmissionKeys } from '../api.ts';
import type { Workspace } from '../types.ts';
import { slugOf } from './GitLabPanel.tsx';
import { Modal } from './Modal.tsx';
import { button, field, note } from './ui.ts';

/** A workspace needs only a name. GitLab and the database are added on its page, when they are needed. */
export function NewWorkspaceDialog({ onCreated, onClose }: { onCreated: (workspace: Workspace) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyFor] = useState(createSubmissionKeys);
  const slug = slugOf(name);
  function create() {
    if (!name.trim()) return setError('Give the workspace a name.');
    setBusy(true);
    setError(null);
    api.createWorkspace(name.trim(), keyFor({ name: name.trim() })).then(onCreated, (e: Error) => { setError(e.message); setBusy(false); });
  }
  const footer = (
    <>
      <button type="button" className={button.secondary} onClick={onClose}>Cancel</button>
      <button type="submit" form="new-workspace" className={button.primary} disabled={busy}>Create workspace</button>
    </>
  );
  return (
    <Modal eyebrow="One per product" title="New workspace" dirty={name.trim() !== ''} onClose={onClose} footer={footer}>
      <form id="new-workspace" className="flex flex-col gap-md" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <label className="flex flex-col gap-xs font-label text-label text-foreground">
          Workspace name
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="The product you are building, such as Bookmarks" />
        </label>
        <p className={note}>
          {slug ? <>When you set up GitLab, its projects are called <span className="font-mono">agentic-sdlc</span>, <span className="font-mono">{slug}-web</span> and <span className="font-mono">{slug}-api</span>. You can change the names then. </> : 'A workspace holds the iterations of one product, its GitLab projects and its database schema. '}
          Nothing is created in GitLab now.
        </p>
        {error && <p role="alert" className="font-label text-label text-on-danger-muted">{error}</p>}
      </form>
    </Modal>
  );
}

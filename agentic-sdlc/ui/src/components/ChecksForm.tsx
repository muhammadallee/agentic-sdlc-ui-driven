import { useId, useState } from 'react';
import { api } from '../api.ts';
import { parseCommands, showCommands } from '../commands.ts';
import type { ChecksInput, ChecksView, Role } from '../types.ts';
import { FormError } from './FormError.tsx';
import { Select } from './Select.tsx';
import { button, field, note } from './ui.ts';

const names = { backend: 'backend', frontend: 'frontend' };

/** How one repository is installed and checked, and where. Nothing runs when it is saved. */
export function ChecksForm({ workspaceId, view, role, onSaved, onClose }: { workspaceId: string; view: ChecksView; role: Role; onSaved: (views: ChecksView[]) => void; onClose: () => void }) {
  const start = view.answer ?? view.proposal;
  const [install, setInstall] = useState(showCommands(start.install));
  const [checks, setChecks] = useState(showCommands(start.checks));
  // Only an owner may choose this computer, so nobody else starts there.
  const [place, setPlace] = useState<string>(start.place.kind === 'this_computer' && role !== 'owner' ? 'container' : start.place.kind);
  const [image, setImage] = useState(start.place.kind === 'container' ? start.place.image : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const placeId = useId();
  const runtime = start.place.kind === 'container' ? start.place.runtime : 'docker';
  const save = () => {
    let input: ChecksInput;
    try {
      input = { install: parseCommands(install), checks: parseCommands(checks), place: place === 'container' ? { kind: 'container', image: image.trim(), runtime } : { kind: 'this_computer' } };
    } catch (e) {
      return setError((e as Error).message);
    }
    if (input.checks.length === 0) return setError('Enter at least one command that checks the code.');
    if (input.place.kind === 'container' && !input.place.image) return setError('Enter the container image.');
    setBusy(true);
    setError(null);
    api.setChecks(workspaceId, view.role, input).then(onSaved, (e: Error) => { setError(e.message); setBusy(false); });
  };
  return (
    <form aria-label={`Checks of the ${names[view.role]}`} className="flex flex-col gap-md" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <FormError>{error}</FormError>
      {!view.answer && <p className={note}>This is a suggestion from {view.remote ? 'what is known about the repository' : 'the starter code'}. Correct it where it is wrong.</p>}
      <label className="flex flex-col gap-xs font-label text-label text-foreground">Install commands
        <textarea className={`${field} font-mono`} rows={2} value={install} disabled={busy} spellCheck={false} onChange={(e) => setInstall(e.target.value)} />
        <span className={note}>One per line. Leave it empty if the checks download what they need.</span>
      </label>
      <label className="flex flex-col gap-xs font-label text-label text-foreground">Check commands
        <textarea className={`${field} font-mono`} rows={4} required value={checks} disabled={busy} spellCheck={false} onChange={(e) => setChecks(e.target.value)} />
        <span className={note}>One per line. All of them have to pass before the work can be approved.</span>
      </label>
      <div className="flex flex-col gap-xs">
        <label htmlFor={placeId} className="font-label text-label text-foreground">Where they run</label>
        <Select id={placeId} value={place} disabled={busy} onChange={setPlace} options={[{ value: 'container', label: 'In a container' }, ...(role === 'owner' ? [{ value: 'this_computer', label: 'Directly on this computer' }] : [])]} />
        {place === 'this_computer'
          ? <p className="bg-warning-muted text-on-warning-muted rounded-md p-md font-body text-body-sm">The commands run code that agents wrote, with your rights on this computer. Choose this only if a container is not possible, for example because the tests start containers themselves.</p>
          : <p className={note}>The code is kept apart from this computer. Only the installation can use the network.</p>}
      </div>
      {place === 'container' && (
        <label className="flex flex-col gap-xs font-label text-label text-foreground">Container image
          <input className={`${field} font-mono`} value={image} disabled={busy} placeholder="For example node:22-bookworm" onChange={(e) => setImage(e.target.value)} />
          <span className={note}>If it is not on this computer yet, it is downloaded when the checks first run.</span>
        </label>
      )}
      <div className="flex flex-wrap gap-sm">
        <button type="submit" className={button.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className={button.secondary} disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

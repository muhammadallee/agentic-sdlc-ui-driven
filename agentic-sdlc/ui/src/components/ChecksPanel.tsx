import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { showCommands } from '../commands.ts';
import type { ChecksView, Role } from '../types.ts';
import { ChecksForm } from './ChecksForm.tsx';
import { FormError } from './FormError.tsx';
import { button, card, note, sunken } from './ui.ts';

const names = { backend: 'Backend', frontend: 'Frontend' };

/** The checks of each repository of a workspace. A live iteration asks for them before its build. */
export function ChecksPanel({ workspaceId, role }: { workspaceId: string; role: Role }) {
  const [views, setViews] = useState<ChecksView[] | null>(null);
  const [editing, setEditing] = useState<ChecksView['role'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    api.checks(workspaceId).then((v) => { if (current) setViews(v); }, (e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [workspaceId]);
  const may = role === 'owner' || role === 'operator';
  return (
    <section aria-label="Checks" className={`${card} flex flex-col gap-md`}>
      <div>
        <h3 className="font-h3 text-h3 text-foreground">Checks</h3>
        <p className={note}>The commands that decide whether finished code works. A live iteration asks for them before its build, if they are not set.</p>
      </div>
      <FormError>{error}</FormError>
      {views?.map((v) => (editing === v.role ? (
        <div key={v.role} className={sunken}><ChecksForm workspaceId={workspaceId} view={v} role={role} onSaved={(next) => { setViews(next); setEditing(null); }} onClose={() => setEditing(null)} /></div>
      ) : (
        <div key={v.role} className={`${sunken} flex flex-wrap items-start justify-between gap-sm`}>
          <div className="min-w-0 flex flex-col gap-xs">
            <span className="font-label text-label text-foreground">{names[v.role]}</span>
            {v.answer ? (
              <>
                <pre className="font-mono text-mono text-foreground whitespace-pre-wrap break-all">{showCommands([...v.answer.install, ...v.answer.checks])}</pre>
                <span className={`${note} break-all`}>{v.answer.place.kind === 'container' ? `In a container, ${v.answer.place.image}` : 'Directly on this computer'}{v.decided_by === 'file' && '. Taken from the configuration file'}</span>
              </>
            ) : <span className={note}>Not set yet.</span>}
          </div>
          {may && <button type="button" className={button.secondary} aria-label={`${v.answer ? 'Change' : 'Set'} the ${v.role} checks`} onClick={() => setEditing(v.role)}>{v.answer ? 'Change' : 'Set'}</button>}
        </div>
      )))}
    </section>
  );
}

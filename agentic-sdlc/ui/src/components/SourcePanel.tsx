import { useEffect, useId, useState } from 'react';
import { api } from '../api.ts';
import type { Role, Source, SourceReport, Sources } from '../types.ts';
import { FormError } from './FormError.tsx';
import { Select } from './Select.tsx';
import { button, field, note, sunken } from './ui.ts';

const parts = [{ value: '', label: 'Decide from the files' }, { value: 'backend', label: 'Backend' }, { value: 'frontend', label: 'Frontend' }];
/** The panel can be open twice, on the page and in a dialog over it. Both follow a change. */
const CHANGED = 'source-linked';
const names = { backend: 'Backend', frontend: 'Frontend' };

/** Existing source of a product: the folder of a clone from GitLab. The folder is read and never changed. */
export function SourcePanel({ workspaceId, role, folded = false, onSources }: { /** Shows a button first, where existing source is the exception. */ folded?: boolean; workspaceId: string; role: Role; onSources?: (sources: Sources) => void }) {
  const [sources, setSources] = useState<Sources | null>(null);
  const [report, setReport] = useState<SourceReport | null>(null);
  const [adding, setAdding] = useState(false);
  const [path, setPath] = useState('');
  const [part, setPart] = useState('');
  const [base, setBase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const partId = useId();
  const may = role === 'owner' || role === 'operator';
  const take = (next: Sources) => { setSources(next); onSources?.(next); };
  useEffect(() => {
    let current = true;
    setSources(null);
    setReport(null);
    setError(null);
    api.sources(workspaceId).then((s) => { if (current) take(s); }, (e: Error) => { if (current) setError(e.message); });
    const changed = (e: Event) => {
      const detail = (e as CustomEvent<{ workspaceId: string; sources: Sources }>).detail;
      if (detail.workspaceId === workspaceId) setSources(detail.sources);
    };
    window.addEventListener(CHANGED, changed);
    return () => { current = false; window.removeEventListener(CHANGED, changed); };
  }, [workspaceId]);
  const link = () => {
    if (!path.trim()) return setError('Enter the folder of the clone.');
    setBusy(true);
    setError(null);
    api.linkSource(workspaceId, { path: path.trim(), ...(part ? { role: part as Source['role'] } : {}), ...(base.trim() ? { base: base.trim() } : {}) }).then(
      (found) => { const next = { ...sources, [found.role]: found }; setReport(found); take(next); setAdding(false); setPath(''); setPart(''); setBase(''); window.dispatchEvent(new CustomEvent(CHANGED, { detail: { workspaceId, sources: next } })); },
      (e: Error) => setError(e.message),
    ).finally(() => setBusy(false));
  };
  const linked = Object.values(sources ?? {}).filter((s) => s !== undefined);
  const editing = may && sources !== null && (adding || (linked.length === 0 && !folded));
  return (
    <div className="flex flex-col gap-md">
      <FormError>{error}</FormError>
      {linked.map((s) => (
        <div key={s.role} className={`${sunken} flex flex-col gap-xs`}>
          <span className="font-label text-label text-foreground">{names[s.role]}: <span className="font-mono break-all">{s.path}</span></span>
          <span className={`${note} break-all`}>Branch {s.base} of {s.remote}</span>
          <span className={note}>{s.files} files{s.languages.length > 0 && `, mostly ${s.languages.join(', ')}`}{s.build.length > 0 && `. Build files: ${s.build.join(', ')}`}</span>
        </div>
      ))}
      {report?.warnings.map((w) => <p key={w} className="bg-warning-muted text-on-warning-muted rounded-md p-md font-body text-body-sm">{w}</p>)}
      {editing && (
        <div role="group" aria-label="Existing source" className="flex flex-col gap-md">
          <label className="flex flex-col gap-xs font-label text-label text-foreground">Folder of the existing source
            <input className={`${field} font-mono`} value={path} disabled={busy} placeholder="For example D:\work\shop-api" onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); link(); } }} />
            <span className={note}>The folder on this computer that you cloned from GitLab. It is only read. The work happens on a separate copy of the same project. A project belongs to one workspace.</span>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
            <div className="flex flex-col gap-xs">
              <label htmlFor={partId} className="font-label text-label text-foreground">What it is</label>
              <Select id={partId} value={part} disabled={busy} onChange={setPart} options={parts} />
            </div>
            <label className="flex flex-col gap-xs font-label text-label text-foreground">Branch to start from
              <input className={field} value={base} disabled={busy} placeholder="The default branch" onChange={(e) => setBase(e.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap gap-sm">
            <button type="button" className={button.secondary} disabled={busy} onClick={link}>{busy ? 'Reading the folder…' : 'Use this source'}</button>
            {(linked.length > 0 || folded) && <button type="button" className={button.secondary} disabled={busy} onClick={() => { setAdding(false); setError(null); }}>Cancel</button>}
          </div>
        </div>
      )}
      {may && sources && !editing && <div><button type="button" className={button.secondary} onClick={() => setAdding(true)}>{linked.length > 0 ? 'Add or change a source' : 'Point to existing source'}</button></div>}
      {!may && linked.length === 0 && sources && <p className={note}>No existing source is set for this workspace.</p>}
    </div>
  );
}

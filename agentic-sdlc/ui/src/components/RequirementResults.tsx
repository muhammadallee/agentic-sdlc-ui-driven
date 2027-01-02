import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { RequirementResults as Results, ResultValue } from '../types.ts';
import { Select } from './Select.tsx';
import { button, field, note, sunken } from './ui.ts';

const LOOK: Record<ResultValue, { label: string; icon: string; tone: string }> = {
  failed: { label: 'Failed', icon: 'cancel', tone: 'bg-danger-muted text-on-danger-muted' },
  unknown: { label: 'Not known', icon: 'help', tone: 'bg-warning-muted text-on-warning-muted' },
  shown: { label: 'Shown', icon: 'check_circle', tone: 'bg-success-muted text-on-success-muted' },
};
/** What needs attention comes first. */
const ORDER: ResultValue[] = ['failed', 'unknown', 'shown'];

/** How many requirements are not shown, as the last sentence before a person approves. Empty when nothing was recorded. */
export function openResults(results: Results | null): string {
  if (!results?.recorded || results.current.length === 0) return '';
  const count = (value: ResultValue) => results.current.filter((r) => r.value === value).length;
  const failed = count('failed');
  const unknown = count('unknown');
  const requirements = (n: number) => `${n} ${n === 1 ? 'requirement' : 'requirements'}`;
  if (failed === 0 && unknown === 0) return 'Every requirement is shown.';
  if (failed === 0) return `${requirements(unknown)} ${unknown === 1 ? 'is' : 'are'} not known.`;
  return `${requirements(failed)} failed${unknown > 0 ? ` and ${unknown} ${unknown === 1 ? 'is' : 'are'} not known` : ''}.`;
}

interface Props {
  results: Results | null;
  failure: string | null;
  canDecide: boolean;
  /** Keeps a person's own judgement. Rejects with the reason when it was refused. */
  onSet: (result: { requirement_id: string; value: ResultValue; note: string }) => Promise<void>;
}

/** Each requirement with its result and why: failed first, then not known, then shown. */
export function RequirementResults({ results, failure, canDecide, onSet }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  if (failure) return <p role="alert" className="font-body text-body-sm text-on-danger-muted">The results of the requirements could not be loaded: {failure}</p>;
  if (!results) return null;
  const rows = ORDER.flatMap((value) => results.current.filter((r) => r.value === value));
  return (
    <section aria-labelledby="results-heading" className="flex flex-col gap-sm">
      <h3 id="results-heading" className="font-h3 text-h3 text-foreground">Requirements</h3>
      {!results.recorded ? <p className={note}>Results were not recorded for this iteration.</p> : (
        <ul className="flex flex-col divide-y divide-border border border-border rounded-md">
          {rows.map((r) => {
            const look = LOOK[r.value];
            return (
              <li key={r.requirement_id} className="p-md flex flex-col gap-xs">
                <div className="flex flex-wrap items-start justify-between gap-sm">
                  <p className="font-body text-body text-foreground min-w-0 break-words"><span className="font-mono text-mono">{r.requirement_id}</span> {r.text}</p>
                  <span className={`${look.tone} inline-flex items-center gap-xs rounded-full px-sm py-0.5 font-label text-label shrink-0`}>
                    <span className="material-symbols-outlined text-[14px]" aria-hidden="true">{look.icon}</span>{look.label}
                  </span>
                </div>
                <p className={note}>{r.set_by === 'engine' ? r.reason : `${r.set_by.actor_id} decided this: ${r.set_by.note}`}</p>
                <details>
                  <summary className="font-label text-label text-foreground-muted cursor-pointer">{r.checks.length === 0 ? 'What would be wrong' : r.checks.length === 1 ? '1 test' : `${r.checks.length} tests`}</summary>
                  <p className={`${note} mt-xs`}>Broken when: {r.broken_when}</p>
                  {r.checks.length > 0 && (
                    <ul className="flex flex-col gap-xs mt-xs">
                      {r.checks.map((c, i) => <li key={i} className="font-body text-body-sm text-foreground break-words">{c.passed ? 'Passed' : 'Failed'}: {c.name} <span className="font-mono text-mono text-foreground-muted break-all">{c.place}</span></li>)}
                    </ul>
                  )}
                </details>
                {canDecide && (editing === r.requirement_id
                  ? <Judgement id={r.requirement_id} onCancel={() => setEditing(null)} onSave={(value, text) => onSet({ requirement_id: r.requirement_id, value, note: text }).then(() => setEditing(null))} />
                  : <button type="button" className="self-start font-label text-label text-primary underline cursor-pointer" aria-label={`Decide ${r.requirement_id} yourself`} onClick={() => setEditing(r.requirement_id)}>Decide this yourself</button>)}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Judgement({ id, onSave, onCancel }: { id: string; onSave: (value: ResultValue, text: string) => Promise<void>; onCancel: () => void }) {
  const [value, setValue] = useState<ResultValue>('shown');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  function save() {
    if (!text.trim()) return setError('Say what you saw.');
    setBusy(true);
    onSave(value, text.trim()).catch((e: unknown) => { setBusy(false); setError(e instanceof Error ? e.message : String(e)); });
  }
  return (
    <div className={`${sunken} flex flex-col gap-sm`}>
      <div className="flex flex-col gap-xs">
        <label htmlFor={`result-${id}`} className="font-label text-label text-foreground">Your result for {id}</label>
        <Select id={`result-${id}`} value={value} onChange={(v) => setValue(v as ResultValue)} options={[...ORDER].reverse().map((v) => ({ value: v, label: LOOK[v].label }))} />
      </div>
      <label className="flex flex-col gap-xs font-label text-label text-foreground">What you saw
        <textarea className={field} rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {error && <p role="alert" className="font-body text-body-sm text-on-danger-muted">{error}</p>}
      <div className="flex gap-sm">
        <button type="button" className={button.primary} disabled={busy} onClick={save}>Save result</button>
        <button type="button" className={button.secondary} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/** Loads the results of the last review. `reload` asks again after a person changed one. */
export function useResults(iterationId: string, wanted: boolean): { results: Results | null; failure: string | null; reload: () => Promise<void> } {
  const [results, setResults] = useState<Results | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const reload = () => api.results(iterationId).then((r) => { setResults(r); setFailure(null); }, (e: Error) => setFailure(e.message));
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    api.results(iterationId).then((r) => { if (current) setResults(r); }, (e: Error) => { if (current) setFailure(e.message); });
    return () => { current = false; };
  }, [iterationId, wanted]);
  return { results, failure, reload };
}

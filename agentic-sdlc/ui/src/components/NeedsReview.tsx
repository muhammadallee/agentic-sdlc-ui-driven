import type { Builds, DataNeed, Iteration } from '../types.ts';
import { Select } from './Select.tsx';
import { button, note, sunken } from './ui.ts';

export interface Needs { builds: Builds; data: DataNeed }
export const needsOf = (scope: NonNullable<Iteration['scope']>): Needs => ({ builds: scope.builds, data: scope.builds === 'frontend' ? 'none' : scope.data?.need ?? 'new' });
export const sameNeeds = (a: Needs, b: Needs) => a.builds === b.builds && a.data === b.data;

const DATA: Record<DataNeed, string> = { none: 'Nothing is stored', new: 'New data', existing: 'Data that exists already' };

/** What the work needs, each with the requirement that causes it. A part of the review of the requirements. */
export function NeedsReview({ scope, canDecide, onChange }: { scope: NonNullable<Iteration['scope']>; canDecide: boolean; onChange: () => void }) {
  const builds = (role: 'backend' | 'frontend') => scope.builds === 'both' || scope.builds === role;
  const why = (role: 'backend' | 'frontend') => scope.because?.[role] ?? (scope.decided_by === 'person' ? '' : scope.reason);
  const rows = [
    ...(['backend', 'frontend'] as const).map((role) => ({ name: role === 'backend' ? 'Backend' : 'Frontend', needed: builds(role) ? 'Yes' : 'No', why: builds(role) ? why(role) : '' })),
    ...(builds('backend') && scope.data ? [{ name: 'Data', needed: DATA[scope.data.need], why: scope.data.because === scope.reason ? '' : scope.data.because }] : []),
  ];
  return (
    <section aria-labelledby="needs-review" className={`${sunken} flex flex-col gap-sm`}>
      <h4 id="needs-review" className="font-label text-label text-foreground-muted">What it needs</h4>
      <dl className="flex flex-col gap-sm">
        {rows.map((r) => (
          <div key={r.name}>
            <dt className="font-label text-label text-foreground">{r.name}: {r.needed.toLowerCase()}</dt>
            {r.why && <dd className="font-body text-body-sm text-foreground-muted break-words">{r.why}</dd>}
          </div>
        ))}
      </dl>
      {scope.decided_by === 'person' && <p className={`${note} break-words`}>Chosen by a person: {scope.reason}</p>}
      {builds('backend') && scope.data?.need === 'new' && <p className={note}>The tests use an Oracle that is thrown away afterwards, so nothing has to be set up for the build. Before this runs for real, a database administrator creates its schema.</p>}
      {canDecide && <button type="button" className={`${button.secondary} self-start`} onClick={onChange}>Change what it needs</button>}
    </section>
  );
}

/** Another answer. It goes back with a fix request, because the requirements have to be written for it. */
export function NeedsFields({ needs, onChange }: { needs: Needs; onChange: (needs: Needs) => void }) {
  const has = { backend: needs.builds !== 'frontend', frontend: needs.builds !== 'backend' };
  const set = (role: 'backend' | 'frontend', on: boolean) => {
    const next = { ...has, [role]: on };
    // One of them always stays.
    if (!next.backend && !next.frontend) next[role === 'backend' ? 'frontend' : 'backend'] = true;
    const builds = next.backend && next.frontend ? 'both' : next.backend ? 'backend' : 'frontend';
    onChange({ builds, data: builds === 'frontend' ? 'none' : needs.builds === 'frontend' ? 'new' : needs.data });
  };
  return (
    <fieldset className={`${sunken} flex flex-col gap-sm`}>
      <legend className="font-label text-label text-foreground">What it needs</legend>
      {(['backend', 'frontend'] as const).map((role) => (
        <label key={role} className="flex items-center gap-sm font-body text-body-sm text-foreground">
          <input type="checkbox" checked={has[role]} onChange={(e) => set(role, e.target.checked)} />{role === 'backend' ? 'A backend' : 'A frontend'}
        </label>
      ))}
      {has.backend && (
        <div className="flex flex-col gap-xs">
          <label htmlFor="needs-data" className="font-label text-label text-foreground">Data</label>
          <Select id="needs-data" value={needs.data} onChange={(v) => onChange({ ...needs, data: v as DataNeed })} options={(['none', 'new', 'existing'] as const).map((d) => ({ value: d, label: DATA[d] }))} />
        </div>
      )}
    </fieldset>
  );
}

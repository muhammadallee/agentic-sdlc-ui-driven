import { useState } from 'react';
import type { Option, Recommendation, Role, SelectionInput } from '../types.ts';
import { FormError } from './FormError.tsx';
import { button, card, field, note, sunken } from './ui.ts';

interface Props {
  /** It was approved with the requirements that no data is kept. */
  storesNothing?: boolean;
  recommendation: Recommendation;
  revision: number;
  role: Role;
  onSelect: (selection: SelectionInput, expectedRevision: number) => void;
}

function Choices({ name, legend, options, recommended, value, onChange }: { name: string; legend: string; options: Option[]; recommended: string; value: string; onChange: (id: string) => void }) {
  return (
    <fieldset className="flex flex-col gap-sm">
      <legend className="font-label text-label text-foreground-muted mb-sm">{legend}</legend>
      {options.map((o) => (
        <label key={o.id} className={`flex items-start gap-sm rounded-md p-md cursor-pointer border transition-colors duration-state-change ${value === o.id ? 'bg-primary-muted border-primary' : 'bg-surface-sunken border-border hover:border-border-strong'}`}>
          <input type="radio" name={name} className="mt-xs" checked={value === o.id} onChange={() => onChange(o.id)} aria-label={o.id === recommended ? `${o.label} (recommended)` : o.label} />
          <span className="flex flex-col">
            <span className="font-label text-label text-foreground">
              {o.label}
              {o.id === recommended && <span className="ml-sm bg-accent-muted text-on-accent-muted px-sm py-xs rounded-full">Recommended</span>}
            </span>
            <span className="font-body text-body-sm text-foreground-muted">{o.fits}. Trade-off: {o.tradeoff}.</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** What is recommended for each part, why, and what it costs. */
function Recommended({ rec, settled, existingSystem, storesNothing }: { rec: Recommendation; settled: boolean; existingSystem: boolean; storesNothing: boolean }) {
  const of = (options: Option[], id: string) => options.find((o) => o.id === id);
  const chosen = (rec.patterns?.recommended ?? []).flatMap((id) => of(rec.patterns?.options ?? [], id) ?? []);
  const parts = [
    ...(rec.backend ? [{ name: 'Backend', option: of(rec.backend.options, rec.backend.recommended), why: rec.backend.rationale }] : []),
    ...(rec.topology ? [{ name: settled || existingSystem ? 'Where the change goes' : 'Deployment', option: of(rec.topology.options, rec.topology.recommended), why: rec.topology.rationale }] : []),
    ...(rec.frontend ? [{ name: 'Frontend', option: of(rec.frontend.options, rec.frontend.recommended), why: rec.frontend.rationale }] : []),
    ...chosen.map((option) => ({ name: 'Pattern', option, why: `${option.fits}.` })),
  ];
  return (
    <div className={`${card} flex flex-col`}>
      <dl className="divide-y divide-border">
        {parts.map(({ name, option, why }) => (
          <div key={`${name} ${option?.id ?? ''}`} className="grid grid-cols-1 md:grid-cols-[11rem_1fr] gap-x-lg gap-y-xs py-md first:pt-0">
            <dt className="font-label text-label text-foreground-muted md:pt-xs">{name}</dt>
            <dd className="min-w-0 break-words">
              <span className="block font-h3 text-h3 text-foreground">{option?.label}</span>
              <span className="block font-body text-body-sm text-foreground mt-xs">{why}</span>
              {option && <span className="block font-body text-body-sm text-foreground-muted mt-xs">Drawback: {option.tradeoff}.</span>}
            </dd>
          </div>
        ))}
      </dl>
      {rec.backend && <p className={`${note} pt-md border-t border-border`}>{storesNothing ? 'Nothing is stored, as approved with the requirements.' : 'Data is kept in Oracle Database. This is fixed by policy.'}</p>}
    </div>
  );
}

export function ArchitectureSelection({ recommendation: rec, revision, role, storesNothing = false, onSelect }: Props) {
  const [seen] = useState(revision);
  const [backend, setBackend] = useState(rec.backend?.recommended ?? '');
  const [topology, setTopology] = useState(rec.topology?.recommended ?? '');
  const [patterns, setPatterns] = useState<string[]>(rec.patterns?.recommended ?? []);
  const [frontend, setFrontend] = useState(rec.frontend?.recommended ?? '');
  const [rationale, setRationale] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** The lists of everything else that is possible. Most people take what is recommended. */
  const [choosing, setChoosing] = useState(false);

  // A change to an existing system chooses between that system and a new service. Keeping it where it is needs no argument.
  const existingSystem = Boolean(rec.topology?.options.length === 2 && rec.topology.options.some((o) => o.id === 'existing'));
  const kept = topology === 'existing' && rec.topology?.recommended === 'microservices';
  const deviates = backend !== (rec.backend?.recommended ?? '') || (topology !== (rec.topology?.recommended ?? '') && !kept) || frontend !== (rec.frontend?.recommended ?? '')
    || [...patterns].sort().join() !== [...(rec.patterns?.recommended ?? [])].sort().join();
  const canDecide = role === 'owner' || role === 'approver';

  function confirm() {
    if (deviates && !rationale.trim()) return setError('Explain why this differs from the recommendation.');
    setError(null);
    onSelect({
      ...(rec.backend ? { backend: { organization: backend, topology, optional_patterns: patterns } } : {}),
      ...(rec.frontend ? { frontend: { organization: frontend } } : {}),
      ...(deviates ? { rationale: rationale.trim() } : {}),
    }, seen);
  }
  function back() {
    setBackend(rec.backend?.recommended ?? '');
    setTopology(rec.topology?.recommended ?? '');
    setPatterns(rec.patterns?.recommended ?? []);
    setFrontend(rec.frontend?.recommended ?? '');
    setRationale('');
    setError(null);
    setChoosing(false);
  }
  /** Decided about the service already: there is nothing left to choose. */
  const settled = rec.topology?.options.length === 1 ? rec.topology.options[0] : undefined;
  const deployment = rec.topology && (settled ? (
    <div className={`${card} flex flex-col gap-sm lg:col-span-2`}>
      <h3 className="font-h3 text-h3 text-foreground">Where the change goes</h3>
      <p className="font-body text-body-sm text-foreground">{settled.label}. <span className="text-foreground-muted">{rec.topology.rationale}</span></p>
    </div>
  ) : (
    <div className={`${card} flex flex-col gap-md ${existingSystem ? 'lg:col-span-2' : ''}`}>
      <h3 className="font-h3 text-h3 text-foreground">{existingSystem ? 'Where the change goes' : 'Deployment'}</h3>
      <p className="font-body text-body-sm text-foreground">{rec.topology.rationale}</p>
      <Choices name="topology" legend={existingSystem ? 'You decide. You can keep it in the existing service whatever is recommended.' : 'Topology'} options={rec.topology.options} recommended={rec.topology.recommended} value={topology} onChange={setTopology} />
    </div>
  ));

  return (
    <section aria-labelledby="architecture-heading" className="flex flex-col gap-lg">
      <div>
        <h2 id="architecture-heading" className="font-h2 text-h2 text-foreground">Choose the architecture</h2>
        <p className="font-body text-body-sm text-foreground-muted mt-xs">
          {choosing ? 'The recommended options are preselected. ' : ''}Nothing is approved until you confirm, and review G3 still follows.
          {!rec.frontend && ' No user interface is built, so only the backend is chosen.'}{!rec.backend && ' No API is built, so only the frontend is chosen.'}
        </p>
      </div>
      <FormError>{error}</FormError>
      {!choosing && <Recommended rec={rec} settled={Boolean(settled)} existingSystem={existingSystem} storesNothing={storesNothing} />}
      {rec.missing_information.length > 0 && <p className={note}>Not known yet: {rec.missing_information.join(' ')}</p>}
      {choosing && <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg">
        {(existingSystem || settled) && deployment}
        {rec.backend && <div className={`${card} flex flex-col gap-md`}>
          <h3 className="font-h3 text-h3 text-foreground">Backend</h3>
          <p className="font-body text-body-sm text-foreground">{rec.backend.rationale} <span className="font-mono text-mono text-foreground-muted">{rec.backend.evidence.join(', ')}</span></p>
          <Choices name="backend" legend="Code organization" options={rec.backend.options} recommended={rec.backend.recommended} value={backend} onChange={setBackend} />
          {rec.backend.dependency_rules.length > 0 && (
            <ul className={`${sunken} list-disc pl-xl font-body text-body-sm text-foreground-muted`}>
              {rec.backend.dependency_rules.map((r) => <li key={r}>{r}</li>)}
            </ul>
          )}
          <p className={`${sunken} font-body text-body-sm text-foreground`}>{storesNothing ? 'Nothing is stored, as approved with the requirements.' : 'Persistence: Oracle Database. This is fixed by policy.'}</p>
        </div>}
        {rec.frontend && <div className={`${card} flex flex-col gap-md`}>
          <h3 className="font-h3 text-h3 text-foreground">Frontend</h3>
          <p className="font-body text-body-sm text-foreground">{rec.frontend.rationale}</p>
          <Choices name="frontend" legend="Code organization" options={rec.frontend.options} recommended={rec.frontend.recommended} value={frontend} onChange={setFrontend} />
          {rec.frontend.dependency_rules.length > 0 && (
            <ul className={`${sunken} list-disc pl-xl font-body text-body-sm text-foreground-muted`}>
              {rec.frontend.dependency_rules.map((r) => <li key={r}>{r}</li>)}
            </ul>
          )}
        </div>}
        {!existingSystem && !settled && deployment}
        {rec.patterns && <div className={`${card} flex flex-col gap-md`}>
          <h3 className="font-h3 text-h3 text-foreground">Optional patterns</h3>
          <p className="font-body text-body-sm text-foreground-muted">{rec.patterns.recommended.length === 0 ? 'None are recommended for these requirements.' : 'Recommended patterns are preselected.'}</p>
          {rec.patterns.options.map((o) => (
            <label key={o.id} className="flex items-start gap-sm">
              <input type="checkbox" className="mt-xs" checked={patterns.includes(o.id)} onChange={(e) => setPatterns(e.target.checked ? [...patterns, o.id] : patterns.filter((p) => p !== o.id))} />
              <span className="flex flex-col">
                <span className="font-label text-label text-foreground">{o.label}</span>
                <span className="font-body text-body-sm text-foreground-muted">{o.fits}. Trade-off: {o.tradeoff}.</span>
              </span>
            </label>
          ))}
        </div>}
      </div>}
      {deviates && (
        <label className="flex flex-col gap-xs font-label text-label text-foreground">
          Why this differs from the recommendation
          <textarea className={field} rows={3} value={rationale} onChange={(e) => setRationale(e.target.value)} />
        </label>
      )}
      <div className="flex flex-wrap items-center justify-end gap-md">
        {!canDecide && <p className="font-body text-body-sm text-foreground-muted">Your role ({role}) cannot confirm the architecture.</p>}
        <button type="button" className={button.secondary} disabled={!canDecide} onClick={choosing ? back : () => setChoosing(true)}>{choosing ? 'Back to the recommendation' : 'Choose differently'}</button>
        <button type="button" className={button.primary} disabled={!canDecide} onClick={confirm}>{choosing ? 'Confirm architecture' : 'Use this architecture'}</button>
      </div>
    </section>
  );
}

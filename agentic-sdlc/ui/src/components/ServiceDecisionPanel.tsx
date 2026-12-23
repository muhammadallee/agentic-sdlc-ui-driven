import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api.ts';
import type { Iteration, Role, Service, ServiceDecision, ServiceDecisionInput, ServiceFit } from '../types.ts';
import { FormError } from './FormError.tsx';
import { Select } from './Select.tsx';
import { button, card, field, note, sunken } from './ui.ts';

const OVER = new Set(['COMPLETED', 'CANCELED']);

function useServices() {
  const [services, setServices] = useState<Service[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let current = true;
    setFailure(null);
    api.services().then((s) => { if (current) setServices(s); }, (e: Error) => { if (current) setFailure(e.message); });
    return () => { current = false; };
  }, [tries]);
  return { services, failure, retry: () => setTries(tries + 1), called: (id: string | null | undefined) => services?.find((s) => s.id === id)?.name ?? id ?? '' };
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-x-lg gap-y-xs py-md">
      <dt className="font-label text-label text-foreground-muted">{name}</dt>
      <dd className="font-body text-body-sm text-foreground min-w-0 break-words">{children}</dd>
    </div>
  );
}
const Endpoints = ({ list }: { list: string[] }) => <ul className="flex flex-col gap-xs">{list.map((e) => <li key={e} className="font-mono text-mono break-all">{e}</li>)}</ul>;

const FITS = { has: 'Already there', adds: 'Added here', elsewhere: 'Belongs elsewhere' };
const inWords = (d: ServiceDecision) => (d.action === 'enhance' ? `extend ${d.service?.name ?? 'a service'}` : d.action === 'new' ? `build a new service, ${d.name ?? ''}` : 'change no service');

interface Props {
  iteration: Pick<Iteration, 'id' | 'workspace_id' | 'revision' | 'flow' | 'phases'>;
  service: NonNullable<Iteration['service']>;
  /** To say who else is working on the same service. */
  iterations: Iteration[];
  role: Role;
  onDecide: (decision: ServiceDecisionInput, expectedRevision: number) => void;
}

/** Where the work belongs: in a service that exists, in a new one, or in none. The architect advises, a person decides. */
export function ServiceDecisionPanel({ iteration, service, iterations, role, onDecide }: Props) {
  const { recommendation: fit, earlier } = service;
  const [seen] = useState(iteration.revision);
  const { services, failure, retry, called } = useServices();
  const [choosing, setChoosing] = useState(false);
  const [action, setAction] = useState<ServiceDecisionInput['action']>('enhance');
  const [serviceId, setServiceId] = useState('');
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const canDecide = role === 'owner' || role === 'approver';
  const advised = services?.find((s) => s.id === fit.service_id);
  const chosen = services?.find((s) => s.id === serviceId);
  const deviates = action !== fit.action || (action === 'enhance' && serviceId !== fit.service_id);
  const answer = fit.action === 'enhance' ? `Extend ${called(fit.service_id)}` : fit.action === 'new' ? `Build a new service, ${fit.new_name ?? ''}` : 'Change no service';
  const others = iterations.filter((i) => i.id !== iteration.id && !OVER.has(i.state) && i.service?.decision?.service?.id === fit.service_id && fit.service_id !== null);
  const coverage = fit.coverage ?? [];
  const here = coverage.filter((c) => c.fit !== 'elsewhere').length;
  const options: { id: ServiceDecisionInput['action']; label: string; hint: string }[] = [
    { id: 'enhance', label: 'Extend an existing service', hint: 'The work goes into its code, and its API contract grows.' },
    { id: 'new', label: 'Build a new service', hint: 'It gets a place of its own in the catalogue.' },
    { id: 'none', label: 'Change no service', hint: 'For work that only uses what the services offer now.' },
  ];

  function follow() {
    if (fit.action === 'unsure') return;
    onDecide({ action: fit.action, ...(fit.action === 'enhance' && fit.service_id ? { service_id: fit.service_id } : {}), ...(fit.action === 'new' && fit.new_name ? { name: fit.new_name } : {}) }, seen);
  }
  function choose(from?: ServiceDecision) {
    setAction(from?.action ?? (fit.action === 'enhance' ? 'new' : 'enhance'));
    setServiceId(from?.service?.id ?? fit.considered[0]?.service_id ?? services?.find((s) => s.id !== fit.service_id)?.id ?? '');
    setName(from?.name ?? '');
    setError(null);
    setChoosing(true);
  }
  function confirm() {
    if (action === 'enhance' && !serviceId) return setError('Choose the service to extend.');
    if (action === 'new' && !name.trim()) return setError('Give the new service a name.');
    if (deviates && !reason.trim()) return setError('Say why this differs from what the architect recommends.');
    setError(null);
    onDecide({ action, ...(action === 'enhance' ? { service_id: serviceId } : {}), ...(action === 'new' ? { name: name.trim() } : {}), ...(deviates ? { reason: reason.trim() } : {}) }, seen);
  }

  return (
    <section aria-labelledby="service-heading" className={`${card} flex flex-col gap-lg`}>
      <div className="flex flex-col gap-sm">
        <h2 id="service-heading" className="font-label text-label text-foreground-muted">Where this belongs</h2>
        {earlier && <p className="bg-accent-muted text-on-accent-muted rounded-md p-md font-body text-body-sm">You decided to {inWords(earlier)}. The approved requirements point elsewhere, so please look at it again.</p>}
        <p className="font-h2 text-h2 text-foreground break-words">{answer}</p>
        <p className="font-body text-body text-foreground max-w-[80ch] break-words">{fit.rationale}</p>
      </div>
      <div className="flex flex-wrap items-center gap-sm">
        <button type="button" className={button.primary} disabled={!canDecide} onClick={follow}>{answer}</button>
        {earlier && <button type="button" className={button.secondary} disabled={!canDecide} onClick={() => choose(earlier)}>Keep the earlier decision</button>}
        <button type="button" className={button.secondary} disabled={!canDecide} aria-expanded={choosing} onClick={() => (choosing ? setChoosing(false) : choose())}>Choose differently</button>
        {!canDecide && <p className={note}>Your role ({role}) cannot decide this.</p>}
      </div>

      {choosing && (
        <div role="group" aria-label="Another choice" className={`${sunken} flex flex-col gap-md`}>
          <FormError>{error}</FormError>
          <fieldset>
            <legend className="font-h3 text-h3 text-foreground mb-md">Your decision</legend>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-sm">
              {options.map((o) => (
                <label key={o.id} className={`flex items-start gap-sm rounded-md p-md cursor-pointer border ${action === o.id ? 'bg-primary-muted border-primary' : 'bg-surface border-border hover:border-border-strong'}`}>
                  <input type="radio" name="service-action" className="mt-xs" checked={action === o.id} onChange={() => { setAction(o.id); setError(null); }} aria-label={o.label} />
                  <span className="flex flex-col"><span className="font-label text-label text-foreground">{o.label}</span><span className={note}>{o.hint}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          {action === 'enhance' && (
            <div className="flex flex-col gap-xs">
              <label htmlFor="service-choice" className="font-label text-label text-foreground">Service</label>
              <Select id="service-choice" value={serviceId} onChange={setServiceId} options={(services ?? []).map((s) => ({ value: s.id, label: `${s.name} (${s.workspace_name})` }))} />
              {chosen && <p className={`${note} break-words line-clamp-3`}>{chosen.description}</p>}
              {chosen && chosen.workspace_id !== iteration.workspace_id && <p className={note}>This service belongs to the workspace {chosen.workspace_name}. The iteration moves there, because that is where its code is.</p>}
            </div>
          )}
          {action === 'new' && (
            <label className="flex flex-col gap-xs font-label text-label text-foreground">Name of the new service
              <input className={field} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          {deviates && (
            <label className="flex flex-col gap-xs font-label text-label text-foreground">Why this differs from the recommendation
              <textarea className={field} rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
          <div className="flex justify-end"><button type="button" className={button.primary} disabled={action === 'enhance' && !services} onClick={confirm}>Confirm this choice</button></div>
        </div>
      )}

      {failure && (
        <div className="flex flex-wrap items-center gap-md">
          <p role="alert" className="font-body text-body-sm text-on-danger-muted">The services could not be loaded: {failure}</p>
          <button type="button" className={button.secondary} onClick={retry}>Try again</button>
        </div>
      )}
      <dl className="flex flex-col divide-y divide-border border-t border-border">
        {coverage.length > 0 && (
          <Fact name="Requirement by requirement">
            <p>{here} of {coverage.length} fit here.</p>
            <ul className="flex flex-col gap-xs mt-sm">
              {coverage.map((c) => <li key={c.requirement}><strong className="font-semibold">{FITS[c.fit]}:</strong> {c.requirement} <span className="text-foreground-muted">{c.note}</span></li>)}
            </ul>
          </Fact>
        )}
        {(fit.existing_endpoints ?? []).length > 0 && <Fact name="Already does part of it"><Endpoints list={fit.existing_endpoints ?? []} /></Fact>}
        {(fit.new_endpoints ?? []).length > 0 && <Fact name="Would be added"><Endpoints list={fit.new_endpoints ?? []} /></Fact>}
        {advised && (
          <Fact name="Where the work goes">
            Workspace {advised.workspace_name}{advised.repository_url && <>, in <span className="font-mono break-all">{advised.repository_url}</span></>}.
            {advised.workspace_id !== iteration.workspace_id && <> This service belongs to another workspace. The iteration moves there, because that is where its code is.</>}
            {advised.history[0]?.change === 'linked' && iteration.flow !== 'defect_fix' && !iteration.phases.discovery && <> Its code is read first, and you approve what was found before the work goes on.</>}
          </Fact>
        )}
        {others.length > 0 && <Fact name="Also working on it"><ul>{others.map((i) => <li key={i.id}><span className="font-mono">{i.id}</span> {i.title}</li>)}</ul></Fact>}
        {(fit.follow_ups ?? []).length > 0 && (
          <Fact name="Separate work">
            <p>An iteration changes one service. Start another one for each of these.</p>
            <ul className="flex flex-col gap-xs mt-sm">{(fit.follow_ups ?? []).map((f) => <li key={f.title}><strong className="font-semibold">{f.title}</strong>{f.service_id && ` in ${called(f.service_id)}`} <span className="text-foreground-muted">{f.reason}</span></li>)}</ul>
          </Fact>
        )}
        {fit.considered.length > 0 && (
          <Fact name="Compared with">
            <ul className="flex flex-col gap-xs">{fit.considered.map((c) => <li key={c.service_id}><strong className="font-semibold">{called(c.service_id)}</strong> <span className="text-foreground-muted">{c.reason}</span></li>)}</ul>
          </Fact>
        )}
      </dl>
    </section>
  );
}

/** While the request does not say it: what came close, and when it is decided. There is nothing to do here. */
export function ServiceUndecided({ fit }: { fit: ServiceFit }) {
  const { called } = useServices();
  return (
    <section aria-labelledby="undecided-heading" className={`${card} flex flex-col gap-sm`}>
      <h2 id="undecided-heading" className="font-h3 text-h3 text-foreground">Where this belongs is not clear yet</h2>
      <p className="font-body text-body text-foreground max-w-[80ch] break-words">{fit.rationale}</p>
      {fit.considered.length > 0 && <p className={note}>Possible places: {fit.considered.map((c) => called(c.service_id)).join(', ')}, or a new service.</p>}
      <p className={note}>The architect looks again once you have approved the requirements, and you decide then.</p>
    </section>
  );
}

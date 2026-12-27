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
    <div className="grid grid-cols-1 @lg:grid-cols-[180px_1fr] gap-x-lg gap-y-xs py-md">
      <dt className="font-label text-label text-foreground-muted">{name}</dt>
      <dd className="font-body text-body-sm text-foreground min-w-0 break-words">{children}</dd>
    </div>
  );
}
const Endpoints = ({ list }: { list: string[] }) => <ul className="flex flex-col gap-xs">{list.map((e) => <li key={e} className="font-mono text-mono break-all">{e}</li>)}</ul>;

const FITS = { has: 'Already there', adds: 'Added here', elsewhere: 'Belongs elsewhere' };
const decidedIn = (d: ServiceDecision) => (d.action === 'enhance' ? `Extend ${d.service?.name ?? 'a service'}` : d.action === 'new' ? `Build a new service, ${d.name ?? ''}` : 'Change no service');
const inWords = (d: ServiceDecision) => (d.action === 'enhance' ? `extend ${d.service?.name ?? 'a service'}` : d.action === 'new' ? `build a new service, ${d.name ?? ''}` : 'change no service');

interface Props {
  iteration: Pick<Iteration, 'id' | 'workspace_id' | 'revision' | 'flow' | 'phases'>;
  service: NonNullable<Iteration['service']>;
  /** To say who else is working on the same service. */
  iterations: Iteration[];
  role: Role;
  onDecide: (decision: ServiceDecisionInput, expectedRevision: number) => void;
}

interface Choice { action: ServiceDecisionInput['action']; serviceId: string; name: string; reason: string }
const OPTIONS: { id: ServiceDecisionInput['action']; label: string; hint: string }[] = [
  { id: 'enhance', label: 'Extend an existing service', hint: 'The work goes into its code, and its API contract grows.' },
  { id: 'new', label: 'Build a new service', hint: 'It gets a place of its own in the catalogue.' },
  { id: 'none', label: 'Change no service', hint: 'For work that only uses what the services offer now.' },
];
const deviates = (choice: Choice, fit: ServiceFit) => choice.action !== fit.action || (choice.action === 'enhance' && choice.serviceId !== fit.service_id);
/** The decision as it is sent, or what is still missing from it. */
function decisionOf(choice: Choice, fit: ServiceFit): { decision: ServiceDecisionInput } | { missing: string } {
  const { action, serviceId, name, reason } = choice;
  if (action === 'enhance' && !serviceId) return { missing: 'Choose the service to extend.' };
  if (action === 'new' && !name.trim()) return { missing: 'Give the new service a name.' };
  const differs = deviates(choice, fit);
  if (differs && !reason.trim()) return { missing: 'Say why this differs from what the architect recommends.' };
  return { decision: { action, ...(action === 'enhance' ? { service_id: serviceId } : {}), ...(action === 'new' ? { name: name.trim() } : {}), ...(differs ? { reason: reason.trim() } : {}) } };
}
const startFrom = (fit: ServiceFit, services: Service[] | null, from?: ServiceDecision): Choice => ({
  action: from?.action ?? (fit.action === 'enhance' ? 'new' : 'enhance'),
  serviceId: from?.service?.id ?? fit.considered[0]?.service_id ?? services?.find((s) => s.id !== fit.service_id)?.id ?? '',
  name: from?.name ?? '', reason: from?.reason ?? '',
});
const adviceIn = (fit: ServiceFit, called: (id: string | null) => string) => (fit.action === 'enhance' ? `Extend ${called(fit.service_id)}` : fit.action === 'new' ? `Build a new service, ${fit.new_name ?? ''}` : 'Change no service');

/** The same folder as the engine gives it. */
const folderFor = (name: string) => `services/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'service'}`;
/** Another service of the same product shares its repository. */
function SharedFolder({ name, workspaceId, services }: { name: string; workspaceId: string; services: Service[] | null }) {
  const there = services?.find((s) => s.workspace_id === workspaceId);
  if (!there) return null;
  return <p className={note}>It shares the backend project of {there.workspace_name}, in a folder of its own: <span className="font-mono break-all">{folderFor(name)}</span>. If it needs a project of its own, start this work in another workspace.</p>;
}

function ChoiceFields({ fit, workspaceId, services, choice, onChange, wide = false }: { fit: ServiceFit; workspaceId: string; services: Service[] | null; choice: Choice; onChange: (choice: Choice) => void; wide?: boolean }) {
  const { action } = choice;
  const chosen = services?.find((s) => s.id === choice.serviceId);
  return (
    <>
      <fieldset>
        <legend className="font-h3 text-h3 text-foreground mb-md">Your decision</legend>
        <div className={`grid grid-cols-1 gap-sm ${wide ? 'lg:grid-cols-3' : ''}`}>
          {OPTIONS.map((o) => (
            <label key={o.id} className={`flex items-start gap-sm rounded-md p-md cursor-pointer border ${action === o.id ? 'bg-primary-muted border-primary' : 'bg-surface border-border hover:border-border-strong'}`}>
              <input type="radio" name="service-action" className="mt-xs" checked={action === o.id} onChange={() => onChange({ ...choice, action: o.id })} aria-label={o.label} />
              <span className="flex flex-col"><span className="font-label text-label text-foreground">{o.label}</span><span className={note}>{o.hint}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {action === 'enhance' && (
        <div className="flex flex-col gap-xs">
          <label htmlFor="service-choice" className="font-label text-label text-foreground">Service</label>
          <Select id="service-choice" value={choice.serviceId} onChange={(id) => onChange({ ...choice, serviceId: id })} options={(services ?? []).map((s) => ({ value: s.id, label: `${s.name} (${s.workspace_name})` }))} />
          {chosen && <p className={`${note} break-words line-clamp-3`}>{chosen.description}</p>}
          {chosen && chosen.workspace_id !== workspaceId && <p className={note}>This service belongs to the workspace {chosen.workspace_name}. The iteration moves there, because that is where its code is.</p>}
        </div>
      )}
      {action === 'new' && (
        <label className="flex flex-col gap-xs font-label text-label text-foreground">Name of the new service
          <input className={field} value={choice.name} maxLength={80} onChange={(e) => onChange({ ...choice, name: e.target.value })} />
        </label>
      )}
      {action === 'new' && choice.name.trim() !== '' && <SharedFolder name={choice.name} workspaceId={workspaceId} services={services} />}
      {deviates(choice, fit) && (
        <label className="flex flex-col gap-xs font-label text-label text-foreground">Why this differs from the recommendation
          <textarea className={field} rows={3} maxLength={2000} value={choice.reason} onChange={(e) => onChange({ ...choice, reason: e.target.value })} />
        </label>
      )}
    </>
  );
}

/** What the advice rests on. */
function Facts({ iteration, fit, services, iterations }: { iteration: Props['iteration']; fit: ServiceFit; services: Service[] | null; iterations: Iteration[] }) {
  const called = (id: string | null) => services?.find((s) => s.id === id)?.name ?? id ?? '';
  const advised = services?.find((s) => s.id === fit.service_id);
  const others = iterations.filter((i) => i.id !== iteration.id && !OVER.has(i.state) && i.service?.decision?.service?.id === fit.service_id && fit.service_id !== null);
  const coverage = fit.coverage ?? [];
  const here = coverage.filter((c) => c.fit !== 'elsewhere').length;
  return (
    <dl className="@container flex flex-col divide-y divide-border border-t border-border">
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
  );
}

/** For an iteration whose requirements were approved before this was decided together with them. */
export function ServiceDecisionPanel({ iteration, service, iterations, role, onDecide }: Props) {
  const { recommendation: fit, earlier } = service;
  const [seen] = useState(iteration.revision);
  const { services, failure, retry, called } = useServices();
  const [choosing, setChoosing] = useState(false);
  const [choice, setChoice] = useState<Choice>(() => startFrom(fit, null));
  const [error, setError] = useState<string | null>(null);
  const canDecide = role === 'owner' || role === 'approver';
  const answer = adviceIn(fit, called);
  const change = (next: Choice) => { if (next.action !== choice.action) setError(null); setChoice(next); };

  function follow() {
    if (fit.action === 'unsure') return;
    onDecide({ action: fit.action, ...(fit.action === 'enhance' && fit.service_id ? { service_id: fit.service_id } : {}), ...(fit.action === 'new' && fit.new_name ? { name: fit.new_name } : {}) }, seen);
  }
  function choose(from?: ServiceDecision) {
    setChoice(startFrom(fit, services, from));
    setError(null);
    setChoosing(true);
  }
  function confirm() {
    const result = decisionOf(choice, fit);
    if ('missing' in result) return setError(result.missing);
    setError(null);
    onDecide(result.decision, seen);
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
          <ChoiceFields fit={fit} workspaceId={iteration.workspace_id} services={services} choice={choice} onChange={change} wide />
          <div className="flex justify-end"><button type="button" className={button.primary} disabled={choice.action === 'enhance' && !services} onClick={confirm}>Confirm this choice</button></div>
        </div>
      )}

      {failure && (
        <div className="flex flex-wrap items-center gap-md">
          <p role="alert" className="font-body text-body-sm text-on-danger-muted">The services could not be loaded: {failure}</p>
          <button type="button" className={button.secondary} onClick={retry}>Try again</button>
        </div>
      )}
      <Facts iteration={iteration} fit={fit} services={services} iterations={iterations} />
    </section>
  );
}

/** What a person makes of the advice while they review the requirements. Null: nothing to send, the advice or an earlier decision stands. */
export type ServiceAnswer = { decision: ServiceDecisionInput } | { missing: string } | null;

/** Where the work belongs, as a part of the review of the requirements. Approving them follows the advice, unless something else is chosen here. */
export function ServiceReview({ iteration, service, iterations, canDecide, onAnswer }: Pick<Props, 'iteration' | 'service' | 'iterations'> & { canDecide: boolean; onAnswer: (answer: ServiceAnswer) => void }) {
  const { recommendation: fit, decision } = service;
  const { services, failure, retry, called } = useServices();
  const [choice, setChoice] = useState<Choice | null>(null);
  const change = (next: Choice | null) => { setChoice(next); onAnswer(next && decisionOf(next, fit)); };
  const name = decision ? decision.name : fit.new_name;
  return (
    <section aria-labelledby="service-review" className={`${sunken} flex flex-col gap-md`}>
      <div className="flex flex-col gap-xs">
        <h4 id="service-review" className="font-label text-label text-foreground-muted">Where this belongs</h4>
        <p className="font-h3 text-h3 text-foreground break-words">{decision ? decidedIn(decision) : adviceIn(fit, called)}</p>
        <p className="font-body text-body-sm text-foreground break-words">{decision ? `Decided by ${decision.actor_id}.${decision.reason ? ` ${decision.reason}` : ''}` : fit.rationale}</p>
        {(decision ?? fit).action === 'new' && !choice && name && <SharedFolder name={name} workspaceId={iteration.workspace_id} services={services} />}
        {!choice && <p className={note}>{decision ? 'Approving keeps this decision.' : 'The architect recommends this. Approving the requirements also decides it.'}</p>}
      </div>
      {canDecide && <button type="button" className={`${button.secondary} self-start`} aria-expanded={choice !== null} onClick={() => change(choice ? null : startFrom(fit, services, decision ?? undefined))}>{!choice ? 'Choose differently' : decision ? 'Keep the decision' : 'Follow the advice'}</button>}
      {choice && <ChoiceFields fit={fit} workspaceId={iteration.workspace_id} services={services} choice={choice} onChange={change} />}
      {failure && (
        <div className="flex flex-wrap items-center gap-md">
          <p role="alert" className="font-body text-body-sm text-on-danger-muted">The services could not be loaded: {failure}</p>
          <button type="button" className={button.secondary} onClick={retry}>Try again</button>
        </div>
      )}
      <details>
        <summary className="font-label text-label text-foreground-muted cursor-pointer">What this rests on</summary>
        <Facts iteration={iteration} fit={fit} services={services} iterations={iterations} />
      </details>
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
      <p className={note}>The architect looks again once the requirements are written, and you decide when you review them.</p>
    </section>
  );
}

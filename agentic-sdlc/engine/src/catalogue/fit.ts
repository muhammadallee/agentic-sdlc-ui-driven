/**
 * Does the work of an iteration belong in a service that already exists, or in a new one?
 *
 * The architect looks twice. The first look is at the request, and may end in `unsure`: then its questions are answered
 * before the requirements are written. The check is at the written requirements and always ends in an answer. A person
 * decides once, together with the requirements at G1, with that answer in front of them. Going against the advice needs
 * a reason, which every later agent is told.
 */
import { z } from 'zod';
import type { OpenApi } from './openapi.ts';
import { ServiceName } from './drafts.ts';
import type { ServiceView } from './store.ts';

const text = z.string().trim().min(1);
export const ServiceFit = z.strictObject({
  /** `none`: the work changes no service, for example a page on an API that stays as it is. `unsure`: first look only. */
  action: z.enum(['enhance', 'new', 'none', 'unsure']),
  service_id: text.nullable(),
  new_name: ServiceName.nullable(),
  rationale: text.max(1200),
  /** Services that came close, each with why it is or is not the place. */
  considered: z.array(z.strictObject({ service_id: text, reason: text.max(400) })).max(8),
  /** Endpoints of the recommended service that already do part of it, as `GET /orders`. */
  existing_endpoints: z.array(text.max(300)).max(20).default([]),
  /** Endpoints the work would add. */
  new_endpoints: z.array(text.max(300)).max(20).default([]),
  /** For the check: where each requirement fits. */
  coverage: z.array(z.strictObject({ requirement: text.max(300), fit: z.enum(['has', 'adds', 'elsewhere']), note: text.max(300) })).max(60).default([]),
  /** Work on other services that is needed too. An iteration changes one service, so each is an iteration of its own. */
  follow_ups: z.array(z.strictObject({ service_id: text.nullable(), title: text.max(120), reason: text.max(400) })).max(6).default([]),
  /** For `unsure`: what a person has to say before it can be told. */
  questions: z.array(z.strictObject({ id: text, question: text.max(300), context: z.string().max(600), options: z.array(text.max(160)).max(6), recommended: text.max(160) })).max(3).default([]),
});
export type ServiceFit = z.output<typeof ServiceFit>;

/** What the architect compares the request with. */
export interface CatalogueContext {
  services: ServiceView[];
  /** Services other open iterations are building. They cannot be extended yet. */
  in_progress: { iteration_id: string; title: string; service: string }[];
  /** The contract of the service this iteration extends, once that was decided. */
  contract?: OpenApi | null;
}

export interface ServiceChoice {
  action: Exclude<ServiceFit['action'], 'unsure'>;
  /** The service that is extended, as it was when it was chosen. */
  service?: { id: string; name: string; workspace_id: string; directory: string; contract_path: string };
  /** The name of a new service. */
  name?: string;
  /** Where a new service goes in the backend repository, when the product has a service already and they share it. */
  directory?: string;
  reason: string | null;
  followed_advice: boolean;
}

export const ServiceDecisionInput = z.strictObject({
  action: z.enum(['enhance', 'new', 'none']),
  service_id: text.optional(),
  name: ServiceName.optional(),
  reason: z.string().trim().max(2000).optional(),
});

/** What is wrong with an answer of the architect, or null. */
export function fitProblem(fit: ServiceFit, services: readonly { id: string }[], final: boolean): string | null {
  if (final && fit.action === 'unsure') return 'the requirements are written, so it has to give an answer';
  const known = new Set(services.map((s) => s.id));
  if (fit.action === 'enhance' && !(fit.service_id && known.has(fit.service_id))) return 'it recommends a service that is not in the catalogue';
  if (fit.action === 'new' && !fit.new_name) return 'it recommends a new service without a name';
  const stranger = fit.considered.find((c) => !known.has(c.service_id));
  if (stranger) return `it compares ${stranger.service_id}, which is not in the catalogue`;
  const lost = fit.follow_ups.find((f) => f.service_id !== null && !known.has(f.service_id));
  return lost ? `it plans work on ${lost.service_id ?? ''}, which is not in the catalogue` : null;
}

/** Whether two answers name the same place. What a new service is called does not matter. */
export const samePlace = (a: Pick<ServiceFit, 'action' | 'service_id'>, b: Pick<ServiceFit, 'action' | 'service_id'>): boolean => a.action === b.action && (a.action !== 'enhance' || a.service_id === b.service_id);
export const placeOfChoice = (choice: ServiceChoice): Pick<ServiceFit, 'action' | 'service_id'> => ({ action: choice.action, service_id: choice.service?.id ?? null });

/** Whether a decision stands after the check: it agrees, or its advice was already turned down with a reason. */
export function stillStands(choice: ServiceChoice, before: ServiceFit, check: ServiceFit): boolean {
  return samePlace(placeOfChoice(choice), check) || (!choice.followed_advice && samePlace(before, check));
}

export type ServiceDecisionInput = z.output<typeof ServiceDecisionInput>;
export function decideService(input: unknown, fit: ServiceFit, services: readonly ServiceView[], own: string): { ok: true; choice: ServiceChoice } | { ok: false; message: string } {
  const parsed = ServiceDecisionInput.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues.map((i) => `${i.path.join('.') || 'decision'}: ${i.message}`).join('; ') };
  const { action, service_id, name, reason } = parsed.data;
  const followed = action === fit.action && (action !== 'enhance' || service_id === fit.service_id);
  if (!followed && !reason) return { ok: false, message: 'Say why, because this differs from what the architect recommends.' };
  const rest = { action, reason: reason || null, followed_advice: followed };
  if (action === 'none') return { ok: true, choice: rest };
  if (action === 'enhance') {
    const service = services.find((s) => s.id === service_id);
    if (!service) return { ok: false, message: 'Choose one of the services in the catalogue.' };
    return { ok: true, choice: { ...rest, service: { id: service.id, name: service.name, workspace_id: service.workspace_id, directory: service.directory, contract_path: service.contract_path } } };
  }
  const called = name ?? fit.new_name;
  if (!called) return { ok: false, message: 'Give the new service a name.' };
  const taken = services.find((s) => s.workspace_id === own && s.name.toLowerCase() === called.toLowerCase());
  if (taken) return { ok: false, message: `This workspace already has a service called ${taken.name}. Extend it, or give the new one another name.` };
  return { ok: true, choice: { ...rest, name: called, ...(services.some((s) => s.workspace_id === own) ? { directory: folderFor(called) } : {}) } };
}

/** The folder of a service that shares a repository with others. The page shows the same one before it is decided. */
export const folderFor = (name: string): string => `services/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'service'}`;

/** The decision for the agents of the later stages. */
export function choiceInWords(choice: ServiceChoice): string {
  const why = choice.reason ? ` The reason given: ${choice.reason.replace(/\s+/g, ' ')}` : '';
  if (choice.action === 'enhance' && choice.service) return `A person decided that the backend work extends the existing service ${choice.service.name} (${choice.service.id})${choice.service.directory ? `, in the directory ${choice.service.directory}` : ''}. Do not create another service for it, and keep what its callers rely on working.${why}`;
  if (choice.action === 'new') return `A person decided that the backend work becomes a new service called ${choice.name ?? ''}${choice.directory ? `, in the directory ${choice.directory} of the backend repository, beside the services that are there` : ''}. Do not put it into an existing service.${why}`;
  return `A person decided that no service has to change for this work.${why}`;
}

/** Words that say nothing about what a service is for. */
const COMMON = new Set('able about after again also and any api are backend been before build built can change could create data each existing expose for from have into its item items list make more must need needed needs new only other page people person record records save saved service shall should show staff that the their them then there these they this use used user users using want when where which will with without work'.split(' '));
const significant = (value: string) => new Set((value.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? []).map((w) => w.replace(/(?<=s|x|z|ch|sh)es$|(?<!s)s$/, '')).filter((w) => w.length > 2 && !COMMON.has(w)));

const NO_DETAILS = { existing_endpoints: [], new_endpoints: [], coverage: [], follow_ups: [], questions: [] };
const SOMETHING_NEW = 'Something no service keeps yet';

/**
 * The advice of a practice run, from the words the request shares with each service. No agent is called.
 * `check` holds the written requirements and what was answered. Without it this is the first look, which may be unsure.
 */
export function simulatedFit(request: { title: string; requirements: string; flow: string; workspace_id: string; frontend_only: boolean; preferred?: string | undefined }, services: readonly ServiceView[], check?: { requirements: string[]; answers: string[] }): ServiceFit {
  const fit = advise(request, services, check);
  const service = services.find((s) => s.id === fit.service_id);
  return {
    ...fit,
    ...(service ? { existing_endpoints: service.endpoints.slice(0, 5).map((e) => `${e.method} ${e.path}`) } : {}),
    ...(check && fit.action !== 'none' ? { coverage: check.requirements.map((r, i) => ({ requirement: `REQ-${String(i + 1).padStart(3, '0')}: ${r}`.slice(0, 300), fit: 'adds' as const, note: service ? `${service.name} gets this.` : 'The new service gets this.' })) } : {}),
  };
}
function advise(request: Parameters<typeof simulatedFit>[0], services: readonly ServiceView[], check: Parameters<typeof simulatedFit>[2]): ServiceFit {
  const wanted = significant([request.title, request.requirements, ...(check?.answers ?? [])].join(' '));
  const scored = services.map((service) => {
    const shared = [...significant([service.name, service.description, ...service.capabilities].join(' '))].filter((w) => wanted.has(w));
    const name = [...significant(service.name)];
    /** The request calls the service by its name. */
    const named = name.length > 0 && name.every((w) => wanted.has(w));
    return { service, shared, named, own: service.workspace_id === request.workspace_id };
  }).sort((a, b) => Number(b.named) - Number(a.named) || b.shared.length - a.shared.length || Number(b.own) - Number(a.own));
  const comparedWith = (chosen?: string) => scored.filter((s) => s.service.id !== chosen).slice(0, 4).map(({ service, shared }) => ({ service_id: service.id, reason: shared.length > 0 ? `It has these words in common with the request: ${shared.slice(0, 5).join(', ')}.` : 'It has nothing in common with the request.' }));
  if (request.frontend_only) return { ...NO_DETAILS, action: 'none', service_id: null, new_name: null, rationale: 'The request is about pages only, so no service has to change.', considered: comparedWith() };
  const preferred = scored.find((s) => s.service.id === request.preferred);
  if (preferred) return { ...NO_DETAILS, action: 'enhance', service_id: preferred.service.id, new_name: null, rationale: `${preferred.service.name} was named when the iteration was created, and nothing speaks against it.`, considered: comparedWith(preferred.service.id) };
  const [best, second] = scored;
  const separate = check?.answers.includes(SOMETHING_NEW) === true;
  const tied = best && second && !best.named && best.shared.length === second.shared.length;
  if (best && !separate && (best.named || (best.shared.length >= 2 && (check || !tied)))) return { ...NO_DETAILS, action: 'enhance', service_id: best.service.id, new_name: null, rationale: `${best.service.name} already covers this subject (${best.shared.slice(0, 5).join(', ')}). A second service for it would keep the same data twice.`, considered: comparedWith(best.service.id) };
  const home = request.flow === 'feature' ? undefined : scored.find((s) => s.own);
  if (home && !separate) return { ...NO_DETAILS, action: 'enhance', service_id: home.service.id, new_name: null, rationale: `The request changes an existing system, and ${home.service.name} is the service of this workspace.`, considered: comparedWith(home.service.id) };
  // One word in common, or two services that fit as well: that is too little to say either way.
  if (!check && best && best.shared.length > 0) {
    const candidates = scored.filter((s) => s.shared.length > 0).slice(0, 3);
    const options = candidates.map((s) => `What ${s.service.name} keeps`.slice(0, 160));
    return {
      ...NO_DETAILS, action: 'unsure', service_id: null, new_name: null, considered: comparedWith(),
      rationale: `The request has something in common with ${candidates.map((s) => s.service.name).join(' and ')}, but it does not say whether it is about the same records.`,
      questions: [{ id: 'S1', question: 'What does this work change?', context: 'The answer goes into the requirements. It also tells whether an existing service can be extended.', options: [...options, SOMETHING_NEW], recommended: options[0] ?? SOMETHING_NEW }],
    };
  }
  return { ...NO_DETAILS, action: 'new', service_id: null, new_name: request.title.replace(/[\r\n`"<>]+/g, ' ').trim().slice(0, 80) || 'New service', rationale: 'No service in the catalogue covers this subject.', considered: comparedWith() };
}

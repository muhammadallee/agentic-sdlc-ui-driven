/** What an iteration needs: a backend, a frontend or both, and whether data is kept. Read from the requirements, and approved with them. */
import type { RepositoryRole } from '../live/repositories.ts';
import type { IterationDoc } from './types.ts';

export type Builds = 'both' | RepositoryRole;
export interface Scope {
  builds: Builds;
  decided_by: 'requirements' | 'person';
  reason: string;
  /** The requirement that causes each part. */
  because?: Partial<Record<RepositoryRole, string>> | undefined;
  data?: { need: DataNeed; because: string; decided_by: 'requirements' | 'person' };
}
/** `new`: tables of its own, which do not exist yet. `existing`: it works on tables that are there already. */
export type DataNeed = 'none' | 'new' | 'existing';

/** Iterations from before there was a scope build both. */
export function rolesOf(doc: Pick<IterationDoc, 'scope'>): RepositoryRole[] {
  const builds = doc.scope?.builds ?? 'both';
  return builds === 'both' ? ['backend', 'frontend'] : [builds];
}

/** Whether data is kept. `unknown` for iterations from before that was asked: they are treated as they always were. */
export function dataOf(doc: Pick<IterationDoc, 'scope' | 'baseline'>): DataNeed | 'unknown' {
  if (!rolesOf(doc).includes('backend')) return 'none';
  const need = doc.scope?.data?.need;
  return need === 'new' && doc.baseline?.database === 'oracle' ? 'existing' : need ?? 'unknown';
}

/** What the requirements say, beside what a person has already decided. */
export function scopeWith(current: Scope | undefined, found: Omit<Scope, 'decided_by' | 'data'> & { data?: { need: DataNeed; because: string } | undefined }): Scope {
  const { data, because, ...rest } = found;
  const decided = current?.decided_by === 'person' ? current : { ...rest, decided_by: 'requirements' as const };
  const kept = current?.data?.decided_by === 'person' ? current.data : data ? { ...data, decided_by: 'requirements' as const } : undefined;
  return { builds: decided.builds, decided_by: decided.decided_by, reason: decided.reason, ...(because ? { because } : {}), ...(kept ? { data: kept } : {}) };
}

const NO_DATA = /\bstateless\b|\b(?:no|without(?: an?| any)?|not? (?:need|require)s?(?: an?| any)?) (?:\w+ )?(?:database|persistence|storage|tables?)\b|\b(?:nothing|none of (?:it|this)|not) (?:is |are |gets? |be |has to be |needs to be )?(?:ever )?(?:stored|saved|kept|persisted|recorded)\b|\bwithout (?:storing|saving|keeping|persisting|recording)\b|\b(?:do|does|must|should|shall|will) not (?:store|save|keep|persist|record)\b/i;
const KEEPS_DATA = /\b(?:stor(?:e|es|ed)|sav(?:e|es|ed)|keep(?:s)?|persist(?:s|ed)?|record(?:s|ed)?|histor(?:y|ies)|archive[sd]?|register(?:s|ed)?|creat(?:e|es)|delet(?:e|es)|updat(?:e|es))\b/i;
/** For a practice run. Only a text that says nothing is kept leaves the data out. */
export function dataFromText(text: string, flow: IterationDoc['flow']): { need: DataNeed; because: string } {
  const lines = statements(text);
  const named = (pattern: RegExp) => { const i = lines.findIndex((l) => pattern.test(l)); return i < 0 ? null : `REQ-${String(i + 1).padStart(3, '0')}: ${lines[i] ?? ''}`; };
  if (NO_DATA.test(text)) return { need: 'none', because: named(NO_DATA) ?? 'The request says that nothing is kept.' };
  if (flow === 'brownfield') return { need: 'existing', because: 'The existing system keeps its data already.' };
  return { need: 'new', because: named(KEEPS_DATA) ?? 'Nothing in the request says that no data is kept.' };
}
/** The requirement that causes each part, for a practice run. */
export function causesIn(text: string, builds: Builds): Partial<Record<RepositoryRole, string>> {
  const lines = statements(text);
  const cause = (pattern: RegExp) => { const i = Math.max(0, lines.findIndex((l) => pattern.test(l))); return `REQ-${String(i + 1).padStart(3, '0')}: ${lines[i] ?? ''}`; };
  return { ...(builds !== 'frontend' ? { backend: cause(API) } : {}), ...(builds !== 'backend' ? { frontend: cause(UI) } : {}) };
}

const NO_UI = /\b(?:no|without(?: an?| any)?|not? (?:need|require)s?(?: an?| any)?|excluding(?: the)?) (?:\w+ )?(?:ui|user interface|front-?end|web ?page|screens?|pages?)\b|\b(?:api|back-?end|service)[ -]only\b|\bonly (?:an? |the )?(?:rest )?(?:api|back-?end)\b|\bheadless\b/i;
const NO_API = /\b(?:no|without(?: an?| any)?|not? (?:need|require)s?(?: an?| any)?|excluding(?: the)?) (?:\w+ )?(?:api|back-?end)\b|\b(?:ui|front-?end)[ -]only\b|\bonly (?:an? |the )?(?:ui|front-?end|web ?page)\b|\bstatic (?:web ?)?(?:site|page)s?\b/i;
const LEAVES = String.raw`(?:do|does|must|should|shall|will|need) not (?:create|build|add|make|write|change|touch|modify)|(?:don|doesn)['’]t (?:create|build|add|make|write|change|touch|modify|need|want|require)`;
/** "Do not build a backend". Pages and screens are not in here: "do not add a new page" can still mean work on one. */
const LEAVES_UI = new RegExp(String.raw`\b(?:${LEAVES}) (?:(?:an?|any|the|new|existing|our) )*(?:ui|user interface|front-?end)\b`, 'i');
const LEAVES_API = new RegExp(String.raw`\b(?:${LEAVES}) (?:(?:an?|any|the|new|existing|our) )*(?:api|back-?end)\b(?! endpoints?)`, 'i');
const USES_API = /\b(?:uses?|using|calls?|calling|consum(?:es?|ing)|from|against|with|via|through|connect(?:s|ed|ing)? to|on top of) (?:an?|the|our|its|their|your|this) (?:already )?existing (?:rest )?(?:api|back-?end)(?: endpoints?)?\b/i;
/** Work on a part, whatever is said elsewhere about leaving it out. */
const WORK = String.raw`\b(?:add|extend|change|modify|create|implement|develop|write|make|provide|introduce|expose|update|build|new)\b[^.;:\n]*\b`;
/** What only a server does. */
const SERVER_WORK = String.raw`(?:endpoints?|graphql|micro-?services?|batch|scheduled|cron|webhooks?|message queues?|kafka|stored procedures?|pl/sql)`;
const WORKS_ON_API = new RegExp(String.raw`${WORK}(?:apis?|back-?end|${SERVER_WORK})\b`, 'i');
const WORKS_ON_UI = new RegExp(String.raw`${WORK}(?:ui|user interface|front-?end|web ?(?:page|site|app)s?|pages?|screens?|forms?|dashboards?|dialogs?|menus?)\b`, 'i');
const without = (text: string, ...patterns: RegExp[]) => patterns.reduce((rest, p) => rest.replace(new RegExp(p.source, 'gi'), '. '), text);
const UI = /\b(?:ui|ux|user interface|front-?end|web ?(?:page|site|app)s?|pages?|screens?|forms?|buttons?|browsers?|dashboards?|menus?|dialogs?|responsive|spa|react|angular|vue)\b/i;
const API = new RegExp(String.raw`\b(?:apis?|back-?end|rest|${SERVER_WORK})\b`, 'i');

/** Reads the scope from words. It leaves a part out only when the text gives a reason to; in doubt it is both. */
export function scopeFromText(text: string): Scope {
  const decided = (builds: Builds, reason: string): Scope => ({ builds, decided_by: 'requirements', reason });
  const elsewhere = without(text, NO_UI, NO_API, LEAVES_UI, LEAVES_API, USES_API);
  const leavesUi = LEAVES_UI.test(text) && !WORKS_ON_UI.test(elsewhere);
  const leavesApi = (LEAVES_API.test(text) || (USES_API.test(text) && UI.test(text) && !/\bendpoints?\b/i.test(elsewhere))) && !WORKS_ON_API.test(elsewhere);
  const [noUi, noApi] = [NO_UI.test(text) || leavesUi, NO_API.test(text) || leavesApi];
  if (noUi && !noApi) return decided('backend', 'The requirements ask for no user interface.');
  if (noApi && !noUi) return decided('frontend', 'The requirements ask for no new API.');
  if (API.test(text) && !UI.test(text)) return decided('backend', 'The requirements describe an API and mention no user interface.');
  return decided('both', 'The requirements need a user interface and an API.');
}

/** The request as short statements: its lines, or the sentences of a single paragraph. */
export function statements(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6})\s+/, '').trim()).filter(Boolean);
  const parts = lines.length > 1 ? lines : (lines[0] ?? '').split(/(?<=[.!?])\s+/);
  return parts.map((p) => p.trim()).filter(Boolean).slice(0, 8);
}

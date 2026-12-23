/** Which parts of a product an iteration builds: the backend, the frontend or both. Decided once, from the requirements. */
import type { RepositoryRole } from '../live/repositories.ts';
import type { IterationDoc } from './types.ts';

export type Builds = 'both' | RepositoryRole;
export interface Scope {
  builds: Builds;
  decided_by: 'requirements' | 'person';
  reason: string;
}

/** Iterations from before there was a scope build both. */
export function rolesOf(doc: Pick<IterationDoc, 'scope'>): RepositoryRole[] {
  const builds = doc.scope?.builds ?? 'both';
  return builds === 'both' ? ['backend', 'frontend'] : [builds];
}

const NO_UI = /\b(?:no|without(?: an?| any)?|not? (?:need|require)s?(?: an?| any)?|excluding(?: the)?) (?:\w+ )?(?:ui|user interface|front-?end|web ?page|screens?|pages?)\b|\b(?:api|back-?end|service)[ -]only\b|\bonly (?:an? |the )?(?:rest )?(?:api|back-?end)\b|\bheadless\b/i;
const NO_API = /\b(?:no|without(?: an?| any)?|not? (?:need|require)s?(?: an?| any)?|excluding(?: the)?) (?:\w+ )?(?:api|back-?end)\b|\b(?:ui|front-?end)[ -]only\b|\bonly (?:an? |the )?(?:ui|front-?end|web ?page)\b|\bstatic (?:web ?)?(?:site|page)s?\b/i;
const USES_API = /\b(?:uses?|using|calls?|from|against|with|on top of) (?:an?|the|our) (?:already )?existing (?:rest )?(?:api|back-?end)\b/i;
const UI = /\b(?:ui|ux|user interface|front-?end|web ?(?:page|site|app)s?|pages?|screens?|forms?|buttons?|browsers?|dashboards?|menus?|dialogs?|responsive|spa|react|angular|vue)\b/i;
const API = /\b(?:apis?|endpoints?|back-?end|rest|graphql|micro-?services?|batch|scheduled|cron|webhooks?|message queues?|kafka|stored procedures?|pl\/sql)\b/i;

/** Reads the scope from words. It leaves a part out only when the text gives a reason to; in doubt it is both. */
export function scopeFromText(text: string): Scope {
  const decided = (builds: Builds, reason: string): Scope => ({ builds, decided_by: 'requirements', reason });
  const [noUi, noApi] = [NO_UI.test(text), NO_API.test(text) || (USES_API.test(text) && UI.test(text) && !/\bendpoints?\b/i.test(text))];
  if (noUi && !noApi) return decided('backend', 'The requirements ask for no user interface.');
  if (noApi && !noUi) return decided('frontend', 'The requirements ask for no new API.');
  if (API.test(text) && !UI.test(text)) return decided('backend', 'The requirements describe an API and mention no user interface.');
  return decided('both', 'The requirements need a user interface and an API.');
}

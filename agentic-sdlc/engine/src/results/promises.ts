/**
 * What each approved requirement promises, and what a person would notice if it were broken.
 * The requirements stage returns them, the document shows them, and G1 approves them with the rest.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const RequirementPromise = z.strictObject({
  id: z.string().regex(/^REQ-\d{3,}$/, 'a requirement id looks like REQ-001'),
  text: z.string().trim().min(1).max(400),
  /** What a person would see if this requirement were broken. */
  broken_when: z.string().trim().min(1).max(400),
});
export type RequirementPromise = z.output<typeof RequirementPromise>;

const idsIn = (document: string) => new Set(document.match(/\bREQ-\d{3,}\b/g) ?? []);

/** Null when every requirement of the document has one promise, and every promise a requirement. */
export function promisesProblem(document: string, promises: readonly RequirementPromise[]): string | null {
  const written = idsIn(document);
  const promised = new Set<string>();
  for (const { id } of promises) {
    if (!written.has(id)) return `${id} is not in the requirements document`;
    if (promised.has(id)) return `${id} is listed twice`;
    promised.add(id);
  }
  const left = [...written].filter((id) => !promised.has(id));
  return left.length > 0 ? `${left.join(', ')} ${left.length === 1 ? 'is' : 'are'} in the document without saying when it is broken` : null;
}

/** The part of the document in which a person reads and approves the promises. */
export function renderPromises(promises: readonly RequirementPromise[]): string {
  const line = (text: string) => text.replace(/\s+/g, ' ');
  return `## How you would notice that a requirement is broken\n\n${promises.map((p) => `- **${p.id}**: ${line(p.broken_when)}`).join('\n')}`;
}

/** Identifies what was promised. Another sentence is another promise. */
export function requirementSha({ id, text, broken_when }: RequirementPromise): string {
  return createHash('sha256').update(JSON.stringify([id, text, broken_when])).digest('hex');
}

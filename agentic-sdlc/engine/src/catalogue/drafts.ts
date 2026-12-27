/**
 * What an architecture design says about the services it creates or extends.
 *
 * It is one fenced block in the design, as the work packages are in the plan. A person therefore approves at G3 exactly
 * what goes into the service catalogue once the code is merged.
 */
import { z } from 'zod';
import { OpenApi, cleanContract, endpointsOf, securityOf } from './openapi.ts';

const text = z.string().trim().min(1);
/** A path inside the repository, or nothing for its root. */
const inside = z.string().max(300).regex(/^(?![/\\])(?!.*[\\:\0])(?!(?:.*\/)?\.\.?(?:\/|$)).*$/, 'expected a path inside the repository');
export const ServiceName = text.max(80).regex(/^[^\r\n`"<>]+$/, 'a name is one line without quotes');

export const ServiceDraft = z.strictObject({
  /** The id in the catalogue when an existing service is extended, else null. */
  service_id: text.nullable(),
  name: ServiceName,
  description: text.max(1500),
  capabilities: z.array(text.max(200)).max(20),
  /** Where its code is in the backend repository. Empty for the whole repository. */
  directory: inside,
  /** Where the repository keeps the contract. */
  contract_path: inside.regex(/\.(json|ya?ml)$/i, 'expected a .json or .yaml file'),
  /** How callers are authenticated and what they may do, in words. */
  security: text.max(1500),
  openapi: OpenApi,
});
export type ServiceDraft = z.output<typeof ServiceDraft>;

const FENCE = '```json service-catalogue';
const BLOCK = /^```json service-catalogue\n([\s\S]*?)\n```$/gm;
/** Takes the marker out of text that comes from somewhere else, so there is only ever one block. */
export const withoutMarker = (document: string): string => document.replaceAll(FENCE, '```json');

const cell = (value: string) => value.replace(/\s+/g, ' ').replaceAll('|', '/').trim();

export function renderDrafts(drafts: readonly ServiceDraft[]): string {
  const clean = drafts.map((d) => ({ ...d, openapi: cleanContract(d.openapi) }));
  return [
    '## Service catalogue',
    'This goes into the service catalogue when the code is merged.',
    ...clean.flatMap((d) => {
      const endpoints = endpointsOf(d.openapi);
      return [
        `### ${d.name} (${d.service_id === null ? 'new service' : 'existing service, extended'})`,
        d.description,
        `Security: ${[...securityOf(d.openapi), cell(d.security)].join('. ')}`,
        endpoints.length > 0 ? `| Method | Path | What it does |\n|---|---|---|\n${endpoints.map((e) => `| ${e.method} | ${cell(e.path)} | ${cell(e.summary)} |`).join('\n')}` : 'It has no HTTP endpoints.',
      ];
    }),
    `${FENCE}\n${JSON.stringify(clean, null, 2)}\n\`\`\``,
  ].join('\n\n');
}

export function parseDrafts(document: string): ServiceDraft[] {
  const blocks = [...document.matchAll(BLOCK)];
  const body = blocks[0]?.[1];
  if (body === undefined || blocks.length > 1) return [];
  return z.array(ServiceDraft).parse(JSON.parse(body));
}

/** What is wrong with the drafts, given the service the work was decided to extend, or the folder decided for a new one. */
export function draftProblems(drafts: readonly ServiceDraft[], extend: string | null, folder?: string): string[] {
  const problems: string[] = [];
  if (extend !== null && !drafts.some((d) => d.service_id === extend)) problems.push(`the services do not include ${extend}, which this work extends`);
  for (const d of drafts) if (d.service_id !== null && d.service_id !== extend) problems.push(`${d.name} names the service ${d.service_id}, which this work does not extend`);
  if (folder !== undefined && !drafts.some((d) => d.service_id === null && d.directory.replace(/\/$/, '') === folder)) problems.push(`no new service is in ${folder}, the directory a person approved for it`);
  if (new Set(drafts.map((d) => d.contract_path)).size < drafts.length) problems.push('two services have the same contract_path');
  if (new Set(drafts.map((d) => d.name.toLowerCase())).size < drafts.length) problems.push('two services have the same name');
  return problems;
}

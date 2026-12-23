/** API contracts as OpenAPI 3 documents: reading them safely and saying in short what is in them. */
import { parse } from 'yaml';
import { z } from 'zod';
import { redactSecrets } from '../platform/redaction.ts';

/** Larger than any contract a person would read, small enough to keep every version. */
export const MAX_CONTRACT_CHARS = 1_000_000;
const text = z.string().trim().min(1);

export const OpenApi = z.looseObject({
  openapi: z.string().regex(/^3\.\d+(\.\d+)?$/, 'expected an OpenAPI 3 document'),
  info: z.looseObject({ title: text, version: text }),
  paths: z.record(z.string(), z.unknown()),
});
export type OpenApi = z.output<typeof OpenApi>;

export interface Endpoint { method: string; path: string; summary: string }
const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'] as const;
type Loose = Record<string, unknown>;
const object = (value: unknown): Loose => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Loose : {});
const words = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** An address without a user name or password. */
function plainAddress(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1');
}

/** The contract without anything that looks like a credential. */
export function cleanContract(document: OpenApi): OpenApi {
  const clean = JSON.parse(redactSecrets(JSON.stringify(document))) as OpenApi;
  if (Array.isArray(clean.servers)) clean.servers = clean.servers.map((s) => ({ ...object(s), ...(typeof object(s).url === 'string' ? { url: plainAddress(object(s).url as string) } : {}) }));
  return clean;
}

/** Reads JSON or YAML. What is not an OpenAPI 3 document is refused with the reason. */
export function parseContract(source: string): { ok: true; document: OpenApi } | { ok: false; message: string } {
  if (source.length > MAX_CONTRACT_CHARS) return { ok: false, message: 'The contract is too large to keep.' };
  let raw: unknown;
  try {
    raw = parse(source, { maxAliasCount: 100 });
    // YAML can build an object that contains itself, or one that is far larger than its text.
    if (JSON.stringify(raw).length > MAX_CONTRACT_CHARS) return { ok: false, message: 'The contract is too large to keep.' };
  } catch {
    return { ok: false, message: 'The contract is neither valid JSON nor valid YAML.' };
  }
  const { info } = object(raw);
  // `version: 1.0` is a number in YAML.
  if (typeof object(info).version === 'number') (info as Loose).version = String(object(info).version);
  const parsed = OpenApi.safeParse(raw);
  if (!parsed.success) return { ok: false, message: `The contract is not an OpenAPI 3 document: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'document'}: ${i.message}`).join('; ')}` };
  return { ok: true, document: cleanContract(parsed.data) };
}

export function endpointsOf(document: OpenApi | null): Endpoint[] {
  return Object.entries(document?.paths ?? {}).filter(([path]) => path.startsWith('/')).flatMap(([path, item]) =>
    METHODS.filter((m) => typeof object(item)[m] === 'object').map((m) => {
      const operation = object(object(item)[m]);
      return { method: m.toUpperCase(), path, summary: words(operation.summary) || words(operation.description).slice(0, 160) };
    }));
}

/** How a caller proves who it is, in words. */
export function securityOf(document: OpenApi | null): string[] {
  return Object.entries(object(object(document?.components).securitySchemes)).map(([name, value]) => {
    const s = object(value);
    switch (s.type) {
      case 'http': return `${name}: HTTP ${words(s.scheme) || 'authentication'}${words(s.bearerFormat) ? ` (${words(s.bearerFormat)})` : ''}`;
      case 'apiKey': return `${name}: API key in the ${words(s.in)} ${words(s.name)}`;
      case 'oauth2': return `${name}: OAuth 2 (${Object.keys(object(s.flows)).join(', ') || 'no flow given'})`;
      case 'openIdConnect': return `${name}: OpenID Connect`;
      case 'mutualTLS': return `${name}: mutual TLS`;
      default: return name;
    }
  });
}

export const serversOf = (document: OpenApi | null): string[] =>
  (Array.isArray(document?.servers) ? document.servers : []).map((s) => words(object(s).url)).filter(Boolean);

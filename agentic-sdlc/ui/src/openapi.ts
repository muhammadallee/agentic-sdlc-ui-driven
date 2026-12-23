/** Reads an OpenAPI 3 document for the page. The document may hold anything, so nothing about its shape is taken for granted. */
type Loose = Record<string, unknown>;
const object = (value: unknown): Loose => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Loose : {});
const words = (value: unknown): string => (typeof value === 'string' ? value : '');
const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'];

export interface Field { name: string; type: string; required: boolean; about: string; depth: number }
export interface Payload { title: string; about: string; media: string; fields: Field[] }
export interface Operation { key: string; method: string; path: string; summary: string; about: string; security: string; parameters: Field[]; payloads: Payload[] }

/** Follows a reference inside the document. References to other files and addresses are never followed. */
function resolve(document: Loose, value: unknown, hops = 0): Loose {
  const at = object(value);
  if (typeof at.$ref !== 'string') return at;
  if (hops > 20 || !at.$ref.startsWith('#/')) return {};
  const target = at.$ref.slice(2).split('/').reduce<unknown>((o, key) => object(o)[key.replaceAll('~1', '/').replaceAll('~0', '~')], document);
  return resolve(document, target, hops + 1);
}
function typeOf(document: Loose, raw: unknown): string {
  const ref = object(raw).$ref;
  const s = resolve(document, raw);
  const name = typeof ref === 'string' ? ref.split('/').at(-1) ?? '' : '';
  if (s.items) return `list of ${typeOf(document, s.items)}`;
  const type = Array.isArray(s.type) ? s.type.map(String).join(' or ') : words(s.type);
  if (Array.isArray(s.enum)) return s.enum.slice(0, 8).map(String).join(' | ');
  return name || [type || (s.properties ? 'object' : 'any'), words(s.format)].filter(Boolean).join(', ');
}
const MAX_FIELDS = 120;
/** The fields of a payload, with the ones inside them below. A schema that contains itself stops at the third level. */
function fieldsOf(document: Loose, raw: unknown, depth = 0, into: Field[] = []): Field[] {
  let s = resolve(document, raw);
  if (s.items) s = resolve(document, s.items);
  for (const part of [s.allOf, s.oneOf, s.anyOf]) if (Array.isArray(part)) for (const one of part) fieldsOf(document, one, depth, into);
  const required = Array.isArray(s.required) ? s.required : [];
  for (const [name, value] of Object.entries(object(s.properties))) {
    if (into.length >= MAX_FIELDS) break;
    into.push({ name, type: typeOf(document, value), required: required.includes(name), about: words(resolve(document, value).description), depth });
    if (depth < 2) fieldsOf(document, value, depth + 1, into);
  }
  return into;
}
function payloads(document: Loose, title: string, raw: unknown): Payload[] {
  const at = resolve(document, raw);
  const content = Object.entries(object(at.content));
  const about = words(at.description);
  if (content.length === 0) return [{ title, about, media: '', fields: [] }];
  return content.map(([media, value]) => {
    const { schema } = object(value);
    return { title, about, media: `${media}, ${typeOf(document, schema)}`, fields: fieldsOf(document, schema) };
  });
}
function securityText(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length === 0) return 'Open to everyone';
  return raw.map((one) => Object.entries(object(one)).map(([name, scopes]) => `${name}${Array.isArray(scopes) && scopes.length > 0 ? ` (${scopes.map(String).join(', ')})` : ''}`).join(' and ') || 'no sign-in').join(' or ');
}

export function operationsOf(contract: Record<string, unknown> | null): Operation[] {
  const document = object(contract);
  return Object.entries(object(document.paths)).filter(([path]) => path.startsWith('/')).flatMap(([path, value]) => {
    const item = resolve(document, value);
    return METHODS.filter((m) => typeof item[m] === 'object').map((m) => {
      const o = object(item[m]);
      const parameters = [...(Array.isArray(item.parameters) ? item.parameters : []), ...(Array.isArray(o.parameters) ? o.parameters : [])].map((p) => resolve(document, p));
      return {
        key: `${m} ${path}`, method: m.toUpperCase(), path, summary: words(o.summary), about: words(o.description), security: securityText(o.security ?? document.security),
        parameters: parameters.map((p) => ({ name: `${words(p.name)} (${words(p.in)})`, type: typeOf(document, p.schema), required: p.required === true, about: words(p.description), depth: 0 })),
        payloads: [...(o.requestBody ? payloads(document, 'Request', o.requestBody) : []), ...Object.entries(object(o.responses)).flatMap(([status, r]) => payloads(document, `Response ${status}`, r))],
      };
    });
  });
}

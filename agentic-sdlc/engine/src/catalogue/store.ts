/**
 * The service catalogue: every service that was built or pointed at, over all workspaces, with every version of its API
 * contract. All functions that write have to run inside a transaction of the engine.
 */
import { z } from 'zod';
import { EngineError } from '../engine/errors.ts';
import type { Db } from '../journal/db.ts';
import { ServiceName, type ServiceDraft } from './drafts.ts';
import { cleanContract, endpointsOf, parseContract, securityOf, serversOf, type Endpoint, type OpenApi } from './openapi.ts';

export interface ServiceHistory {
  change: 'created' | 'extended' | 'linked' | 'edited';
  at: string;
  /** The iteration that did it, or who. */
  iteration_id: string | null;
  title: string;
}
export interface Service {
  id: string;
  revision: number;
  name: string;
  description: string;
  capabilities: string[];
  security: string;
  /** Where its code is in the repository. Empty for the whole repository. */
  directory: string;
  contract_path: string;
  workspace_id: string;
  /** Comes from a practice run, so there is no such service. A live iteration is never shown it. */
  simulated: boolean;
  /** Set for existing source and by people. Otherwise the addresses follow from the workspace. */
  repository_url: string | null;
  gitlab_project_url: string | null;
  /** Where it runs, as a person entered it. */
  urls: { name: string; url: string }[];
  history: ServiceHistory[];
  created_at: string;
  updated_at: string;
}
export interface ContractVersion {
  version: number;
  /** `code`: read from the merged code. `design`: from the approved design. `person`: entered on the page. */
  source: 'code' | 'design' | 'person';
  iteration_id: string | null;
  created_at: string;
}
export interface ServiceView extends Service {
  workspace_name: string;
  endpoints: Endpoint[];
  security_schemes: string[];
  servers: string[];
  contract_version: number | null;
}
export interface ServiceDetail extends ServiceView {
  contract: OpenApi | null;
  versions: ContractVersion[];
}

/** Its code was there before this tool worked on it, so nobody has approved a design or a baseline of it here. */
export const holdsExistingCode = (service: Pick<Service, 'history'>): boolean => service.history[0]?.change === 'linked';

/** One spelling for the ways to write the address of a repository. */
export function repositoryKey(address: string): string {
  const scp = /^[\w.-]+@([\w.-]+):(?!\/\/)(.+)$/.exec(address);
  let key = scp ? `${scp[1] ?? ''}/${scp[2] ?? ''}` : address;
  if (/^(?:https?|ssh|git):\/\//i.test(address)) {
    try {
      const url = new URL(address);
      key = `${url.hostname}${/^https?:$/.test(url.protocol) && url.port ? `:${url.port}` : ''}${url.pathname}`;
    } catch { /* Compared as it is written. */ }
  }
  return key.replaceAll('\\', '/').replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();
}

const text = z.string().trim().min(1);
const web = z.string().trim().max(500).regex(/^https?:\/\/[^\s@/]+(?:\/[^\s]*)?$/i, 'enter a web address without a user name or password');
const repository = text.max(500).regex(/^(?!https?:\/\/[^/]*@)(?![a-z+]+:\/\/[^/@]*:[^/@]*@)[^\s]+$/i, 'enter a repository address without a password');
export const ServiceEdit = z.strictObject({
  expected_revision: z.int().nonnegative(),
  name: ServiceName.optional(),
  description: text.max(1500).optional(),
  capabilities: z.array(text.max(200)).max(20).optional(),
  security: z.string().trim().max(1500).optional(),
  urls: z.array(z.strictObject({ name: text.max(60), url: web })).max(10).optional(),
  /** Null goes back to what follows from the workspace. */
  repository_url: repository.nullable().optional(),
  gitlab_project_url: web.nullable().optional(),
  /** An OpenAPI 3 document as JSON or YAML. */
  contract: z.string().min(1).optional(),
});

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '') || 'service';

export interface CatalogueOptions {
  db: Db;
  now: () => string;
  workspace: (id: string) => { name: string; repository_url: string | null; gitlab_project_url: string | null };
}
export type NewContract = { document: OpenApi; source: ContractVersion['source'] } | null;

export function serviceCatalogue({ db, now, workspace }: CatalogueOptions) {
  const sql = {
    all: db.prepare<[], { doc: string }>('SELECT doc FROM services ORDER BY rowid'),
    get: db.prepare<[string], { doc: string }>('SELECT doc FROM services WHERE id = ?'),
    put: db.prepare<[string, string]>('INSERT INTO services (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc'),
    latest: db.prepare<[string], { version: number; document: string }>('SELECT version, document FROM service_contracts WHERE service_id = ? ORDER BY version DESC LIMIT 1'),
    versions: db.prepare<[string], ContractVersion>('SELECT version, source, iteration_id, created_at FROM service_contracts WHERE service_id = ? ORDER BY version DESC'),
    version: db.prepare<[string, number], { document: string }>('SELECT document FROM service_contracts WHERE service_id = ? AND version = ?'),
    dropContracts: db.prepare<[string]>('DELETE FROM service_contracts WHERE service_id = ?'),
    addVersion: db.prepare<[string, number, string, string | null, string, string]>('INSERT INTO service_contracts (service_id, version, source, iteration_id, created_at, document) VALUES (?, ?, ?, ?, ?, ?)'),
  };
  const services = () => sql.all.all().map((r) => JSON.parse(r.doc) as Service);
  const find = (id: string): Service | null => {
    const row = sql.get.get(id);
    return row ? JSON.parse(row.doc) as Service : null;
  };
  const need = (id: string): Service => {
    const service = find(id);
    if (!service) throw new EngineError('not_found', `service ${id} is not in the catalogue`);
    return service;
  };
  function current(id: string): { version: number; document: OpenApi } | null {
    const row = sql.latest.get(id);
    return row ? { version: row.version, document: JSON.parse(row.document) as OpenApi } : null;
  }
  function view(service: Service): ServiceView {
    const contract = current(service.id);
    const from = workspace(service.workspace_id);
    return {
      ...service, workspace_name: from.name,
      repository_url: service.repository_url ?? from.repository_url, gitlab_project_url: service.gitlab_project_url ?? from.gitlab_project_url,
      endpoints: endpointsOf(contract?.document ?? null), security_schemes: securityOf(contract?.document ?? null), servers: serversOf(contract?.document ?? null),
      contract_version: contract?.version ?? null,
    };
  }
  function save(service: Service): Service {
    const saved = { ...service, revision: service.revision + 1, updated_at: now() };
    sql.put.run(saved.id, JSON.stringify(saved));
    return saved;
  }
  /** Keeps a contract as a new version, unless nothing in it changed. */
  function keep(id: string, contract: NewContract, iterationId: string | null): void {
    if (!contract) return;
    const document = JSON.stringify(cleanContract(contract.document));
    const last = sql.latest.get(id);
    if (last?.document !== document) sql.addVersion.run(id, (last?.version ?? 0) + 1, contract.source, iterationId, now(), document);
  }
  function add(input: Omit<Service, 'id' | 'revision' | 'created_at' | 'updated_at' | 'urls' | 'gitlab_project_url'>, id?: string): Service {
    const base = id ?? slugOf(input.name);
    let free = base;
    for (let n = 2; find(free); n++) free = `${base}-${n}`;
    return save({ ...input, id: free, revision: 0, urls: [], gitlab_project_url: null, created_at: now(), updated_at: now() });
  }

  return {
    list: (): ServiceView[] => services().map(view),
    /** What an iteration may be told about: a live one never hears of a service from a practice run. */
    offeredTo: (mode: 'simulated' | 'live' | undefined): ServiceView[] => services().filter((s) => mode !== 'live' || !s.simulated).map(view),
    contract: (id: string): OpenApi | null => current(id)?.document ?? null,
    detail(id: string): ServiceDetail {
      const service = need(id);
      return { ...view(service), contract: current(id)?.document ?? null, versions: sql.versions.all(id) };
    },
    contractVersion(id: string, version: number): OpenApi {
      const row = sql.version.get(id, version);
      if (!row) throw new EngineError('not_found', 'that version of the contract does not exist');
      return JSON.parse(row.document) as OpenApi;
    },

    edit(id: string, raw: unknown, actor: string): Service {
      const parsed = ServiceEdit.safeParse(raw);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.') || 'service'}: ${i.message}`).join('; '));
      const { expected_revision, contract, ...changes } = parsed.data;
      const service = need(id);
      if (service.revision !== expected_revision) throw new EngineError('conflict', `${service.name} has changed since you opened it. Look at it again before you change it.`);
      if (contract !== undefined) {
        const read = parseContract(contract);
        if (!read.ok) throw new EngineError('invalid', read.message);
        keep(id, { document: read.document, source: 'person' }, null);
      }
      const given = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) as Partial<Service>;
      return save({ ...service, ...given, history: [...service.history, { change: 'edited', at: now(), iteration_id: null, title: actor }] });
    },

    /** Existing source of a workspace is a service that is already there. Null when it is known already. */
    link(input: { workspace_id: string; name: string; remote: string; about: string; contract: NewContract; contract_path: string | null }): Service | null {
      const mine = services().filter((s) => s.workspace_id === input.workspace_id && !s.simulated);
      const known = mine.filter((s) => { const url = view(s).repository_url; return url !== null && repositoryKey(url) === repositoryKey(input.remote); });
      const only = known.length === 1 ? known[0] : undefined;
      if (known.length > 0) {
        if (!only || !input.contract || current(only.id)) return null;
        keep(only.id, input.contract, null);
        return save({ ...only, contract_path: input.contract_path ?? only.contract_path });
      }
      const history: ServiceHistory[] = [{ change: 'linked', at: now(), iteration_id: null, title: 'Existing source' }];
      const facts = { name: input.name, description: input.about, repository_url: input.remote, contract_path: input.contract_path ?? 'openapi.json', history };
      // Another source was chosen before anything was built on the first one, so that one was a mistake.
      const untouched = mine.find((s) => s.repository_url !== null && s.history.every((h) => h.change === 'linked'));
      if (untouched) sql.dropContracts.run(untouched.id);
      const service = untouched ? save({ ...untouched, ...facts })
        : add({ ...facts, capabilities: [], security: '', directory: '', workspace_id: input.workspace_id, simulated: false });
      keep(service.id, input.contract, null);
      return service;
    },

    /** Takes over what a finished iteration built. */
    publish(input: { iteration: { id: string; title: string; workspace_id: string; simulated: boolean }; draft: Omit<ServiceDraft, 'openapi'>; contract: NewContract; keepWords?: boolean }): Service | null {
      const { iteration, draft } = input;
      const same = (s: Service) => s.workspace_id === iteration.workspace_id;
      const asked = draft.service_id === null ? null : find(draft.service_id);
      const existing = (asked && same(asked) ? asked : null)
        ?? services().find((s) => same(s) && s.simulated === iteration.simulated && s.name.toLowerCase() === draft.name.toLowerCase()) ?? null;
      // A practice run built nothing, so it must not change what is said about a real service.
      if (existing && iteration.simulated && !existing.simulated) return null;
      const entry = (change: ServiceHistory['change']): ServiceHistory => ({ change, at: now(), iteration_id: iteration.id, title: iteration.title });
      if (existing?.history.some((h) => h.iteration_id === iteration.id)) return null;
      const { name, description, capabilities, security, directory, contract_path } = draft;
      const service = existing
        ? save({ ...existing, ...(input.keepWords ? {} : { name, description, capabilities, security, directory, contract_path }), history: [...existing.history, entry('extended')] })
        : add({ name, description, capabilities, security, directory, contract_path, workspace_id: iteration.workspace_id, simulated: iteration.simulated, repository_url: null, history: [entry('created')] }, draft.service_id ?? undefined);
      keep(service.id, input.contract, iteration.id);
      return service;
    },
  };
}
export type Catalogue = ReturnType<typeof serviceCatalogue>;

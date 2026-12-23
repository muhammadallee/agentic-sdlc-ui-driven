/**
 * GitLab provisioning for one workspace: checks who is asking, finds the stored token for the
 * configured host, and keeps verified remote ids in the journal.
 */
import { z } from 'zod';
import { EngineError } from '../engine/errors.ts';
import type { Actor } from '../engine/types.ts';
import type { Db } from '../journal/db.ts';
import { createGitLabClient, GitLabError, parseBaseUrl, type GitLabClient } from './client.ts';
import type { GitLabCheck, SharedGitLab } from '../engine/connections.ts';
import { pushEmptyMaster } from './initial-commit.ts';
import { applyProvisioning, previewProvisioning, type IdStore, type ProvisionPlan, type ProvisionRequest } from './provision.ts';

export interface GitLabOptions {
  /** The stored token for a GitLab origin (scheme, host and port), or null if there is none. */
  tokenFor(origin: string): Promise<string | null>;
  /** The token used to tag and publish releases. Kept apart from the provisioning token. */
  releaseTokenFor?(origin: string): Promise<string | null>;
  pushMaster?(remote: string, token: string): Promise<void>;
}

export interface Repositories {
  base_url: string | null;
  group_id: number | null;
  /** The product's group and the projects in it by their readable paths, once GitLab has named them. */
  group_path: string | null;
  projects: { role: string; project_id: number; path: string | null; web_url: string | null }[];
  /** True once an apply has run to the end. Ids alone only say how far it got. */
  complete: boolean;
}

export interface WorkspaceGitLab {
  repositories(workspaceId: string): Repositories;
  /** The same, asking GitLab for the names once if an earlier version did not keep them. */
  describe(workspaceId: string): Promise<Repositories>;
  /** Whether the shared server, the stored tokens and the parent group are ready for a workspace. */
  check(actor: Actor, shared: SharedGitLab): Promise<GitLabCheck>;
  /** Paths of the groups the stored token may work in, for choosing a parent group. */
  groups(actor: Actor, baseUrl: string): Promise<string[]>;
  preview(actor: Actor, workspaceId: string, input: unknown): Promise<ProvisionPlan>;
  apply(actor: Actor, workspaceId: string, input: unknown): Promise<Repositories>;
}

const segment = z.string().regex(/^[A-Za-z0-9][\w.-]*$/, 'use letters, numbers, dots, dashes and underscores');
const Input = z.strictObject({
  base_url: z.string(),
  parent_group: z.string().regex(/^[A-Za-z0-9][\w.-]*(\/[A-Za-z0-9][\w.-]*)*$/, 'enter a group path such as my-org/products'),
  group: segment,
  create_group_if_missing: z.boolean(),
  projects: z.array(z.strictObject({ role: z.enum(['orchestration', 'frontend', 'backend']), path: segment, bind_project_id: z.int().positive().optional(),
    /** The project's full path, for one that already exists and is known by its address. */
    bind_path: z.string().regex(/^[A-Za-z0-9][\w.-]*(\/[A-Za-z0-9][\w.-]*)+$/, 'enter a project path such as my-org/shop/api').optional() }))
    .min(1)
    .refine((items) => new Set(items.map((p) => p.role)).size === items.length, 'each role can appear once'),
});
/** Earlier versions kept a path under `group` that they took from a project, which can be in a group of someone else. */
const OWN_GROUP = 'own-group';
const ApplyInput = Input.extend({ confirm: z.string().regex(/^[0-9a-f]{64}$/) });

function translate(e: unknown): never {
  if (e instanceof GitLabError) {
    if (e.kind === 'malformed_url') throw new EngineError('invalid', e.message);
    if (e.kind === 'conflict') throw new EngineError('conflict', e.message);
    throw new EngineError('policy', e.message);
  }
  throw e;
}

export function workspaceGitLab(
  db: Db,
  options: GitLabOptions | undefined,
  hooks: { workspaceName: (id: string) => string; record: (actor: Actor, workspaceId: string, data: Record<string, unknown>) => void },
): WorkspaceGitLab {
  const get = db.prepare<[string, string], { value: string }>('SELECT value FROM gitlab_bindings WHERE workspace_id = ? AND key = ?');
  const all = db.prepare<[string], { key: string; value: string }>('SELECT key, value FROM gitlab_bindings WHERE workspace_id = ? ORDER BY key');
  const put = db.prepare<[string, string, string]>('INSERT INTO gitlab_bindings (workspace_id, key, value) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value');
  const drop = db.prepare<[string, string]>('DELETE FROM gitlab_bindings WHERE workspace_id = ? AND key = ?');
  const busy = new Set<string>();

  function repositories(workspaceId: string): Repositories {
    hooks.workspaceName(workspaceId);
    const result: Repositories = { base_url: null, group_id: null, group_path: null, projects: [], complete: false };
    const rows = all.all(workspaceId);
    const paths = new Map(rows.filter((r) => r.key.startsWith('path:')).map((r) => [r.key.slice(5), r.value]));
    const base = rows.find((r) => r.key === 'base_url')?.value;
    for (const { key, value } of rows) {
      if (key === 'base_url') result.base_url = value;
      else if (key === 'complete') result.complete = true;
      else if (key === 'group') result.group_id = Number(value);
      else if (key.startsWith('project:')) {
        const role = key.slice(8);
        const path = paths.get(role) ?? null;
        result.projects.push({ role, project_id: Number(value), path, web_url: path && base ? `${base}/${path}` : null });
      }
    }
    result.group_path = paths.get(OWN_GROUP) ?? null;
    return result;
  }

  /** Keeps the readable paths. A name that cannot be read now is asked for again later. */
  async function rememberPaths(workspaceId: string, client: GitLabClient): Promise<void> {
    /** The answer can arrive after another project took the role. */
    const keep = (idKey: string, id: number, name: string, path: string) => {
      if (Number(get.get(workspaceId, idKey)?.value) === id) put.run(workspaceId, name, path);
    };
    const { group_id, projects } = repositories(workspaceId);
    for (const { role, project_id } of projects) {
      const project = await client.project(project_id);
      if (project) keep(`project:${role}`, project_id, `path:${role}`, project.path_with_namespace);
    }
    // Asked for by its own id: a project that was bound can be in a group of someone else.
    const group = group_id === null ? null : await client.group(String(group_id));
    if (group && group_id !== null) keep('group', group_id, `path:${OWN_GROUP}`, group.full_path);
  }

  async function connect(workspaceId: string, input: z.infer<typeof Input>) {
    let origin: string;
    try {
      // Validates the URL before a token is looked up for it.
      createGitLabClient({ baseUrl: input.base_url, token: 'unused' });
      origin = new URL(input.base_url).origin;
    } catch (e) {
      return translate(e);
    }
    const bound = get.get(workspaceId, 'base_url')?.value;
    if (bound !== undefined && bound !== input.base_url) throw new EngineError('conflict', `this workspace is bound to ${bound}`);
    const token = await options?.tokenFor(origin);
    if (!token) throw new EngineError('policy', `no GitLab token is stored for ${origin}. Add one with: node scripts/gitlab-token.mjs ${origin}`);
    const client: GitLabClient = createGitLabClient({ baseUrl: input.base_url, token });
    const store: IdStore = {
      get: (key) => {
        const row = get.get(workspaceId, key);
        return row ? Number(row.value) : null;
      },
      put: (key, id) => {
        const before = get.get(workspaceId, key)?.value;
        put.run(workspaceId, 'base_url', input.base_url);
        // The name that was kept belongs to the id that is replaced.
        if (before !== String(id)) drop.run(workspaceId, `path:${key === 'group' ? OWN_GROUP : key.replace(/^project:/, '')}`);
        put.run(workspaceId, key, String(id));
      },
      remove: (key) => void drop.run(workspaceId, key),
    };
    const projects: ProvisionRequest['projects'] = [];
    for (const p of input.projects) {
      let bindProjectId = p.bind_project_id;
      if (bindProjectId === undefined && p.bind_path) {
        const found = await client.project(p.bind_path).catch(translate);
        if (!found) throw new EngineError('policy', `The project ${p.bind_path} was not found, or this token cannot see it.`);
        bindProjectId = found.id;
      }
      projects.push({ role: p.role, path: p.path, bindProjectId });
    }
    const request: ProvisionRequest = {
      workspaceId, workspaceName: hooks.workspaceName(workspaceId), parentGroup: input.parent_group, group: input.group, createGroupIfMissing: input.create_group_if_missing,
      projects,
    };
    return { origin, token, client, store, request };
  }

  function authorize(actor: Actor): void {
    if (actor.role !== 'owner' && actor.role !== 'operator') throw new EngineError('forbidden', `role ${actor.role} may not provision GitLab projects`);
  }
  function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return parsed.data;
  }

  return {
    repositories,
    async describe(workspaceId) {
      const known = repositories(workspaceId);
      if (!known.complete || !known.base_url || (known.group_path && known.projects.every((p) => p.path))) return known;
      try {
        const token = await options?.tokenFor(new URL(known.base_url).origin);
        if (token) await rememberPaths(workspaceId, createGitLabClient({ baseUrl: known.base_url, token, timeoutMs: 5_000 }));
      } catch {
        // Only the names are missing. The page shows the ids instead.
      }
      return repositories(workspaceId);
    },
    async check(actor, shared) {
      authorize(actor);
      const steps: GitLabCheck['steps'] = [];
      const done = () => ({ ok: steps.every((s) => s.ok), steps });
      let origin: string;
      try {
        createGitLabClient({ baseUrl: shared.base_url, token: 'unused' });
        origin = new URL(shared.base_url).origin;
      } catch (e) {
        return translate(e);
      }
      const token = await options?.tokenFor(origin);
      steps.push({ name: 'Working token', ok: Boolean(token), detail: token ? 'Stored on this computer.' : `Not stored yet. Run: node scripts/gitlab-token.mjs ${origin}` });
      const release = await options?.releaseTokenFor?.(origin);
      // Only releases need it, so a missing one does not stop a workspace from being set up.
      const releaseStep = { name: 'Release token', ok: true, detail: release ? 'Stored on this computer.' : `Not stored. Needed before the first release: node scripts/gitlab-token.mjs ${origin} --release` };
      if (!token) {
        steps.push(releaseStep);
        return done();
      }
      try {
        const client = createGitLabClient({ baseUrl: shared.base_url, token, timeoutMs: 10_000 });
        const info = await client.token();
        const usable = info.active && info.scopes.includes('api');
        steps.push({ name: 'Connection', ok: usable, detail: usable ? 'GitLab accepts the token.' : 'GitLab answers, but the token has to be active and have the api scope.' });
        const parent = await client.group(shared.parent_group);
        steps.push({ name: 'Parent group', ok: Boolean(parent), detail: parent ? `${parent.full_path} was found.` : `${shared.parent_group} was not found, or this token cannot see it.` });
      } catch (e) {
        if (!(e instanceof GitLabError)) throw e;
        steps.push({ name: 'Connection', ok: false, detail: e.message });
      }
      steps.push(releaseStep);
      return done();
    },
    async groups(actor, baseUrl) {
      authorize(actor);
      try {
        const base = parseBaseUrl(baseUrl);
        const { origin } = new URL(base);
        const token = await options?.tokenFor(origin);
        if (!token) throw new EngineError('policy', `No GitLab token is stored for ${origin}. Add one with: node scripts/gitlab-token.mjs ${origin}`);
        return (await createGitLabClient({ baseUrl: base, token, timeoutMs: 10_000 }).groups()).map((g) => g.full_path).sort();
      } catch (e) {
        return translate(e);
      }
    },
    async preview(actor, workspaceId, raw) {
      authorize(actor);
      hooks.workspaceName(workspaceId);
      const { client, store, request } = await connect(workspaceId, parse(Input, raw));
      return previewProvisioning(client, request, store).catch(translate);
    },
    async apply(actor, workspaceId, raw) {
      authorize(actor);
      hooks.workspaceName(workspaceId);
      const { confirm, ...input } = parse(ApplyInput, raw);
      if (busy.has(workspaceId)) throw new EngineError('conflict', 'provisioning is already running for this workspace');
      busy.add(workspaceId);
      try {
        const { origin, token, client, store, request } = await connect(workspaceId, input);
        const push = options?.pushMaster ?? pushEmptyMaster;
        await applyProvisioning(client, request, confirm, store, (remote) => {
          // The clone URL comes from the server's answer. The token only goes to the configured origin.
          const target = new URL(remote);
          if (target.origin !== origin) throw new EngineError('policy', `GitLab returned a clone URL on ${target.host}, which is not the configured host. Nothing was pushed.`);
          return push(remote, token);
        }).catch(translate);
        put.run(workspaceId, 'complete', '1');
        await rememberPaths(workspaceId, client).catch(() => undefined);
        hooks.record(actor, workspaceId, { base_url: input.base_url, group: `${input.parent_group}/${input.group}` });
        return repositories(workspaceId);
      } finally {
        busy.delete(workspaceId);
      }
    },
  };
}

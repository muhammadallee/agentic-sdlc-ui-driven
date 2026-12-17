/**
 * GitLab provisioning for one workspace: checks who is asking, finds the stored token for the
 * configured host, and keeps verified remote ids in the journal.
 */
import { z } from 'zod';
import { EngineError } from '../engine/errors.ts';
import type { Actor } from '../engine/types.ts';
import type { Db } from '../journal/db.ts';
import { createGitLabClient, GitLabError, type GitLabClient } from './client.ts';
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
  projects: { role: string; project_id: number }[];
  /** True once an apply has run to the end. Ids alone only say how far it got. */
  complete: boolean;
}

export interface WorkspaceGitLab {
  repositories(workspaceId: string): Repositories;
  preview(actor: Actor, workspaceId: string, input: unknown): Promise<ProvisionPlan>;
  apply(actor: Actor, workspaceId: string, input: unknown): Promise<Repositories>;
}

const segment = z.string().regex(/^[A-Za-z0-9][\w.-]*$/, 'use letters, numbers, dots, dashes and underscores');
const Input = z.strictObject({
  base_url: z.string(),
  parent_group: z.string().regex(/^[A-Za-z0-9][\w.-]*(\/[A-Za-z0-9][\w.-]*)*$/, 'enter a group path such as my-org/products'),
  group: segment,
  create_group_if_missing: z.boolean(),
  projects: z.array(z.strictObject({ role: z.enum(['orchestration', 'frontend', 'backend']), path: segment, bind_project_id: z.int().positive().optional() }))
    .min(1)
    .refine((items) => new Set(items.map((p) => p.role)).size === items.length, 'each role can appear once'),
});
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
  hooks: { assertWorkspace: (id: string) => void; record: (actor: Actor, workspaceId: string, data: Record<string, unknown>) => void },
): WorkspaceGitLab {
  const get = db.prepare<[string, string], { value: string }>('SELECT value FROM gitlab_bindings WHERE workspace_id = ? AND key = ?');
  const all = db.prepare<[string], { key: string; value: string }>('SELECT key, value FROM gitlab_bindings WHERE workspace_id = ? ORDER BY key');
  const put = db.prepare<[string, string, string]>('INSERT INTO gitlab_bindings (workspace_id, key, value) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value');
  const busy = new Set<string>();

  function repositories(workspaceId: string): Repositories {
    hooks.assertWorkspace(workspaceId);
    const result: Repositories = { base_url: null, group_id: null, projects: [], complete: false };
    for (const { key, value } of all.all(workspaceId)) {
      if (key === 'base_url') result.base_url = value;
      else if (key === 'complete') result.complete = true;
      else if (key === 'group') result.group_id = Number(value);
      else if (key.startsWith('project:')) result.projects.push({ role: key.slice(8), project_id: Number(value) });
    }
    return result;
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
        put.run(workspaceId, 'base_url', input.base_url);
        put.run(workspaceId, key, String(id));
      },
    };
    const request: ProvisionRequest = {
      workspaceId, parentGroup: input.parent_group, group: input.group, createGroupIfMissing: input.create_group_if_missing,
      projects: input.projects.map((p) => ({ role: p.role, path: p.path, bindProjectId: p.bind_project_id })),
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
    async preview(actor, workspaceId, raw) {
      authorize(actor);
      hooks.assertWorkspace(workspaceId);
      const { client, store, request } = await connect(workspaceId, parse(Input, raw));
      return previewProvisioning(client, request, store).catch(translate);
    },
    async apply(actor, workspaceId, raw) {
      authorize(actor);
      hooks.assertWorkspace(workspaceId);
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
        hooks.record(actor, workspaceId, { base_url: input.base_url, group: `${input.parent_group}/${input.group}` });
        return repositories(workspaceId);
      } finally {
        busy.delete(workspaceId);
      }
    },
  };
}

/**
 * Export and import of an iteration between machines (plan section 8).
 *
 * The handoff file carries state, documents and counters. Code travels through git: the iteration
 * branch is pushed to `agentic-handoff/<id>` and the file records the exact commit. The file never
 * carries remote URLs, credentials or paths of the exporting machine.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { openCoordinator } from '../artifacts/coordinator.ts';
import { EngineError } from '../engine/errors.ts';
import { PhaseBlockedError } from '../engine/phase-runner.ts';
import type { IterationDoc, Workspace } from '../engine/types.ts';
import { ensureRepository, git, iterationBranch, repositoryPath, type RepositoryRole, type WorkspaceLiveConfig } from '../live/repositories.ts';
import { writeFileAtomic } from '../platform/atomic-write.ts';
import { resolveInside } from '../platform/paths.ts';
import { writerLease } from './lease.ts';

const text = z.string();
const Role = z.enum(['backend', 'frontend']);
const Bundle = z.strictObject({
  schema_version: z.literal(1),
  exported_at: text,
  workspace: z.strictObject({ id: z.uuid(), name: text }),
  iteration: z.looseObject({ id: z.string().regex(/^I-\d{4,}$/), workspace_id: z.uuid(), title: text, state: text, policy_hash: text }),
  files: z.array(z.strictObject({ path: text, content: text })),
  documents: z.array(z.strictObject({ artifact_id: text, kind: text, canonical_path: text, owner: text, content: text })),
  jobs: z.array(z.strictObject({ id: text, phase: text, generation: z.int(), status: z.enum(['succeeded', 'failed', 'interrupted']), error: text.nullable(), started_at: text, ended_at: text.nullable() })),
  agent_runs: z.array(z.strictObject({ id: text, phase: text, label: text, status: z.enum(['succeeded', 'failed', 'interrupted']), cost_usd: z.number().nonnegative(), error: text.nullable(), started_at: text, ended_at: text.nullable() })),
  repositories: z.array(z.strictObject({ role: Role, commit: z.string().regex(/^[0-9a-f]{40,64}$/) })),
  integrity: z.string().regex(/^[0-9a-f]{64}$/),
});

export interface HandoffBundle extends Omit<z.infer<typeof Bundle>, 'iteration'> {
  iteration: IterationDoc;
}
export type JournalRows = Pick<HandoffBundle, 'jobs' | 'agent_runs'>;

export interface Portability {
  /**
   * Makes this computer the writer of a workspace, or throws if another one is. Without a configured repository there
   * is no lease to take, which is an error only if it is `required`.
   */
  claim(workspaceId: string, required?: boolean): Promise<void>;
  /** Publishes the code and documents of an iteration and gives up this machine's writer lease. */
  pack(doc: IterationDoc, workspace: Workspace, rows: JournalRows): Promise<HandoffBundle>;
  /** Verifies a handoff file without changing anything. */
  read(value: unknown): HandoffBundle;
  /** Takes the writer lease and puts the code and documents of a verified handoff in place. */
  unpack(bundle: HandoffBundle): Promise<void>;
}

const integrityOf = (bundle: object): string => createHash('sha256').update(JSON.stringify({ ...bundle, integrity: undefined })).digest('hex');
const handoffBranch = (iterationId: string) => `refs/heads/agentic-handoff/${iterationId.toLowerCase()}`;

export function portability(options: {
  dataDir: string;
  configFor: (workspaceId: string) => WorkspaceLiveConfig;
  /** Extra environment for git commands against a remote, for credentials. */
  envFor: (remote: string) => Promise<NodeJS.ProcessEnv>;
}): Portability {
  const { dataDir } = options;

  function host(): string {
    const file = join(dataDir, 'host-id');
    if (!existsSync(file)) writeFileSync(file, randomUUID(), { flag: 'wx' });
    return readFileSync(file, 'utf8').trim();
  }
  async function leaseFor(workspaceId: string) {
    const config = options.configFor(workspaceId);
    const first = config.repositories.backend ?? config.repositories.frontend;
    if (!first) return null;
    return writerLease({ dataDir, workspaceId, remote: first.remote, host: host(), env: await options.envFor(first.remote) });
  }
  const projectRoot = (workspaceId: string) => {
    mkdirSync(join(dataDir, 'projects'), { recursive: true });
    const root = resolveInside(join(dataDir, 'projects'), workspaceId);
    mkdirSync(root, { recursive: true });
    return root;
  };

  return {
    async claim(workspaceId, required = false) {
      const lease = await leaseFor(workspaceId);
      if (!lease && required) throw new PhaseBlockedError(`This needs to know that no other computer is working on the workspace, and no repository is configured to check that. Add one to config/workspaces/${workspaceId}.json.`);
      await lease?.acquire();
    },

    async pack(doc, workspace, rows) {
      const repositories: HandoffBundle['repositories'] = [];
      const config = options.configFor(doc.workspace_id);
      for (const role of Role.options) {
        const repository = config.repositories[role];
        const gitDir = repositoryPath(dataDir, doc.workspace_id, doc.id, role);
        if (!existsSync(gitDir) || !repository) continue;
        const commit = (await git(['rev-parse', `refs/heads/${iterationBranch(doc.id)}`], { gitDir })).trim();
        const env = await options.envFor(repository.remote);
        const ref = handoffBranch(doc.id);
        const pushed = await git(['push', '--quiet', '--', repository.remote, `${commit}:${ref}`], { gitDir, env })
          .then(() => git(['ls-remote', '--', repository.remote, ref], { gitDir, env }))
          .catch(() => '');
        if (!pushed.startsWith(commit)) throw new EngineError('policy', `The ${role} code could not be pushed to ${ref.replace('refs/heads/', '')}, so nothing was handed off. Check the repository is reachable and the branch can be pushed.`);
        repositories.push({ role, commit });
      }

      const files: HandoffBundle['files'] = [];
      const artifacts = resolveInside(dataDir, `artifacts/${doc.id}`);
      if (existsSync(artifacts)) {
        for (const name of readdirSync(artifacts).sort()) files.push({ path: `artifacts/${doc.id}/${name}`, content: readFileSync(join(artifacts, name), 'utf8') });
      }
      const coordinator = openCoordinator(projectRoot(doc.workspace_id));
      const documents = coordinator.list()
        .filter((e) => e.scope.type === 'iteration' && e.scope.iteration_id === doc.id)
        .map((e) => ({ artifact_id: e.artifact_id, kind: e.kind, canonical_path: e.canonical_path, owner: e.owner, content: coordinator.read(e.artifact_id) }));

      const body = {
        schema_version: 1 as const, exported_at: new Date().toISOString(),
        workspace: { id: workspace.id, name: workspace.name },
        iteration: doc, files, documents, ...rows, repositories,
      };
      const bundle: HandoffBundle = { ...body, integrity: integrityOf(body) };
      // Last: until everything above has worked, this machine is still the writer.
      await (await leaseFor(doc.workspace_id))?.release();
      return bundle;
    },

    read(value) {
      const parsed = Bundle.safeParse(value);
      if (!parsed.success) throw new EngineError('invalid', 'This is not a handoff file, or it was made by an incompatible version.');
      // Hashed as received: parsing may reorder keys.
      if (integrityOf(value as object) !== parsed.data.integrity) throw new EngineError('invalid', 'This handoff file was changed after it was exported. Export it again.');
      const bundle = value as HandoffBundle;
      const id = bundle.iteration.id;
      if (bundle.iteration.workspace_id !== bundle.workspace.id) throw new EngineError('invalid', 'This handoff file names two different workspaces.');
      for (const file of bundle.files) {
        if (!new RegExp(`^artifacts/${id}/[A-Za-z0-9_.-]+$`).test(file.path)) throw new EngineError('invalid', `This handoff file tries to write ${file.path}, which is outside the iteration.`);
      }
      return bundle;
    },

    async unpack(bundle) {
      const doc = bundle.iteration;
      const config = options.configFor(doc.workspace_id);
      for (const { role } of bundle.repositories) {
        if (!config.repositories[role]) throw new EngineError('policy', `This iteration has ${role} code, but no ${role} repository is configured on this computer. Add it to config/workspaces/${doc.workspace_id}.json and import again.`);
      }
      // Before the lease or anything on disk is touched: the file may only replace documents of its own iteration.
      const coordinator = openCoordinator(projectRoot(doc.workspace_id));
      const known = new Map(coordinator.list().map((e) => [e.artifact_id, e]));
      for (const document of bundle.documents) {
        const existing = known.get(document.artifact_id);
        if (existing && (existing.scope.type !== 'iteration' || existing.scope.iteration_id !== doc.id)) throw new EngineError('invalid', `This handoff file contains ${document.artifact_id}, which on this computer belongs to something else. Nothing was imported.`);
      }
      try {
        await (await leaseFor(doc.workspace_id))?.acquire();
      } catch (e) {
        if (e instanceof PhaseBlockedError) throw new EngineError('conflict', e.message);
        throw e;
      }
      for (const { role, commit } of bundle.repositories) {
        const repository = config.repositories[role as RepositoryRole];
        if (!repository) continue;
        const env = await options.envFor(repository.remote);
        const gitDir = await ensureRepository(dataDir, doc.workspace_id, doc.id, role, repository, env);
        const fetched = await git(['fetch', '--quiet', '--no-tags', '--', repository.remote, `+${handoffBranch(doc.id)}:refs/handoff/incoming`], { gitDir, env })
          .then(() => git(['rev-parse', 'refs/handoff/incoming'], { gitDir }))
          .catch(() => '');
        if (fetched.trim() !== commit) throw new EngineError('policy', `The ${role} code in the repository is not the commit this handoff was made for (${commit.slice(0, 12)}). Nothing was imported.`);
        await git(['update-ref', `refs/heads/${iterationBranch(doc.id)}`, commit], { gitDir });
      }
      for (const file of bundle.files) {
        const target = resolveInside(dataDir, file.path);
        mkdirSync(dirname(target), { recursive: true });
        await writeFileAtomic(target, file.content);
      }
      for (const document of bundle.documents) {
        if (known.has(document.artifact_id)) await coordinator.replace(document.artifact_id, coordinator.get(document.artifact_id).content_hash, document.content);
        else await coordinator.register({ artifact_id: document.artifact_id, kind: document.kind, canonical_path: document.canonical_path, owner: document.owner, scope: { type: 'iteration', iteration_id: doc.id }, base_commit: '0'.repeat(40) }, document.content);
      }
    },
  };
}

/**
 * Export and import of an iteration between machines (plan section 8).
 *
 * The handoff file carries state, documents and counters. Code travels through git: the iteration
 * branch is pushed to `agentic-handoff/<id>` and the file records the exact commit. In a package the same
 * file lies beside the commits themselves, as a git bundle. The file never carries remote URLs, credentials
 * or paths of the exporting machine.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { openCoordinator } from '../artifacts/coordinator.ts';
import { EngineError } from '../engine/errors.ts';
import { PhaseBlockedError } from '../engine/phase-runner.ts';
import { rolesOf } from '../engine/scope.ts';
import type { IterationDoc, Workspace } from '../engine/types.ts';
import { ensureRepository, git, iterationBranch, repositoryPath, type RepositoryRole, type WorkspaceLiveConfig } from '../live/repositories.ts';
import { writeFileAtomic } from '../platform/atomic-write.ts';
import { resolveInside } from '../platform/paths.ts';
import { RequirementResult } from '../results/results.ts';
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
  /** Left out when there are none, and by older versions. */
  requirement_results: z.array(RequirementResult).optional(),
  repositories: z.array(z.strictObject({ role: Role, commit: z.string().regex(/^[0-9a-f]{40,64}$/) })),
  integrity: z.string().regex(/^[0-9a-f]{64}$/),
});

export interface HandoffBundle extends Omit<z.infer<typeof Bundle>, 'iteration'> {
  iteration: IterationDoc;
}
export type JournalRows = Pick<HandoffBundle, 'jobs' | 'agent_runs' | 'requirement_results'>;

/** The commits of an iteration branch, as git bundles. A role is left out when its branch holds nothing the base has not. */
export type CodeBundles = Partial<Record<RepositoryRole, Uint8Array>>;

export interface Portability {
  /**
   * Makes this computer the writer of a workspace, or throws if another one is. Without a configured repository there
   * is no lease to take, which is an error only if it is `required`.
   */
  claim(workspaceId: string, required?: boolean): Promise<void>;
  /** Publishes the code and documents of an iteration and gives up this machine's writer lease. */
  pack(doc: IterationDoc, workspace: Workspace, rows: JournalRows): Promise<HandoffBundle>;
  /** The same state and documents as `pack` makes, with the commits beside it, while everything here stays as it is. */
  snapshot(doc: IterationDoc, workspace: Workspace, rows: JournalRows): Promise<{ bundle: HandoffBundle; code: CodeBundles }>;
  /** Verifies a handoff file without changing anything. */
  read(value: unknown): HandoffBundle;
  /**
   * Takes the writer lease and puts the code and documents of a verified handoff in place. The commits come from `code`
   * if it is given, and else from the handoff branch.
   */
  unpack(bundle: HandoffBundle, code?: CodeBundles): Promise<void>;
}

const integrityOf = (bundle: object): string => createHash('sha256').update(JSON.stringify({ ...bundle, integrity: undefined })).digest('hex');
/** Past this a person should clone the repository instead. */
const MAX_BUNDLE_BYTES = 200 * 1024 * 1024;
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

  /** Whether a repository goes along: not one that was only read, because the iteration does not build that part. */
  async function belongs(doc: IterationDoc, role: RepositoryRole, gitDir: string, base: string | undefined): Promise<boolean> {
    if (rolesOf(doc).includes(role)) return true;
    // Commits outside the scope are not expected. If there are any, they are not lost silently.
    const own = base ? await git(['rev-list', '-n', '1', `refs/heads/${iterationBranch(doc.id)}`, `^refs/heads/${base}`], { gitDir }).catch(() => 'unknown') : 'unknown';
    return own.trim() !== '';
  }

  async function inScratch<T>(work: (dir: string) => Promise<T>): Promise<T> {
    const dir = mkdtempSync(join(tmpdir(), 'agentic-bundle-'));
    try {
      return await work(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  }

  function seal(doc: IterationDoc, workspace: Workspace, rows: JournalRows, repositories: HandoffBundle['repositories']): HandoffBundle {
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
    return { ...body, integrity: integrityOf(body) };
  }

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
        if (!existsSync(gitDir) || !repository || !(await belongs(doc, role, gitDir, repository.base))) continue;
        const commit = (await git(['rev-parse', `refs/heads/${iterationBranch(doc.id)}`], { gitDir })).trim();
        const env = await options.envFor(repository.remote);
        const ref = handoffBranch(doc.id);
        const pushed = await git(['push', '--quiet', '--', repository.remote, `${commit}:${ref}`], { gitDir, env })
          .then(() => git(['ls-remote', '--', repository.remote, ref], { gitDir, env }))
          .catch(() => '');
        if (!pushed.startsWith(commit)) throw new EngineError('policy', `The ${role} code could not be pushed to ${ref.replace('refs/heads/', '')}, so nothing was handed off. Check the repository is reachable and the branch can be pushed.`);
        repositories.push({ role, commit });
      }

      const bundle = seal(doc, workspace, rows, repositories);
      // Last: until everything above has worked, this machine is still the writer.
      await (await leaseFor(doc.workspace_id))?.release();
      return bundle;
    },

    async snapshot(doc, workspace, rows) {
      const repositories: HandoffBundle['repositories'] = [];
      const code: CodeBundles = {};
      const branch = `refs/heads/${iterationBranch(doc.id)}`;
      for (const role of Role.options) {
        const gitDir = repositoryPath(dataDir, doc.workspace_id, doc.id, role);
        if (!existsSync(gitDir)) continue;
        const base = options.configFor(doc.workspace_id).repositories[role]?.base;
        if (!(await belongs(doc, role, gitDir, base))) continue;
        const known = base && await git(['show-ref', '--verify', '--quiet', `refs/heads/${base}`], { gitDir }).then(() => true, () => false);
        // The base is in every clone of the repository, so only what came on top of it has to travel.
        const ahead = !known || (await git(['rev-list', '-n', '1', branch, `^refs/heads/${base}`], { gitDir })).trim() !== '';
        let commit = (await git(['rev-parse', '--verify', `${branch}^{commit}`], { gitDir })).trim();
        if (ahead) {
          await inScratch(async (dir) => {
            const file = join(dir, 'code.bundle');
            await git(['bundle', 'create', '--quiet', file, branch, ...(known ? [`^refs/heads/${base}`] : [])], { gitDir });
            if (statSync(file).size > MAX_BUNDLE_BYTES) throw new EngineError('policy', `The ${role} code is too large to put in one file. Clone the repository instead.`);
            // Asked of the bundle, because a running agent may have moved the branch in between.
            commit = (await git(['bundle', 'list-heads', file, branch], { gitDir })).split(' ')[0]?.trim() ?? commit;
            code[role] = readFileSync(file);
          });
        }
        repositories.push({ role, commit });
      }
      return { bundle: seal(doc, workspace, rows, repositories), code };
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

    async unpack(bundle, code) {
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
        // A simulated iteration writes no code, so it does not matter who may write to the repositories.
        if (doc.mode === 'live') await (await leaseFor(doc.workspace_id))?.acquire();
      } catch (e) {
        if (e instanceof PhaseBlockedError) throw new EngineError('conflict', e.message);
        throw e;
      }
      for (const { role, commit } of bundle.repositories) {
        const repository = config.repositories[role as RepositoryRole];
        if (!repository) continue;
        const env = await options.envFor(repository.remote);
        const gitDir = await ensureRepository(dataDir, doc.workspace_id, doc.id, role, repository, env);
        const fetch = (from: string, ref: string) => git(['fetch', '--quiet', '--no-tags', '--', from, `+${ref}:refs/handoff/incoming`], { gitDir, env })
          .then(() => git(['rev-parse', 'refs/handoff/incoming'], { gitDir }))
          .catch(() => '');
        const packed = code?.[role];
        const fetched = packed
          ? await inScratch((dir) => {
            const file = join(dir, 'code.bundle');
            writeFileSync(file, packed);
            return fetch(file, `refs/heads/${iterationBranch(doc.id)}`);
          })
          : code ? await git(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], { gitDir }).catch(() => '')
            : await fetch(repository.remote, handoffBranch(doc.id));
        if (fetched.trim() !== commit) {
          throw new EngineError('policy', code
            ? `The ${role} code in this package does not fit the ${role} repository of this workspace, or is damaged. Nothing was imported.`
            : `The ${role} code in the repository is not the commit this handoff was made for (${commit.slice(0, 12)}). Nothing was imported.`);
        }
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

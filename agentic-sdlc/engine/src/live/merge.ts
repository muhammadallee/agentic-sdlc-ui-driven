/**
 * The merge phase of a live iteration (plan section 7).
 *
 * Pushes the verified iteration branch of each repository that changed and makes sure it has a merge
 * request. It never merges anything: the phase blocks until a person has merged in GitLab, and only
 * reports done when every merge request is merged with a successful pipeline for the verified commit.
 */
import { existsSync } from 'node:fs';
import { PhaseBlockedError, type PhaseContext, type PhaseRunner } from '../engine/phase-runner.ts';
import type { GitLabClient } from '../gitlab/client.ts';
import { git, iterationBranch, repositoryPath, type RepositoryRole, type WorkspaceLiveConfig } from './repositories.ts';

export interface MergeTarget {
  client: GitLabClient;
  /** Scheme, host and port of the GitLab instance. The token is sent to git remotes on this origin only. */
  origin: string;
  projectIds: Partial<Record<RepositoryRole, number>>;
}

export interface MergeOptions {
  dataDir: string;
  configFor: (workspaceId: string) => WorkspaceLiveConfig;
  gitlabFor: (workspaceId: string) => Promise<MergeTarget | null>;
  /**
   * How long to wait, once a person has merged, for the pipeline on the merged commit to finish. Waiting for CI is not a
   * decision, so a person should not have to unblock to see it pass. Without this the phase checks once.
   */
  pipelineWait?: { totalMs: number; everyMs: number; sleep?: (ms: number) => Promise<void> };
}

/** Pipeline states that will change by themselves. */
const IN_PROGRESS = new Set(['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'scheduled']);

const ROLES: readonly RepositoryRole[] = ['backend', 'frontend'];

interface Change {
  role: RepositoryRole;
  gitDir: string;
  head: string;
  base: string;
  remote: string;
}

function credentials(remote: string, target: MergeTarget): NodeJS.ProcessEnv {
  let origin: string;
  try {
    origin = new URL(remote).origin;
  } catch {
    return {}; // A local path.
  }
  if (origin !== target.origin) return {};
  // Through the environment, so the token is not in the process list, the remote URL or the repository config.
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `http.${target.origin}/.extraHeader`,
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`oauth2:${target.client.pushToken()}`).toString('base64')}`,
  };
}

export function mergeRunner(options: MergeOptions): PhaseRunner {
  async function changes(ctx: PhaseContext): Promise<Change[]> {
    const config = options.configFor(ctx.doc.workspace_id);
    const found: Change[] = [];
    for (const role of ROLES) {
      const gitDir = repositoryPath(options.dataDir, ctx.doc.workspace_id, ctx.doc.id, role);
      const repository = config.repositories[role];
      if (!existsSync(gitDir) || !repository) continue;
      const branch = `refs/heads/${iterationBranch(ctx.doc.id)}`;
      const files = (await git(['diff', '--name-only', `refs/heads/${repository.base}...${branch}`], { gitDir })).trim();
      if (!files) continue;
      found.push({ role, gitDir, head: (await git(['rev-parse', branch], { gitDir })).trim(), base: repository.base, remote: repository.remote });
    }
    return found;
  }

  function assertVerified(ctx: PhaseContext, change: Change): void {
    const recorded = new RegExp(`^- ${change.role}: \`([0-9a-f]{40,64})\`$`, 'm').exec(ctx.inputs.verification ?? '')?.[1];
    if (!recorded) throw new PhaseBlockedError(`There is no verification record for the ${change.role}, so its branch was not pushed.`);
    if (recorded !== change.head) throw new PhaseBlockedError(`The ${change.role} branch changed after it was verified and approved (verified ${recorded}, now ${change.head}). Nothing was pushed.`);
  }

  /** What still stands between this repository and being done, or null when it is done. */
  async function outstanding(ctx: PhaseContext, change: Change, target: MergeTarget, projectId: number): Promise<{ done: boolean; line: string }> {
    const branch = iterationBranch(ctx.doc.id);
    // Always look before creating: an earlier attempt may have created it and never heard back.
    // A branch name can have been used before, for example by another computer's iteration of the same number,
    // so a merged request only counts if the verified commit came with it.
    const find = async () => {
      for (const candidate of await target.client.mergeRequests(projectId, branch, change.base)) {
        if (candidate.state !== 'merged' || await target.client.mergeRequestContains(projectId, candidate.iid, change.head)) return candidate;
      }
      return undefined;
    };
    let request = await find();
    if (!request) {
      await target.client.createMergeRequest(projectId, {
        source: branch, target: change.base, title: `${ctx.doc.id}: ${ctx.doc.title}`,
        description: `Opened by Agentic SDLC for ${ctx.doc.id}.\n\nVerified commit: ${change.head}`,
      });
      request = await find();
      if (!request) throw new Error(`GitLab accepted the ${change.role} merge request but does not list it`);
    }
    if (request.state === 'closed') return { done: false, line: `${change.role}: ${request.web_url} was closed without being merged` };
    if (request.state !== 'merged') return { done: false, line: `${change.role}: waiting for ${request.web_url} to be merged` };
    let pipeline = await target.client.latestPipeline(projectId, change.head);
    const wait = options.pipelineWait;
    if (wait) {
      const sleep = wait.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
      // The iteration may have chosen how long to wait. One that started before it could choose uses the service's.
      const chosen = (ctx.doc.settings as { pipeline_wait_minutes?: number } | undefined)?.pipeline_wait_minutes;
      const totalMs = chosen === undefined ? wait.totalMs : chosen * 60_000;
      for (let waited = 0; (!pipeline || IN_PROGRESS.has(pipeline.status)) && waited < totalMs && !ctx.signal.aborted; waited += wait.everyMs) {
        await sleep(wait.everyMs);
        pipeline = await target.client.latestPipeline(projectId, change.head);
      }
    }
    if (!pipeline) return { done: false, line: `${change.role}: ${request.web_url} is merged, but no pipeline has run for ${change.head}` };
    if (pipeline.status !== 'success') return { done: false, line: `${change.role}: ${request.web_url} is merged, but the pipeline for ${change.head} is ${pipeline.status}` };
    return { done: true, line: `${change.role}: ${request.web_url} merged, pipeline ${pipeline.id} succeeded for \`${change.head}\`` };
  }

  return {
    async run(ctx) {
      const all = await changes(ctx);
      if (all.length === 0) return { content: '# Merge\n\nNo repository was changed by this iteration, so there is nothing to merge.\n' };
      // Every repository is checked before the first push, so a problem in one leaves all of them unpublished.
      for (const change of all) assertVerified(ctx, change);
      const target = await options.gitlabFor(ctx.doc.workspace_id);
      if (!target) throw new PhaseBlockedError('GitLab is not set up for this workspace, or no token is stored for it. Set it up, then unblock.');
      const ids = new Map<RepositoryRole, number>();
      for (const change of all) {
        const id = target.projectIds[change.role];
        if (id === undefined) throw new PhaseBlockedError(`no GitLab project is bound for the ${change.role}. Bind it, then unblock.`);
        ids.set(change.role, id);
      }

      const branch = `refs/heads/${iterationBranch(ctx.doc.id)}`;
      for (const change of all) {
        // By commit id and without --force: exactly the verified commit, and never over someone else's work.
        await git(['push', '--quiet', '--', change.remote, `${change.head}:${branch}`], { gitDir: change.gitDir, env: credentials(change.remote, target) });
      }
      const results = [];
      for (const change of all) results.push(await outstanding(ctx, change, target, ids.get(change.role) ?? 0));
      const waiting = results.filter((r) => !r.done);
      if (waiting.length > 0) throw new PhaseBlockedError(`${waiting.map((r) => r.line).join('\n')}\nUnblock the iteration to check again.`);
      return { content: `# Merge\n\n${results.map((r) => `- ${r.line}`).join('\n')}\n` };
    },
  };
}

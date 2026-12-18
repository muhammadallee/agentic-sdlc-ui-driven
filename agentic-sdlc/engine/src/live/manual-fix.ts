/**
 * Fixing an iteration's code by hand in GitLab's editor.
 *
 * Publishing puts the iteration branch on the remote, only ever as a fast-forward and never to the base branch.
 * Importing brings the remote's new commits into the engine's own copy, only ever as a fast-forward, so a person's
 * commits and the engine's cannot be silently merged. Everything runs through git with the credentials the service
 * holds for that remote.
 */
import { existsSync } from 'node:fs';
import { EngineError } from '../engine/errors.ts';
import { git, iterationBranch, repositoryPath, type RepositoryRole, type WorkspaceLiveConfig } from './repositories.ts';

export interface WebLinks {
  project: string;
  branch: string;
  /** Append a file path to open GitLab's single-file editor on the branch. */
  edit: string;
  /** Append a file path to open the Web IDE on the branch. */
  ide: string;
}

export interface ManualFixRepository {
  role: RepositoryRole;
  branch: string;
  local_head: string;
  remote_head: string | null;
  /** `remote_changed` means GitLab's branch is at a commit the engine does not have. */
  state: 'unpublished' | 'in_sync' | 'remote_changed';
  web: WebLinks | null;
}

export interface ManualFixImport {
  role: RepositoryRole;
  from: string;
  to: string;
  commits: { sha: string; author: string; title: string }[];
}

interface Where {
  dataDir: string;
  workspaceId: string;
  iterationId: string;
  configFor: (workspaceId: string) => WorkspaceLiveConfig;
  envFor: (remote: string) => Promise<NodeJS.ProcessEnv>;
}

const ROLES: readonly RepositoryRole[] = ['backend', 'frontend'];
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/** Addresses into GitLab's web interface for a branch, or null when the remote is not a web address. */
export function webLinksFor(remote: string, branch: string): WebLinks | null {
  let url: URL;
  try {
    url = new URL(remote);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const path = url.pathname.replace(/\.git$/, '').replace(/^\/+|\/+$/g, '');
  if (!path) return null;
  const project = `${url.protocol}//${url.host}/${path}`;
  const ref = encodePath(branch);
  return {
    project,
    branch: `${project}/-/tree/${ref}`,
    edit: `${project}/-/edit/${ref}/`,
    ide: `${url.protocol}//${url.host}/-/ide/project/${path}/edit/${ref}/-/`,
  };
}

interface Located { role: RepositoryRole; gitDir: string; remote: string; branch: string; base: string; ref: string }

function located(where: Where): Located[] {
  const config = where.configFor(where.workspaceId);
  const found: Located[] = [];
  for (const role of ROLES) {
    const gitDir = repositoryPath(where.dataDir, where.workspaceId, where.iterationId, role);
    const repository = config.repositories[role];
    if (!repository || !existsSync(gitDir)) continue;
    const branch = iterationBranch(where.iterationId);
    found.push({ role, gitDir, remote: repository.remote, branch, base: repository.base, ref: `refs/heads/${branch}` });
  }
  return found;
}

async function remoteHead(target: Located, env: NodeJS.ProcessEnv): Promise<string | null> {
  const out = await git(['ls-remote', '--heads', '--', target.remote, target.ref], { gitDir: target.gitDir, env });
  const line = out.split('\n').find((l) => l.endsWith(`\t${target.ref}`));
  return line ? (line.split('\t')[0] ?? null) : null;
}

async function describe(target: Located, env: NodeJS.ProcessEnv): Promise<ManualFixRepository> {
  const local_head = (await git(['rev-parse', target.ref], { gitDir: target.gitDir })).trim();
  const remote_head = await remoteHead(target, env);
  return {
    role: target.role, branch: target.branch, local_head, remote_head,
    state: remote_head === null ? 'unpublished' : remote_head === local_head ? 'in_sync' : 'remote_changed',
    web: webLinksFor(target.remote, target.branch),
  };
}

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function manualFixStatus(where: Where): Promise<ManualFixRepository[]> {
  const found: ManualFixRepository[] = [];
  for (const target of located(where)) found.push(await describe(target, await where.envFor(target.remote)));
  return found;
}

/** Puts the iteration branch on the remote. Refuses if the remote branch holds commits the engine does not have. */
export async function publishManualFix(where: Where): Promise<ManualFixRepository[]> {
  const found: ManualFixRepository[] = [];
  for (const target of located(where)) {
    const env = await where.envFor(target.remote);
    const state = await describe(target, env);
    if (state.state === 'remote_changed') throw new EngineError('conflict', `The ${target.role} branch on GitLab already has commits that Mission Control does not. Bring them in first.`);
    if (state.state === 'unpublished') {
      try {
        // Not forced, and only this branch: the base branch is never named.
        await git(['push', '--quiet', '--', target.remote, `${state.local_head}:${target.ref}`], { gitDir: target.gitDir, env });
      } catch (error) {
        throw new EngineError('conflict', `The ${target.role} branch could not be published: ${failure(error).split('\n')[0]}`);
      }
    }
    found.push(await describe(target, env));
  }
  return found;
}

/** Fast-forwards the engine's branch to the remote's. Histories that have split are left alone and reported. */
export async function importManualFix(where: Where): Promise<ManualFixImport[]> {
  const found: ManualFixImport[] = [];
  for (const target of located(where)) {
    const env = await where.envFor(target.remote);
    const from = (await git(['rev-parse', target.ref], { gitDir: target.gitDir })).trim();
    if ((await remoteHead(target, env)) === null) {
      found.push({ role: target.role, from, to: from, commits: [] });
      continue;
    }
    try {
      await git(['fetch', '--quiet', '--no-tags', '--', target.remote, target.ref], { gitDir: target.gitDir, env });
    } catch (error) {
      throw new EngineError('conflict', `The ${target.role} branch could not be fetched from GitLab: ${failure(error).split('\n')[0]}`);
    }
    const to = (await git(['rev-parse', 'FETCH_HEAD'], { gitDir: target.gitDir })).trim();
    if (to === from) {
      found.push({ role: target.role, from, to, commits: [] });
      continue;
    }
    try {
      await git(['merge-base', '--is-ancestor', from, to], { gitDir: target.gitDir });
    } catch {
      throw new EngineError('conflict', `The ${target.role} branch on GitLab and the one in Mission Control have both moved on. Nothing was changed. Make the fix on top of the commit Mission Control has (${from.slice(0, 8)}), or ask for a new pass.`);
    }
    const log = await git(['log', '--format=%H%x09%an%x09%s', `${from}..${to}`], { gitDir: target.gitDir });
    const commits = log.split('\n').filter(Boolean).map((line) => {
      const [sha = '', author = '', ...title] = line.split('\t');
      return { sha, author, title: title.join('\t') };
    });
    await git(['update-ref', target.ref, to, from], { gitDir: target.gitDir });
    found.push({ role: target.role, from, to, commits });
  }
  return found;
}

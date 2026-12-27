/**
 * The engine's own copies of the application repositories for one iteration.
 *
 * They are bare. An agent never sees a `.git`: it gets a plain checkout in a temporary directory, and
 * the engine reads back what changed. A repository config or hook therefore cannot be planted by an agent.
 */
import { z } from 'zod';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { resolveInside } from '../platform/paths.ts';

const exec = promisify(execFile);

/** How a repository's check commands are contained. Written by a person, like the commands themselves. */
export const CheckContainer = z.strictObject({
  runtime: z.enum(['docker', 'podman']).default('docker'),
  image: z.string().regex(/^[A-Za-z0-9][\w.\-/:@]*$/, 'enter an image name such as node:22'),
  network: z.enum(['none', 'bridge']).default('none'),
  /** Installs what the checks need. These commands may use the network, and only these unless `network` says otherwise. */
  prepare: z.array(z.array(z.string().trim().min(1)).min(1)).max(5).default([]),
});
export type CheckContainer = z.infer<typeof CheckContainer>;

export type RepositoryRole = 'backend' | 'frontend';

export interface RepositoryConfig {
  /** Anything `git clone` accepts. */
  remote: string;
  /** The branch work starts from and merge requests target. */
  base: string;
  /** Commands that decide whether the code is acceptable, each as [program, ...arguments]. Written by a person. */
  checks: string[][];
  /** Where a backend keeps its DDL and migrations, relative to the repository. */
  db_path?: string | undefined;
  /** How long each check may run. Defaults to 15. A check that starts an Oracle container needs more. */
  timeout_minutes?: number | undefined;
  /** Run the checks in a container instead of directly on this computer. */
  container?: CheckContainer | undefined;
  /**
   * Cheap commands (lint, type check, unit tests) run on what each work package's agent wrote, before it is committed.
   * A failure goes back to the same agent. Written by a person, like `checks`.
   */
  quick_checks?: string[][] | undefined;
  /** How many times an agent may be asked to fix what the quick checks found in its package. Defaults to 2. */
  repair_attempts?: number | undefined;
}

export interface WorkspaceLiveConfig {
  repositories: Partial<Record<RepositoryRole, RepositoryConfig>>;
  /** The command that proves the approved Oracle instance can be reached and migrated: [program, ...arguments]. Written by a person. */
  oracle_check?: string[] | undefined;
}

export function iterationBranch(iterationId: string): string {
  return `feature-agentic/${iterationId.toLowerCase()}`;
}

interface GitContext {
  gitDir?: string;
  workTree?: string;
  indexFile?: string;
  env?: NodeJS.ProcessEnv;
}

export async function git(args: string[], context: GitContext = {}): Promise<string> {
  const { stdout } = await exec('git', [
    '-c', 'core.autocrlf=false', '-c', 'core.symlinks=false', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgsign=false',
    ...(context.gitDir ? [`--git-dir=${context.gitDir}`] : []),
    ...(context.workTree ? [`--work-tree=${context.workTree}`] : []),
    ...args,
  ], {
    ...(context.workTree ? { cwd: context.workTree } : {}),
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      // Git Credential Manager would otherwise open a window and wait for a person who is not there.
      GCM_INTERACTIVE: 'never',
      GIT_AUTHOR_NAME: 'Agentic SDLC', GIT_AUTHOR_EMAIL: 'agentic-sdlc@localhost',
      GIT_COMMITTER_NAME: 'Agentic SDLC', GIT_COMMITTER_EMAIL: 'agentic-sdlc@localhost',
      ...(context.indexFile ? { GIT_INDEX_FILE: context.indexFile } : {}),
      ...context.env,
    },
  });
  return stdout;
}

/** Where the bare clone for one iteration and repository lives, whether or not it exists yet. */
export function repositoryPath(dataDir: string, workspaceId: string, iterationId: string, role: RepositoryRole): string {
  mkdirSync(join(dataDir, 'repositories'), { recursive: true });
  return resolveInside(join(dataDir, 'repositories'), `${workspaceId}/${iterationId}/${role}.git`);
}

/** Returns the bare clone for this iteration and repository, creating it and the iteration branch if needed. */
export async function ensureRepository(dataDir: string, workspaceId: string, iterationId: string, role: RepositoryRole, config: RepositoryConfig, env: NodeJS.ProcessEnv = {}): Promise<string> {
  const gitDir = repositoryPath(dataDir, workspaceId, iterationId, role);
  if (!existsSync(gitDir)) {
    mkdirSync(dirname(gitDir), { recursive: true });
    // Cloned beside its final place and moved, so an interrupted clone is never mistaken for a repository.
    const partial = `${gitDir}.partial-${randomUUID()}`;
    await git(['clone', '--quiet', '--bare', '--', config.remote, partial], { env });
    renameSync(partial, gitDir);
  }
  const branch = iterationBranch(iterationId);
  const exists = await git(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { gitDir }).then(() => true, () => false);
  if (!exists) await git(['branch', branch, `refs/heads/${config.base}`], { gitDir });
  return gitDir;
}

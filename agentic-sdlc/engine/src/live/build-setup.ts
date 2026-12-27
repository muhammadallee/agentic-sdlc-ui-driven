/**
 * What has to be in place before agents are paid to write code: the GitLab projects, the code, the commands that
 * check it, the place where they run, and the database. Everything is looked up, and nothing is changed.
 */
import { execFile } from 'node:child_process';
import { repositoryKey } from '../catalogue/store.ts';
import { PhaseBlockedError } from '../engine/phase-runner.ts';
import type { DataNeed } from '../engine/scope.ts';
import type { Repositories } from '../gitlab/service.ts';
import type { OracleReadiness } from '../oracle/readiness.ts';
import { checkEnvironment } from './check-environment.ts';
import { answerFor, readChecks } from './checks.ts';
import { boundRemote, readConfig } from './config.ts';
import { git, type CheckContainer, type RepositoryRole } from './repositories.ts';
import { readSources, writtenRemote } from './source.ts';

export interface SetupRow {
  /** Unique in the list, such as `checks:backend`. */
  id: string;
  group: 'projects' | 'database' | 'checks';
  /** Which dialog settles it. `look` has none: a person fixes it elsewhere and the page looks again. */
  fix: 'gitlab' | 'checks' | 'database' | 'tables' | 'look';
  role?: RepositoryRole;
  ok: boolean;
  /** What was looked at, in a few words. */
  label: string;
  /** What is missing and what to do. Empty when it is in place. */
  detail: string;
}

export interface BuildSetupOptions {
  dataDir: string;
  workspaceId: string;
  /** The repositories that the approved plan changes. */
  roles: readonly RepositoryRole[];
  bound: Repositories;
  readiness: OracleReadiness;
  /** Whether data is kept. A schema is needed only for data that exists already. */
  data: DataNeed | 'unknown';
  envFor: (remote: string) => Promise<NodeJS.ProcessEnv>;
  hasToken: (origin: string) => Promise<boolean>;
  /** Whether a container runtime answers. Replaced in tests. */
  runtimeAnswers?: (runtime: CheckContainer['runtime']) => Promise<boolean>;
}

const LOOK_TIMEOUT_MS = 20_000;

function answers(runtime: CheckContainer['runtime']): Promise<boolean> {
  return new Promise((resolve) => {
    // `info` asks the runtime itself. `--version` would also work while it is stopped.
    execFile(runtime, ['info'], { env: checkEnvironment(), timeout: LOOK_TIMEOUT_MS, windowsHide: true }, (error) => resolve(!error));
  });
}

/** Whether the repository can be read and has the branch. Null when it is fine. */
async function unreadable(remote: string, base: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('late')), LOOK_TIMEOUT_MS); });
  try {
    const found = await Promise.race([git(['ls-remote', '--heads', '--', remote, `refs/heads/${base}`], { env }), late]);
    return found.trim() ? null : `It has no branch ${base}, where the work has to start from. Create it in GitLab.`;
  } catch {
    // What git says can repeat the address and its headers.
    return 'It could not be read. Check that GitLab is reachable and that the stored token may read this project.';
  } finally {
    clearTimeout(timer);
  }
}

export async function inspectBuildSetup(options: BuildSetupOptions): Promise<SetupRow[]> {
  const { dataDir, workspaceId, roles, bound, readiness, data } = options;
  const rows: SetupRow[] = [];
  const row = (id: string, group: SetupRow['group'], fix: SetupRow['fix'], label: string, problem: string | null, role?: RepositoryRole) => {
    rows.push({ id, group, fix, label, ok: problem === null, detail: problem ?? '', ...(role ? { role } : {}) });
  };

  const ready = Boolean(bound.base_url) && bound.complete;
  row('gitlab', 'projects', 'gitlab', 'GitLab projects', ready ? null : 'This product has no GitLab projects yet. You see the list before anything is created.');
  let token = false;
  if (ready && bound.base_url) {
    const { origin } = new URL(bound.base_url);
    token = await options.hasToken(origin);
    row('token', 'projects', 'look', 'GitLab token', token ? null : `No token for ${origin} is stored on this computer. Run this in a terminal, then check again: node scripts/gitlab-token.mjs ${origin}`);
  }

  let config;
  try {
    config = readConfig(dataDir, workspaceId, bound);
  } catch (e) {
    if (!(e instanceof PhaseBlockedError)) throw e;
    row('file', 'projects', 'look', 'Configuration file', e.message);
    return rows;
  }
  const sources = readSources(dataDir, workspaceId);
  const stored = readChecks(dataDir, workspaceId);
  const runtimes = new Set<CheckContainer['runtime']>();
  let startsOracle = false;
  for (const role of roles) {
    const project = bound.projects.find((p) => p.role === role);
    if (ready) row(`project:${role}`, 'projects', 'gitlab', `Project for the ${role}`, project ? null : `The plan changes the ${role}, and there is no GitLab project for it.`, role);

    const addresses = [boundRemote(bound, role), sources[role]?.remote, writtenRemote(dataDir, workspaceId, role)].filter((a) => typeof a === 'string');
    const differ = new Set(addresses.map(repositoryKey)).size > 1;
    if (project && addresses.length > 1) {
      row(`address:${role}`, 'projects', 'look', `Address of the ${role}`, differ ? `The GitLab project, the existing source and the configuration file do not name the same project: ${[...new Set(addresses)].join(', ')}. Correct it on the Workspaces page or in config/workspaces/${workspaceId}.json, so that the work is not done in one project and merged in another.` : null, role);
    }

    const repository = config.repositories[role];
    if (repository && !differ && (token || !/^https?:/.test(repository.remote))) {
      row(`code:${role}`, 'projects', 'look', `Code of the ${role}`, await unreadable(repository.remote, repository.base, await options.envFor(repository.remote)), role);
    }

    const answered = Boolean(repository?.container ?? answerFor(stored, role, repository?.remote ?? null)) && (repository ? repository.checks.length > 0 : true);
    row(`checks:${role}`, 'checks', 'checks', `Checks of the ${role}`, answered ? null : `Say how the ${role} is installed and tested, and where that runs.`, role);
    if (repository?.container) runtimes.add(repository.container.runtime);
    // Outside a container the tests start an Oracle of their own, and throw it away.
    else if (role === 'backend' && data === 'new' && answered) startsOracle = true;
  }
  for (const runtime of runtimes) {
    const name = runtime === 'docker' ? 'Docker' : 'Podman';
    row(`runtime:${runtime}`, 'checks', 'look', name, await (options.runtimeAnswers ?? answers)(runtime) ? null : `${name} does not answer. Start it on this computer, then check again. The checks never run outside the container instead.`);
  }
  if (startsOracle) {
    const found = await Promise.all((['docker', 'podman'] as const).map(options.runtimeAnswers ?? answers));
    row('throwaway', 'database', 'look', 'Oracle for the tests', found.some(Boolean) ? null : 'The tests start an Oracle of their own and throw it away. For that, Docker or Podman has to run on this computer. Start it, then check again.');
  }
  if (roles.includes('backend') && (data === 'existing' || data === 'unknown')) row('database', 'database', 'database', 'Oracle database', readiness.status === 'READY' ? null : `The backend is checked against Oracle at the end. ${readiness.reasons.join(' ')}`.trim());
  return rows;
}

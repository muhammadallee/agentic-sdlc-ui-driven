/**
 * Puts the live phase runners together for a running service.
 *
 * A workspace's repositories and check commands come from `<dataDir>/config/workspaces/<id>.json`,
 * a file a person writes. Nothing an agent produces is read as configuration.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Engine } from '../engine/engine.ts';
import type { Workspace } from '../engine/types.ts';
import { PhaseBlockedError, type PhaseRunner } from '../engine/phase-runner.ts';
import { createGitLabClient } from '../gitlab/client.ts';
import { portability, type Portability } from '../portable/handoff.ts';
import { withWriterLease } from '../portable/lease.ts';
import { resolveInside } from '../platform/paths.ts';
import { readChanges, type RepositoryChange } from './changes.ts';
import { readDelivered } from './delivered.ts';
import { readCodeContext } from './code-context.ts';
import { runOracleCheck } from './oracle-check.ts';
import { discoveryRunner } from './discovery.ts';
import { importManualFix, manualFixStatus, publishManualFix, type ManualFixImport, type ManualFixRepository } from './manual-fix.ts';
import { implementationRunner } from './implementation.ts';
import { mergeRunner, type MergeTarget } from './merge.ts';
import { readSources } from './source.ts';
import { CheckContainer, type RepositoryRole, type WorkspaceLiveConfig } from './repositories.ts';
import { createLiveRunner, type Agent } from './runner.ts';
import { verificationRunner } from './verification.ts';

/** A database check can include starting a container, which takes minutes. */
const ORACLE_CHECK_TIMEOUT_MS = 20 * 60_000;

const text = z.string().trim().min(1);
const Repository = z.strictObject({
  /** Left out when the source was chosen on the page. */
  remote: text.optional(),
  base: text.optional(),
  checks: z.array(z.array(text).min(1)).default([]),
  db_path: text.optional(),
  timeout_minutes: z.number().positive().max(120).optional(),
  container: CheckContainer.optional(),
  quick_checks: z.array(z.array(text).min(1)).optional(),
  repair_attempts: z.number().int().min(0).max(5).optional(),
});
const Config = z.strictObject({
  repositories: z.strictObject({ backend: Repository.optional(), frontend: Repository.optional() }).default({}),
  oracle_check: z.array(text).min(1).optional(),
});

function hasCredential(remote: string): boolean {
  let url: URL;
  try {
    url = new URL(remote);
  } catch {
    return false; // A local path or scp-style `git@host:path`.
  }
  return url.password !== '' || (/^https?:$/.test(url.protocol) && url.username !== '');
}

function readConfig(dataDir: string, workspaceId: string): WorkspaceLiveConfig {
  const file = resolveInside(dataDir, `config/workspaces/${workspaceId}.json`);
  const chosen = readSources(dataDir, workspaceId);
  const plain: WorkspaceLiveConfig['repositories'] = {};
  for (const role of ['backend', 'frontend'] as const) {
    const source = chosen[role];
    if (source) plain[role] = { remote: source.remote, base: source.base, checks: [] };
  }
  if (!existsSync(file)) return { repositories: plain };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new PhaseBlockedError(`${file} is not valid JSON.`);
  }
  const parsed = Config.safeParse(raw);
  if (!parsed.success) throw new PhaseBlockedError(`${file} is not a valid live configuration: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  for (const [role, repository] of Object.entries(parsed.data.repositories)) {
    if (repository?.remote && hasCredential(repository.remote)) throw new PhaseBlockedError(`The ${role} remote in ${file} contains a credential. Take it out of the URL: it would end up in logs and error messages. The token is read from the operating system's credential store.`);
  }
  const repositories: WorkspaceLiveConfig['repositories'] = {};
  for (const role of ['backend', 'frontend'] as const) {
    const written = parsed.data.repositories[role];
    // The file wins over what was chosen on the page, and adds the checks to it.
    const remote = written?.remote ?? plain[role]?.remote;
    if (written && !remote) throw new PhaseBlockedError(`${file} describes the ${role} without a remote, and no existing source was chosen for it. Add the remote or choose the source on the Workspaces page.`);
    if (remote) repositories[role] = { checks: [], ...written, remote, base: written?.base ?? (written?.remote && written.remote !== plain[role]?.remote ? 'main' : plain[role]?.base ?? 'main') };
  }
  return { repositories, ...(parsed.data.oracle_check ? { oracle_check: parsed.data.oracle_check } : {}) };
}

type OracleProfile = NonNullable<Workspace['oracle_profile']>;
type Outcome = { passed: boolean; detail: string };

/**
 * Tests the database of a workspace: with the command its configuration names, or else by signing in with `connect`.
 * It does not need live mode.
 */
export function oracleCheckFor(options: { dataDir: string; connect?: ((profile: OracleProfile) => Promise<Outcome>) | undefined }): (workspaceId: string, profile: OracleProfile) => Promise<Outcome> {
  return async (workspaceId, profile) => {
    let command: string[] | undefined;
    try {
      command = readConfig(options.dataDir, workspaceId).oracle_check;
    } catch (e) {
      return { passed: false, detail: e instanceof Error ? e.message : String(e) };
    }
    if (!command) return options.connect ? options.connect(profile) : { passed: false, detail: 'This service has no Oracle driver, and the workspace names no oracle_check command.' };
    const cwd = join(options.dataDir, 'work');
    mkdirSync(cwd, { recursive: true });
    return runOracleCheck(command, { timeoutMs: ORACLE_CHECK_TIMEOUT_MS, cwd, url: profile.url });
  };
}

export interface LiveServiceOptions {
  dataDir: string;
  guidelinesDir: string;
  agent: Agent;
  specKitInit: (dir: string) => Promise<void>;
  /** The stored GitLab token for an origin, or null. */
  tokenFor: (origin: string) => Promise<string | null>;
}

export interface LiveService {
  runner: PhaseRunner;
  portable: Portability;
  /** What an iteration changed in each repository. */
  changes: (workspaceId: string, iterationId: string) => Promise<RepositoryChange[]>;
  /** Fixing the code by hand on the remote. */
  manualFix: {
    status: (workspaceId: string, iterationId: string) => Promise<ManualFixRepository[]>;
    publish: (workspaceId: string, iterationId: string) => Promise<ManualFixRepository[]>;
    importRemote: (workspaceId: string, iterationId: string) => Promise<ManualFixImport[]>;
  };
  /** The runners read workspace facts from the engine, and the engine needs the runner to open. */
  attach(engine: Pick<Engine, 'gitlab' | 'readiness'>): void;
}

/** Credentials for one remote, as git environment variables. Nothing is returned for a local path or a host with no token. */
function credentialsFor(tokenFor: LiveServiceOptions['tokenFor']) {
  return async (remote: string): Promise<NodeJS.ProcessEnv> => {
    let origin: string;
    try {
      origin = new URL(remote).origin;
    } catch {
      return {}; // A local path.
    }
    if (origin === 'null') return {};
    const token = await tokenFor(origin);
    if (!token) return {};
    // Scoped to the origin, and passed through the environment so it is not in the process list or git config.
    return {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `http.${origin}/.extraHeader`,
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`oauth2:${token}`).toString('base64')}`,
    };
  };
}

/**
 * Takes the writer lease of a workspace for a release. Releases also run on a service without live mode,
 * and unlike an iteration they must not go on when no repository is configured to keep the lease in.
 */
export function releaseClaim(options: Pick<LiveServiceOptions, 'dataDir' | 'tokenFor'>): (workspaceId: string) => Promise<void> {
  const portable = portability({ dataDir: options.dataDir, configFor: (id) => readConfig(options.dataDir, id), envFor: credentialsFor(options.tokenFor) });
  return (workspaceId) => portable.claim(workspaceId, true);
}

export function createLiveService(options: LiveServiceOptions): LiveService {
  let engine: Pick<Engine, 'gitlab' | 'readiness'> | null = null;
  const attached = () => {
    if (!engine) throw new Error('the live service is not attached to an engine');
    return engine;
  };
  const configFor = (workspaceId: string) => readConfig(options.dataDir, workspaceId);
  const { dataDir, guidelinesDir, agent, specKitInit } = options;

  const envFor = credentialsFor(options.tokenFor);
  const portable = portability({ dataDir, configFor, envFor });
  const leased = (runner: PhaseRunner) => withWriterLease(runner, (id) => portable.claim(id));

  /** The path of the workspace's orchestration project, or null while GitLab is not set up. */
  async function orchestrationFor(workspaceId: string): Promise<string | null> {
    const bound = attached().gitlab.repositories(workspaceId);
    const id = bound.projects.find((p) => p.role === 'orchestration')?.project_id;
    if (!bound.base_url || !bound.complete || id === undefined) return null;
    const token = await options.tokenFor(new URL(bound.base_url).origin);
    if (!token) return null;
    return (await createGitLabClient({ baseUrl: bound.base_url, token }).project(id))?.path_with_namespace ?? null;
  }

  async function gitlabFor(workspaceId: string): Promise<MergeTarget | null> {
    const bound = attached().gitlab.repositories(workspaceId);
    if (!bound.base_url || !bound.complete) return null;
    const origin = new URL(bound.base_url).origin;
    const token = await options.tokenFor(origin);
    if (!token) return null;
    const projectIds: Partial<Record<RepositoryRole, number>> = {};
    for (const project of bound.projects) if (project.role === 'backend' || project.role === 'frontend') projectIds[project.role] = project.project_id;
    return { client: createGitLabClient({ baseUrl: bound.base_url, token }), origin, projectIds };
  }

  const merge = mergeRunner({ dataDir, configFor, gitlabFor, pipelineWait: { totalMs: 180_000, everyMs: 10_000 } });
  /** Once it is merged, the contracts in the code are what the service catalogue takes over. */
  const mergeAndRead: PhaseRunner = { run: async (ctx) => ({ ...await merge.run(ctx), delivered: await readDelivered({ dataDir, ctx, configFor }) }) };
  const runner = createLiveRunner({
    dataDir, guidelinesDir, agent, specKitInit,
    codeContext: (ctx) => readCodeContext({ dataDir, workspaceId: ctx.doc.workspace_id, iterationId: ctx.doc.id, configFor, envFor }),
    code: {
      discovery: discoveryRunner({ dataDir, guidelinesDir, agent, configFor, envFor }),
      implementation: leased(implementationRunner({ dataDir, guidelinesDir, agent, configFor, orchestrationFor, envFor })),
      verification: verificationRunner({
        dataDir, guidelinesDir, agent, specKitInit, configFor,
        oracleFor: (workspaceId) => {
          const readiness = attached().readiness(workspaceId);
          return { ready: readiness.status === 'READY', reason: readiness.reasons.join(' ') };
        },
      }),
      merge: leased(mergeAndRead),
    },
  });
  return {
    runner,
    portable,
    changes: (workspaceId, iterationId) => readChanges({ dataDir, workspaceId, iterationId, configFor }),
    manualFix: {
      status: (workspaceId, iterationId) => manualFixStatus({ dataDir, workspaceId, iterationId, configFor, envFor }),
      publish: (workspaceId, iterationId) => publishManualFix({ dataDir, workspaceId, iterationId, configFor, envFor }),
      importRemote: (workspaceId, iterationId) => importManualFix({ dataDir, workspaceId, iterationId, configFor, envFor }),
    },
    attach: (value) => {
      engine = value;
    },
  };
}

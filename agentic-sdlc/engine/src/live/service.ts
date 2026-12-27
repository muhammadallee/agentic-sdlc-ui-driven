/**
 * Puts the live phase runners together for a running service.
 *
 * What it knows about the repositories of a workspace is read by `config.ts`.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Engine } from '../engine/engine.ts';
import type { Workspace } from '../engine/types.ts';
import type { PhaseRunner } from '../engine/phase-runner.ts';
import { createGitLabClient } from '../gitlab/client.ts';
import { portability, type Portability } from '../portable/handoff.ts';
import { withWriterLease } from '../portable/lease.ts';
import { readChanges, type RepositoryChange } from './changes.ts';
import { readDelivered } from './delivered.ts';
import { readCodeContext } from './code-context.ts';
import type { DataNeed } from '../engine/scope.ts';
import { runOracleCheck } from './oracle-check.ts';
import { discoveryRunner } from './discovery.ts';
import { importManualFix, manualFixStatus, publishManualFix, type ManualFixImport, type ManualFixRepository } from './manual-fix.ts';
import { implementationRunner } from './implementation.ts';
import { mergeRunner, type MergeTarget } from './merge.ts';
import { inspectBuildSetup, type SetupRow } from './build-setup.ts';
import { readConfig } from './config.ts';
import type { RepositoryRole } from './repositories.ts';
import type { Repositories } from '../gitlab/service.ts';
import { createLiveRunner, type Agent } from './runner.ts';
import { verificationRunner } from './verification.ts';

/** A database check can include starting a container, which takes minutes. */
const ORACLE_CHECK_TIMEOUT_MS = 20 * 60_000;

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
  /** What the build of an iteration still needs, looked up now. */
  buildSetup: (workspaceId: string, roles: readonly RepositoryRole[], data: DataNeed | 'unknown') => Promise<SetupRow[]>;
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
export function releaseClaim(options: Pick<LiveServiceOptions, 'dataDir' | 'tokenFor'> & { repositories?: (workspaceId: string) => Repositories }): (workspaceId: string) => Promise<void> {
  const portable = portability({ dataDir: options.dataDir, configFor: (id) => readConfig(options.dataDir, id, options.repositories?.(id)), envFor: credentialsFor(options.tokenFor) });
  return (workspaceId) => portable.claim(workspaceId, true);
}

export function createLiveService(options: LiveServiceOptions): LiveService {
  let engine: Pick<Engine, 'gitlab' | 'readiness'> | null = null;
  const attached = () => {
    if (!engine) throw new Error('the live service is not attached to an engine');
    return engine;
  };
  // Without an engine there are no GitLab projects to know of. The addresses a person gave still count.
  const configFor = (workspaceId: string) => readConfig(options.dataDir, workspaceId, engine?.gitlab.repositories(workspaceId));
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
    buildSetup: async (workspaceId, roles, data) => {
      const bound = await attached().gitlab.describe(workspaceId);
      return inspectBuildSetup({
        dataDir, workspaceId, roles, data, bound, envFor, readiness: attached().readiness(workspaceId),
        hasToken: async (origin) => Boolean(await options.tokenFor(origin)),
      });
    },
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

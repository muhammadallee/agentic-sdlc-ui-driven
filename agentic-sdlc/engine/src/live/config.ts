/**
 * What is known about the repositories of a workspace: their addresses, and how they are checked.
 *
 * An address comes from the GitLab projects of the workspace, from existing source a person pointed at, or from
 * `<dataDir>/config/workspaces/<id>.json`, which people wrote by hand before the page could ask. How a repository is
 * checked comes from the page, and until somebody answered there, from that file. Nothing an agent produces is read here.
 */
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { PhaseBlockedError } from '../engine/phase-runner.ts';
import type { Repositories } from '../gitlab/service.ts';
import { resolveInside } from '../platform/paths.ts';
import { answerFor, applyAnswer, readChecks } from './checks.ts';
import { CheckContainer, type RepositoryRole, type WorkspaceLiveConfig } from './repositories.ts';
import { readSources } from './source.ts';

const text = z.string().trim().min(1);
const Repository = z.strictObject({
  /** Left out when the address is known from the page. */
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

export const ROLES: readonly RepositoryRole[] = ['backend', 'frontend'];

/** The clone address of a GitLab project of the workspace. Null while GitLab has not named it. */
export function boundRemote(bound: Repositories | undefined, role: RepositoryRole): string | null {
  const url = bound?.projects.find((p) => p.role === role)?.web_url;
  return url ? `${url}.git` : null;
}

/** `answered: false` leaves out what was said on the page, to see what the file alone says. */
export function readConfig(dataDir: string, workspaceId: string, bound?: Repositories, answered = true): WorkspaceLiveConfig {
  const file = resolveInside(dataDir, `config/workspaces/${workspaceId}.json`);
  const chosen = readSources(dataDir, workspaceId);
  const plain: WorkspaceLiveConfig['repositories'] = {};
  for (const role of ROLES) {
    const source = chosen[role];
    const project = boundRemote(bound, role);
    if (source) plain[role] = { remote: source.remote, base: source.base, checks: [] };
    else if (project) plain[role] = { remote: project, base: 'main', checks: [] };
  }
  let written: z.output<typeof Config> = { repositories: {} };
  if (existsSync(file)) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new PhaseBlockedError(`${file} is not valid JSON.`);
    }
    const parsed = Config.safeParse(raw);
    if (!parsed.success) throw new PhaseBlockedError(`${file} is not a valid live configuration: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    written = parsed.data;
  }
  const stored = answered ? readChecks(dataDir, workspaceId) : {};
  const repositories: WorkspaceLiveConfig['repositories'] = {};
  for (const role of ROLES) {
    const own = written.repositories[role];
    if (own?.remote && hasCredential(own.remote)) throw new PhaseBlockedError(`The ${role} remote in ${file} contains a credential. Take it out of the URL: it would end up in logs and error messages. The token is read from the operating system's credential store.`);
    const known = plain[role];
    // The file wins over the address known from the page, and adds its other settings to it.
    const remote = own?.remote ?? known?.remote;
    if (own && !remote) throw new PhaseBlockedError(`${file} describes the ${role} without a remote, and no existing source was chosen for it. Add the remote or choose the source on the Workspaces page.`);
    if (!remote) continue;
    const config = { checks: [], ...own, remote, base: own?.base ?? (own?.remote && own.remote !== known?.remote ? 'main' : known?.base ?? 'main') };
    const answer = answerFor(stored, role, remote);
    repositories[role] = answer ? applyAnswer(config, answer) : config;
  }
  return { repositories, ...(written.oracle_check ? { oracle_check: written.oracle_check } : {}) };
}

/**
 * How each repository of a workspace is installed and checked, and where that runs. A person answers it on the page.
 *
 * The commands execute code that agents wrote, so the answer is about this computer: it is kept in the data folder, it
 * never travels in a package, and it belongs to one repository address. Another address is asked about again.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { repositoryKey } from '../catalogue/store.ts';
import { writeFileAtomic } from '../platform/atomic-write.ts';
import { resolveInside } from '../platform/paths.ts';
import { CheckContainer, type RepositoryConfig, type RepositoryRole } from './repositories.ts';

const word = z.string().min(1).max(500);
const Command = z.array(word).min(1).max(40);
export const ChecksInput = z.strictObject({
  /** Runs before the checks. In a container it is the only step that may use the network. */
  install: z.array(Command).max(5),
  /** All of these have to pass. */
  checks: z.array(Command).min(1, 'enter at least one command that checks the code').max(10),
  place: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('container'), image: CheckContainer.shape.image, runtime: z.enum(['docker', 'podman']).default('docker') }),
    z.strictObject({ kind: z.literal('this_computer') }),
  ]),
});
export type ChecksInput = z.output<typeof ChecksInput>;
const Answer = ChecksInput.extend({ remote: z.string().nullable(), actor_id: z.string(), at: z.string() });
export type ChecksAnswer = z.output<typeof Answer>;
const Stored = z.strictObject({ backend: Answer.optional(), frontend: Answer.optional() });
type StoredChecks = Partial<Record<RepositoryRole, ChecksAnswer>>;

export interface ChecksView {
  role: RepositoryRole;
  remote: string | null;
  /** What applies now, or null while nobody has said it completely. */
  answer: ChecksInput | null;
  decided_by: 'person' | 'file' | null;
  /** What to start the form with. */
  proposal: ChecksInput;
}

const fileOf = (dataDir: string, workspaceId: string) => resolveInside(dataDir, `config/checks/${workspaceId}.json`);

/** A file that cannot be read counts as nothing answered: then the page asks, and no check runs. */
export function readChecks(dataDir: string, workspaceId: string): StoredChecks {
  const file = fileOf(dataDir, workspaceId);
  if (!existsSync(file)) return {};
  try {
    const { backend, frontend } = Stored.parse(JSON.parse(readFileSync(file, 'utf8')));
    return { ...(backend ? { backend } : {}), ...(frontend ? { frontend } : {}) };
  } catch {
    return {};
  }
}

export async function writeChecks(dataDir: string, workspaceId: string, role: RepositoryRole, answer: ChecksAnswer): Promise<void> {
  const file = fileOf(dataDir, workspaceId);
  mkdirSync(dirname(file), { recursive: true });
  await writeFileAtomic(file, `${JSON.stringify({ ...readChecks(dataDir, workspaceId), [role]: answer }, null, 2)}\n`);
}

/** The answer for a repository, unless it was given for another address. One given before there was an address counts. */
export function answerFor(stored: StoredChecks, role: RepositoryRole, remote: string | null): ChecksAnswer | null {
  const answer = stored[role];
  if (!answer) return null;
  return answer.remote === null || remote === null || repositoryKey(answer.remote) === repositoryKey(remote) ? answer : null;
}

/** The answer in the form the runners use. It takes the place of the commands and the container of a hand-written file. */
export function applyAnswer(config: RepositoryConfig, answer: ChecksInput): RepositoryConfig {
  const rest = { ...config };
  delete rest.container;
  return answer.place.kind === 'container'
    ? { ...rest, checks: answer.checks, container: { runtime: answer.place.runtime, image: answer.place.image, network: 'none', prepare: answer.install } }
    : { ...rest, checks: [...answer.install, ...answer.checks] };
}

/** What a hand-written file says, in the form of the page. A file without a container does not say where the checks run. */
export function writtenAnswer(config: RepositoryConfig | undefined): ChecksInput | null {
  if (!config?.container || config.checks.length === 0) return null;
  return { install: config.container.prepare, checks: config.checks, place: { kind: 'container', image: config.container.image, runtime: config.container.runtime } };
}

/** What is known about a repository without running anything in it. */
export interface BuildFacts {
  files: readonly string[];
  /** The content of package.json, if there is one. */
  manifest: string | null;
}

const CHECK_SCRIPTS = ['lint', 'typecheck', 'test', 'build', 'e2e'] as const;

function proposeNode(manifest: string | null): ChecksInput {
  let scripts: string[] = [];
  let playwright: string | undefined;
  try {
    const read = JSON.parse(manifest ?? '{}') as { scripts?: Record<string, unknown>; dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> };
    scripts = Object.keys(read.scripts ?? {});
    const version = { ...read.dependencies, ...read.devDependencies }['@playwright/test'];
    if (typeof version === 'string') playwright = /^[~^]?(\d+\.\d+\.\d+)$/.exec(version)?.[1];
  } catch { /* A person fills it in. */ }
  const known = CHECK_SCRIPTS.filter((name) => scripts.includes(name));
  // Unit tests often come later, with the first work package that needs them. Until then this passes without running anything.
  const command = (name: string) => (scripts.includes(name) ? ['npm', 'run', name] : ['npm', 'run', name, '--if-present']);
  return {
    install: [['npm', 'ci', '--ignore-scripts']],
    checks: known.length > 0 ? CHECK_SCRIPTS.filter((name) => name === 'test' || known.includes(name)).map(command) : [['npm', 'test']],
    // Browser tests need the browser that belongs to exactly this version.
    place: { kind: 'container', runtime: 'docker', image: playwright ? `mcr.microsoft.com/playwright:v${playwright}-noble` : 'node:22-bookworm' },
  };
}

/** A starting point for the form. Nothing runs until a person has confirmed it. */
export function proposeChecks(role: RepositoryRole, facts: BuildFacts): ChecksInput {
  const has = (name: string) => facts.files.includes(name);
  if (has('package.json') || (role === 'frontend' && facts.files.length === 0)) return proposeNode(facts.manifest);
  const gradle = has('build.gradle') || has('build.gradle.kts');
  // Database tests start an Oracle container of their own, which does not work from inside another container.
  return { install: [], checks: gradle ? [['gradle', 'build']] : [['mvn', '-B', 'verify']], place: { kind: 'this_computer' } };
}

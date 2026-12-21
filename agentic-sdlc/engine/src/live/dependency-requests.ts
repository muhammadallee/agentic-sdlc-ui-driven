/**
 * An agent cannot run npm, so it cannot add a library. It writes what it needs to `.agentic-requests.json` and the
 * engine does the rest: it adds the exact version to package.json and has the installer write the lockfile,
 * without running any package's scripts. The engine deletes the request file, so it is never committed, and lists
 * what was added in what a person reads afterwards.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Installer } from './scaffold.ts';
import { ExactVersion, NpmName } from './work-packages.ts';

export const REQUEST_FILE = '.agentic-requests.json';
export const LOCKFILE = 'package-lock.json';
export const MAX_REQUESTS = 5;

const Request = z.strictObject({ name: NpmName, version: ExactVersion, dev: z.boolean().default(false), reason: z.string().trim().min(1).max(300) });
export type DependencyRequest = z.output<typeof Request>;
const RequestFile = z.strictObject({ dependencies: z.array(Request) });

/** Reads the request file and deletes it. An empty list when the agent made none. */
export function takeRequests(workTree: string): DependencyRequest[] {
  const file = join(workTree, REQUEST_FILE);
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8');
  rmSync(file, { force: true });
  let parsed: z.output<typeof RequestFile>;
  try {
    parsed = RequestFile.parse(JSON.parse(text));
  } catch (e) {
    const why = e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : 'it is not JSON';
    throw new Error(`The dependency request file is not valid (${why}). Write {"dependencies":[{"name","version","dev","reason"}]} with one exact version each.`);
  }
  if (parsed.dependencies.length > MAX_REQUESTS) throw new Error(`The dependency request file asks for ${parsed.dependencies.length}. A package may ask for at most ${MAX_REQUESTS} dependencies at once.`);
  return parsed.dependencies;
}

/** Adds the requested libraries to package.json and has the installer write the lockfile for them. */
export async function applyDependencies(options: { workTree: string; requests: readonly DependencyRequest[]; install: Installer; signal: AbortSignal }): Promise<void> {
  const file = join(options.workTree, 'package.json');
  if (!existsSync(file)) throw new Error('A dependency was requested, but the repository has no package.json.');
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  for (const request of options.requests) {
    const existing = manifest.dependencies?.[request.name] ?? manifest.devDependencies?.[request.name];
    if (existing !== undefined && existing !== request.version) throw new Error(`${request.name} is already at ${existing}. A request adds a library; it does not change a version a person chose.`);
    const section = request.dev ? 'devDependencies' : 'dependencies';
    manifest[section] = Object.fromEntries(Object.entries({ ...manifest[section], [request.name]: request.version }).sort(([a], [b]) => (a < b ? -1 : 1)));
  }
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  await options.install(options.workTree, options.signal);
  if (!existsSync(join(options.workTree, LOCKFILE))) throw new Error(`The installer did not write ${LOCKFILE}.`);
}

/** The line a commit carries for each dependency an agent asked for, so the record survives later passes. */
export const TRAILER = 'Agentic-Dependency: ';
export function trailerFor(pkgId: string, request: DependencyRequest): string {
  return `${TRAILER}${request.name}@${request.version} ${request.dev ? 'dev' : 'runtime'} ${pkgId} ${request.reason.replace(/\s+/g, ' ')}`;
}
export function describeTrailer(line: string, role: string): string | null {
  const match = new RegExp(`^${TRAILER}(\\S+) (dev|runtime) (\\S+) (.*)$`).exec(line);
  return match ? `- \`${match[1] ?? ''}\` (${role}${match[2] === 'dev' ? ', development only' : ''}, ${match[3] ?? ''}): ${match[4] ?? ''}` : null;
}

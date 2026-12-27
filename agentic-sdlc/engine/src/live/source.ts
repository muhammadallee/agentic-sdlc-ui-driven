/**
 * Existing source that a person points at: a folder on this computer with a clone from GitLab.
 *
 * The folder is only read, to learn where the repository lives. Work is done on the engine's own clones of that
 * repository, so nothing in the folder is ever changed. The choice is kept per workspace, beside the file with the
 * checks, which a person writes and which wins where both say something.
 */
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { EngineError } from '../engine/errors.ts';
import { MAX_CONTRACT_CHARS, parseContract, type OpenApi } from '../catalogue/openapi.ts';
import { writeFileAtomic } from '../platform/atomic-write.ts';
import { resolveInside } from '../platform/paths.ts';
import { git, type RepositoryRole } from './repositories.ts';

const text = z.string().trim().min(1);
export const SourceInput = z.strictObject({
  path: text.max(1000),
  /** Left out to use what the files suggest. */
  role: z.enum(['backend', 'frontend']).optional(),
  /** The branch work starts from. Left out to use the default branch. */
  base: text.max(200).regex(/^(?!-)[\w./-]+$/, 'enter a branch name').optional(),
});
const Source = z.strictObject({
  path: text, remote: text, role: z.enum(['backend', 'frontend']), base: text, commit: text,
  files: z.int(), languages: z.array(z.string()), build: z.array(z.string()),
});
export type Source = z.output<typeof Source>;
export type SourceReport = Source & {
  /** What a person should know before they go on. */
  warnings: string[];
};

const LANGUAGES: Record<string, string> = {
  '.java': 'Java', '.kt': 'Kotlin', '.cs': 'C#', '.go': 'Go', '.py': 'Python', '.ts': 'TypeScript', '.tsx': 'TypeScript', '.js': 'JavaScript', '.jsx': 'JavaScript',
  '.mjs': 'JavaScript', '.vue': 'Vue', '.svelte': 'Svelte', '.sql': 'SQL', '.pks': 'PL/SQL', '.pkb': 'PL/SQL', '.php': 'PHP', '.rb': 'Ruby', '.rs': 'Rust',
};
const BUILD = ['pom.xml', 'build.gradle', 'build.gradle.kts', 'package.json', 'go.mod', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'Dockerfile', '.gitlab-ci.yml'];

/** The address without a user name or password. A clone often carries the token it was made with. */
export function withoutCredential(remote: string): string {
  try {
    const url = new URL(remote);
    if (!/^https?:$/.test(url.protocol)) return remote;
    url.username = '';
    url.password = '';
    return url.href;
  } catch {
    return remote; // A local path or scp-style `git@host:path`.
  }
}

function guessRole(raw: string, build: string[]): RepositoryRole {
  if (!build.includes('package.json')) return 'backend';
  try {
    const manifest = JSON.parse(raw) as { dependencies?: object; devDependencies?: object };
    const used = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
    return used.some((name) => /^(react|vue|svelte|@angular\/core|vite|next)$/.test(name)) && !build.some((b) => /^(pom\.xml|build\.gradle)/.test(b)) ? 'frontend' : 'backend';
  } catch {
    return 'backend';
  }
}

/** Looks at the folder and says what it holds. Changes nothing. */
export async function inspectSource(input: z.output<typeof SourceInput>): Promise<SourceReport> {
  if (!isAbsolute(input.path)) throw new EngineError('invalid', 'Enter the full path of the folder, such as D:\\work\\shop-api.');
  const folder = resolve(input.path);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new EngineError('invalid', `There is no folder ${folder} on this computer.`);
  // Without this, `git status` may write a refreshed index into the person's clone.
  const run = (...args: string[]) => git(['-C', folder, ...args], { env: { GIT_OPTIONAL_LOCKS: '0' } }).then((out) => out.trim());
  const ask = (...args: string[]) => run(...args).catch(() => '');
  const top = await ask('rev-parse', '--show-toplevel');
  if (!top) throw new EngineError('invalid', `${folder} is not a git repository, or git does not trust it. Clone the project from GitLab and choose that folder.`);
  const path = resolve(top);
  const origin = await ask('remote', 'get-url', 'origin');
  if (!origin) throw new EngineError('invalid', `${path} has no remote called origin, so there is no GitLab project to work on. Clone the project from GitLab and choose that folder.`);

  const base = input.base ?? (((await ask('symbolic-ref', '--short', 'refs/remotes/origin/HEAD')).replace(/^origin\//, '') || await ask('branch', '--show-current')) || 'main');
  const commit = await ask('rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}^{commit}`);
  if (!commit) throw new EngineError('invalid', `The repository has no branch ${base} on GitLab that this folder knows of. Fetch it, or enter another branch.`);

  const listed = (await run('ls-tree', '-r', '--name-only', '-z', '--full-tree', commit)).split('\0').filter(Boolean);
  const counts = new Map<string, number>();
  for (const file of listed) {
    const language = LANGUAGES[extname(file).toLowerCase()];
    if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  const build = BUILD.filter((name) => listed.includes(name));
  // From the commit that is worked on. The folder can be on another branch.
  const manifest = build.includes('package.json') ? await ask('show', `${commit}:package.json`) : '';
  const warnings: string[] = [];
  if (await ask('status', '--porcelain')) warnings.push('The folder has changes that are not committed. They are not part of the work.');
  const ahead = Number(await ask('rev-list', '--count', `${commit}..HEAD`));
  if (ahead > 0) warnings.push(`The folder has ${ahead} ${ahead === 1 ? 'commit' : 'commits'} that ${ahead === 1 ? 'is' : 'are'} not on ${base} in GitLab. Push and merge first if the work needs ${ahead === 1 ? 'it' : 'them'}.`);
  return {
    path, remote: withoutCredential(origin), role: input.role ?? guessRole(manifest, build), base, commit, files: listed.length,
    languages: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name), build, warnings,
  };
}

/** The last part of a repository's address, which is what people call it. */
export const repositoryName = (remote: string): string => remote.replace(/[/\\]+$/, '').split(/[/\\:]/).at(-1)?.replace(/\.git$/, '') ?? '';

/** The package.json of a clone at a commit, or null. */
export async function readManifest(folder: string, commit: string): Promise<string | null> {
  return git(['-C', folder, 'show', `${commit}:package.json`], { env: { GIT_OPTIONAL_LOCKS: '0' } }).catch(() => null);
}

/** The API contract a clone holds at a commit: the one nearest to the top. Null when there is none that can be read. */
export async function readContract(folder: string, commit: string): Promise<{ path: string; document: OpenApi } | null> {
  const run = (...args: string[]) => git(['-C', folder, ...args], { env: { GIT_OPTIONAL_LOCKS: '0' } });
  try {
    const files = (await run('ls-tree', '-r', '--name-only', '-z', '--full-tree', commit)).split('\0')
      .filter((f) => /(?:^|\/)(?:openapi|swagger)\.(?:json|ya?ml)$/i.test(f) && !/(?:^|\/)(?:node_modules|test|tests)\//.test(f))
      .sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1)).slice(0, 5);
    for (const path of files) {
      if (Number(await run('cat-file', '-s', `${commit}:${path}`)) > MAX_CONTRACT_CHARS) continue;
      const read = parseContract(await run('cat-file', 'blob', `${commit}:${path}`));
      if (read.ok) return { path, document: read.document };
    }
  } catch { /* The source can be used without a contract. */ }
  return null;
}

/** The remote the hand-written file names for a repository, which is the one that is used, or null. */
export function writtenRemote(dataDir: string, workspaceId: string, role: RepositoryRole): string | null {
  try {
    const raw = JSON.parse(readFileSync(resolveInside(dataDir, `config/workspaces/${workspaceId}.json`), 'utf8')) as { repositories?: Partial<Record<RepositoryRole, { remote?: unknown }>> };
    const remote = raw.repositories?.[role]?.remote;
    return typeof remote === 'string' ? remote : null;
  } catch {
    return null;
  }
}

const fileOf = (dataDir: string, workspaceId: string) => resolveInside(dataDir, `config/sources/${workspaceId}.json`);

export type Sources = Partial<Record<RepositoryRole, Source>>;
const Stored = z.strictObject({ backend: Source.optional(), frontend: Source.optional() });

/** What people pointed at for a workspace. A file that cannot be read counts as nothing chosen. */
export function readSources(dataDir: string, workspaceId: string): Sources {
  const file = fileOf(dataDir, workspaceId);
  if (!existsSync(file)) return {};
  try {
    const { backend, frontend } = Stored.parse(JSON.parse(readFileSync(file, 'utf8')));
    return { ...(backend ? { backend } : {}), ...(frontend ? { frontend } : {}) };
  } catch {
    return {};
  }
}

export async function writeSource(dataDir: string, workspaceId: string, source: Source): Promise<void> {
  const file = fileOf(dataDir, workspaceId);
  mkdirSync(dirname(file), { recursive: true });
  await writeFileAtomic(file, `${JSON.stringify({ ...readSources(dataDir, workspaceId), [source.role]: source }, null, 2)}\n`);
}

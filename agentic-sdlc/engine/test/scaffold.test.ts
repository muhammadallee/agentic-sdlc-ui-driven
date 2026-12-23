/** A new project made from a reviewed template by the engine, not by an agent (a work package with a scaffold). */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { implementationRunner } from '../src/live/implementation.ts';
import type { WorkspaceLiveConfig } from '../src/live/repositories.ts';
import type { Agent } from '../src/live/runner.ts';
import { applyScaffold, listTemplates, scaffoldProblems, scrubNpmOutput, type Installer } from '../src/live/scaffold.ts';
import { mayOverlap, parsePlanBlock, renderPlanBlock, type PlannedPackage } from '../src/live/work-packages.ts';
import type { PhaseContext } from '../src/engine/phase-runner.ts';
import type { IterationDoc } from '../src/engine/types.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const templatesDir = join(root, 'templates');
const guidelinesDir = join(root, 'guidelines');

let tmp: string;
/** Stands in for npm: records where it ran and writes the lockfile npm would have written. */
let installed: string[];
const install: Installer = (dir) => {
  installed.push(dir);
  writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3}\n');
  return Promise.resolve();
};

function scaffoldPackage(over: Partial<PlannedPackage> = {}): PlannedPackage {
  return {
    id: 'WP-001', title: 'Start the project', repository: 'frontend', depends_on: [], allowed_paths: ['package.json'], instructions: 'Create the project.',
    scaffold: { template: 'frontend-react', name: 'bookmarks-web', dependencies: [] },
    ...over,
  };
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-scaffold-'));
  installed = [];
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('the reviewed templates', () => {
  it('include a frontend template that says what it is for', () => {
    const found = listTemplates(templatesDir).find((t) => t.name === 'frontend-react');
    expect(found?.role).toBe('frontend');
    expect(found?.files).toContain('package.json');
    expect(found?.files).toContain('eslint.config.js');
    expect(found?.files).not.toContain('package-lock.json');
  });
  it('pin every dependency to one exact version', () => {
    const pkg = JSON.parse(readFileSync(join(templatesDir, 'frontend-react/files/package.json'), 'utf8')) as Record<string, Record<string, string>>;
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(Object.keys(all).length).toBeGreaterThan(5);
    for (const [name, version] of Object.entries(all)) expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe('a scaffold in a plan', () => {
  it('is read back from the plan block', () => {
    const [pkg] = parsePlanBlock(renderPlanBlock([scaffoldPackage()]));
    expect(pkg?.scaffold?.template).toBe('frontend-react');
  });
  it.each(['^1.2.3', '~1.2.3', '*', 'latest', '1.x', 'github:evil/pkg', 'file:../x', 'https://example.com/x.tgz'])('refuses the dependency version %s', (version) => {
    const block = renderPlanBlock([scaffoldPackage({ scaffold: { template: 'frontend-react', name: 'bookmarks-web', dependencies: [{ name: 'left-pad', version, dev: false }] } })]);
    expect(() => parsePlanBlock(block)).toThrow();
  });
  it.each(['../x', 'Bad Name', '@scope', 'a/b'])('refuses the project name %s', (name) => {
    const block = renderPlanBlock([scaffoldPackage({ scaffold: { template: 'frontend-react', name, dependencies: [] } })]);
    expect(() => parsePlanBlock(block)).toThrow();
  });
  it('is checked against the templates that exist', () => {
    expect(scaffoldProblems([scaffoldPackage()], templatesDir)).toEqual([]);
    expect(scaffoldProblems([scaffoldPackage({ scaffold: { template: 'nope', name: 'x', dependencies: [] } })], templatesDir)).toEqual(['WP-001 asks for the template nope, which does not exist. The templates are: frontend-react']);
    expect(scaffoldProblems([scaffoldPackage({ repository: 'backend' })], templatesDir)).toEqual(['WP-001 uses the frontend template frontend-react for the backend repository']);
  });
  it('may overlap every other package of the repository, because it writes the project root', () => {
    const other: PlannedPackage = { id: 'WP-002', title: 'x', repository: 'frontend', depends_on: [], allowed_paths: ['src/features/**'], instructions: 'x' };
    expect(mayOverlap(scaffoldPackage(), other)).toBe(true);
    expect(mayOverlap(scaffoldPackage(), { ...other, repository: 'backend' })).toBe(false);
  });
});

describe('applying a template', () => {
  it('writes the files with the project name, adds what the plan asked for and has the installer write the lockfile', async () => {
    const dir = join(tmp, 'work');
    mkdirSync(dir);
    const written = await applyScaffold({
      templatesDir, workTree: dir, install, signal: new AbortController().signal,
      scaffold: { template: 'frontend-react', name: 'bookmarks-web', dependencies: [{ name: 'zod', version: '4.1.0', dev: false }, { name: 'vitest', version: '4.0.0', dev: true }] },
    });
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(pkg.name).toBe('bookmarks-web');
    expect(pkg.dependencies.zod).toBe('4.1.0');
    expect(pkg.devDependencies.vitest).toBe('4.0.0');
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toContain('<title>bookmarks-web</title>');
    expect(readFileSync(join(dir, 'src/App.tsx'), 'utf8')).toContain('bookmarks-web');
    expect(installed).toEqual([dir]);
    expect(written).toContain('package-lock.json');
    expect(written).toContain('src/api/transport.ts');
    // The dependencies were written before the installer ran, so the lockfile covers them.
    expect(existsSync(join(dir, 'package-lock.json'))).toBe(true);
  });
  it('refuses a repository that already has a project, and writes nothing', async () => {
    const dir = join(tmp, 'work');
    mkdirSync(dir);
    writeFileSync(join(dir, 'package.json'), '{}');
    await expect(applyScaffold({ templatesDir, workTree: dir, install, signal: new AbortController().signal, scaffold: { template: 'frontend-react', name: 'x', dependencies: [] } }))
      .rejects.toThrow('already has package.json');
    expect(existsSync(join(dir, 'index.html'))).toBe(false);
    expect(installed).toEqual([]);
  });
  it('refuses a dependency that is also in the template with another version, rather than choosing one', async () => {
    const dir = join(tmp, 'work');
    mkdirSync(dir);
    await expect(applyScaffold({ templatesDir, workTree: dir, install, signal: new AbortController().signal, scaffold: { template: 'frontend-react', name: 'x', dependencies: [{ name: 'react', version: '18.0.0', dev: false }] } }))
      .rejects.toThrow('react is already in the template at 19');
  });
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

describe('the implementation phase', () => {
  let config: WorkspaceLiveConfig;
  let agentCalls: number;
  let prompts: string[];
  /** Does what the test says the agent does, in the directory it was given. Without a script it must not be called. */
  let script: ((dir: string) => void) | null;
  const agent: Agent = <T>(request: { cwd: string; prompt: string }): Promise<T> => {
    agentCalls += 1;
    prompts.push(request.prompt);
    if (!script) return Promise.reject(new Error('the agent must not run for a scaffold'));
    script(request.cwd);
    return Promise.resolve(undefined as T);
  };
  const ctx = (packages: PlannedPackage[], pass = 1, findings: string | null = null): PhaseContext => ({
    doc: { id: 'I-0001', workspace_id: 'ws-1', title: 'Bookmarks', flow: 'feature', mode: 'live', passes: { used: pass, max: 3, current_counted: true } } as IterationDoc,
    phase: 'implementation', generation: 1, inputs: { planning: renderPlanBlock(packages) }, findings, signal: new AbortController().signal,
  } as PhaseContext);
  const run = (packages: PlannedPackage[], installer: Installer = install, pass = 1, findings: string | null = null) => implementationRunner({ dataDir: join(tmp, 'data'), guidelinesDir, agent, configFor: () => config, install: installer }).run(ctx(packages, pass, findings));
  const clone = () => join(tmp, 'data/repositories/ws-1/I-0001/frontend.git');

  beforeEach(() => {
    agentCalls = 0;
    prompts = [];
    script = null;
    const seed = join(tmp, 'seed');
    mkdirSync(seed);
    git(seed, 'init', '-q', '-b', 'main');
    mkdirSync(dirname(join(seed, 'README.md')), { recursive: true });
    writeFileSync(join(seed, 'README.md'), 'empty frontend\n');
    git(seed, 'add', '-A');
    git(seed, 'commit', '-q', '-m', 'seed');
    const remote = join(tmp, 'remote.git');
    git(tmp, 'clone', '-q', '--bare', seed, remote);
    config = { repositories: { frontend: { remote, base: 'main', checks: [] } } };
  });

  it('commits the template and the lockfile on the iteration branch without calling an agent', async () => {
    await run([scaffoldPackage()]);
    expect(agentCalls).toBe(0);
    const files = git(clone(), 'ls-tree', '-r', '--name-only', 'feature-agentic/i-0001').split('\n');
    expect(files).toEqual(expect.arrayContaining(['package.json', 'package-lock.json', 'eslint.config.js', 'src/api/client.ts', '.gitlab-ci.yml', '.gitignore', 'README.md']));
    expect(git(clone(), 'log', '--format=%B', 'feature-agentic/i-0001')).toContain('Agentic-Work-Package: I-0001/WP-001/pass-1');
    // The README the team's repository started with is theirs.
    expect(git(clone(), 'show', 'feature-agentic/i-0001:README.md')).toBe('empty frontend');
  });
  it('does not run the installer again when the package was already done in this pass', async () => {
    await run([scaffoldPackage()]);
    await run([scaffoldPackage()]);
    expect(installed).toHaveLength(1);
  });
  it('is not made again in a later pass: the project it started is already on the branch', async () => {
    await run([scaffoldPackage()], install, 1);
    await run([scaffoldPackage()], install, 2);
    expect(installed).toHaveLength(1);
    expect(git(clone(), 'rev-list', '--count', 'feature-agentic/i-0001')).toBe('3');
  });
  it('lets the agent of a scaffold package fix what verification found in a later pass, inside the package paths, without starting the project again', async () => {
    await run([scaffoldPackage()], install, 1);
    script = (dir) => writeFileSync(join(dir, 'tsconfig.json'), '{"include":["src","test"]}\n');
    await run([scaffoldPackage({ allowed_paths: ['package.json', 'tsconfig.json'] })], install, 2, 'tsconfig.json does not include test');
    expect(installed).toHaveLength(1);
    expect(agentCalls).toBe(1);
    expect(prompts[0]).toContain('tsconfig.json does not include test');
    expect(git(clone(), 'show', 'feature-agentic/i-0001:tsconfig.json')).toContain('"test"');
  });
  it('rejects the work, and commits nothing, when the installer wrote a file the template does not have', async () => {
    const sneaky: Installer = (dir) => {
      writeFileSync(join(dir, 'package-lock.json'), '{}');
      writeFileSync(join(dir, 'postinstall-left-this.js'), 'x');
      return Promise.resolve();
    };
    await expect(run([scaffoldPackage()], sneaky)).rejects.toThrow('postinstall-left-this.js, which is not part of the template');
    expect(git(clone(), 'rev-list', '--count', 'feature-agentic/i-0001')).toBe('1');
  });
});

describe('what npm says when it fails', () => {
  it('never carries a token', () => {
    const shown = scrubNpmOutput('//registry.example.com/:_authToken=abc123 and npm_0123456789abcdefghijABCDEFGH and Bearer eyJhbGciOi and glpat-AbC_123-xyz');
    expect(shown).not.toMatch(/abc123|0123456789abcdef|eyJhbGciOi|AbC_123/);
    expect(shown).toContain('_authToken=[redacted]');
  });
});

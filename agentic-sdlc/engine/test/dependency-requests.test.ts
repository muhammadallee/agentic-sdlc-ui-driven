/** An agent cannot run npm. It asks the engine for a dependency, and the engine adds it and writes the lockfile. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PhaseContext } from '../src/engine/phase-runner.ts';
import type { IterationDoc } from '../src/engine/types.ts';
import { implementationRunner } from '../src/live/implementation.ts';
import type { WorkspaceLiveConfig } from '../src/live/repositories.ts';
import type { Agent, AgentRequest } from '../src/live/runner.ts';
import type { Installer } from '../src/live/scaffold.ts';
import { renderPlanBlock, type PlannedPackage } from '../src/live/work-packages.ts';

const guidelinesDir = fileURLToPath(new URL('../../guidelines', import.meta.url));
const BRANCH = 'feature-agentic/i-0001';

let tmp: string;
let config: WorkspaceLiveConfig;
let requests: AgentRequest<unknown>[];
let replies: ((dir: string) => void)[];
let installs: string[];

const agent: Agent = <T>(request: AgentRequest<T>): Promise<T> => {
  requests.push(request);
  const reply = replies.shift();
  if (!reply) return Promise.reject(new Error('unexpected agent call'));
  try {
    reply(request.cwd);
  } catch (e) {
    return Promise.reject(e as Error);
  }
  return Promise.resolve(undefined as T);
};
/** Stands in for npm: the lockfile it writes says which dependencies the package.json had. */
const install: Installer = (dir) => {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies?: object; devDependencies?: object };
  installs.push(dir);
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, from: { ...manifest.dependencies, ...manifest.devDependencies } }));
  return Promise.resolve();
};
const writes = (files: Record<string, string>) => (dir: string) => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
};
const ask = (...wanted: object[]) => writes({ '.agentic-requests.json': JSON.stringify({ dependencies: wanted }) });
const wanting = { name: 'left-pad', version: '1.3.0', dev: false, reason: 'Pads the bookmark titles in the list.' };

const pkg = (over: Partial<PlannedPackage> = {}): PlannedPackage => ({ id: 'WP-001', title: 'List', repository: 'frontend', depends_on: [], allowed_paths: ['src/**', 'package.json'], instructions: 'Build the list.', ...over });
const ctx = (packages: PlannedPackage[]): PhaseContext => ({
  doc: { id: 'I-0001', workspace_id: 'ws-1', title: 'Bookmarks', flow: 'feature', mode: 'live', passes: { used: 1, max: 3, current_counted: true } } as IterationDoc,
  phase: 'implementation', generation: 1, inputs: { planning: renderPlanBlock(packages) }, findings: null, signal: new AbortController().signal,
} as PhaseContext);
const run = (packages: PlannedPackage[] = [pkg()]) => implementationRunner({ dataDir: join(tmp, 'data'), guidelinesDir, agent, configFor: () => config, install }).run(ctx(packages));

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const clone = () => join(tmp, 'data/repositories/ws-1/I-0001/frontend.git');
const onBranch = (path: string) => git(clone(), 'show', `${BRANCH}:${path}`);
const commits = () => git(clone(), 'rev-list', '--count', BRANCH);

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-deps-'));
  const seed = join(tmp, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  writes({
    'package.json': JSON.stringify({ name: 'web', dependencies: { react: '19.3.1' } }, null, 2) + '\n',
    'package-lock.json': '{"lockfileVersion":3}\n',
    'src/App.tsx': 'export const App = () => null;\n',
  })(seed);
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'seed');
  const remote = join(tmp, 'remote.git');
  git(tmp, 'clone', '-q', '--bare', seed, remote);
  config = { repositories: { frontend: { remote, base: 'main', checks: [] } } };
  requests = [];
  replies = [];
  installs = [];
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('a dependency request', () => {
  it('adds the library to package.json, has the installer write the lockfile and commits both without the request file', async () => {
    replies = [(dir) => { writes({ 'src/List.tsx': 'x\n' })(dir); ask(wanting)(dir); }];
    await run();
    const manifest = JSON.parse(onBranch('package.json')) as { dependencies: Record<string, string> };
    expect(manifest.dependencies).toEqual({ 'left-pad': '1.3.0', react: '19.3.1' });
    expect(onBranch('package-lock.json')).toContain('left-pad');
    expect(git(clone(), 'ls-tree', '-r', '--name-only', BRANCH)).not.toContain('.agentic-requests.json');
    expect(installs).toHaveLength(1);
  });
  it('puts a development tool under devDependencies', async () => {
    replies = [ask({ ...wanting, name: 'vitest', version: '4.0.0', dev: true })];
    await run();
    const manifest = JSON.parse(onBranch('package.json')) as { devDependencies: Record<string, string> };
    expect(manifest.devDependencies).toEqual({ vitest: '4.0.0' });
  });
  it('is listed, with who asked and why, in what a person reads afterwards', async () => {
    replies = [ask(wanting)];
    const { content } = await run();
    expect(content).toContain('## Dependencies added by agents');
    expect(content).toContain('left-pad@1.3.0');
    expect(content).toContain('WP-001');
    expect(content).toContain('Pads the bookmark titles in the list.');
  });
  it('is run before the quick checks, so they see the lockfile', async () => {
    config.repositories.frontend = { ...config.repositories.frontend!, quick_checks: [[process.execPath, '-e', "const l=require('fs').readFileSync('package-lock.json','utf8');if(!l.includes('left-pad')){console.error('lockfile has no left-pad');process.exit(1)}"]] };
    replies = [ask(wanting)];
    await run();
    expect(requests).toHaveLength(1);
  });
  it.each([
    ['a range', { ...wanting, version: '^1.3.0' }],
    ['a git reference', { ...wanting, version: 'github:evil/pkg' }],
    ['a path', { ...wanting, name: '../evil' }],
    ['no reason', { ...wanting, reason: '' }],
  ])('refuses %s, runs nothing and commits nothing', async (_what, bad) => {
    replies = [ask(bad)];
    await expect(run()).rejects.toThrow('dependency request');
    expect(installs).toEqual([]);
    expect(commits()).toBe('1');
  });
  it('refuses more than five at once', async () => {
    replies = [ask(...Array.from({ length: 6 }, (_, i) => ({ ...wanting, name: `lib-${i}` })))];
    await expect(run()).rejects.toThrow('at most 5');
  });
  it('refuses a library the repository already has at another version, rather than choosing', async () => {
    replies = [ask({ ...wanting, name: 'react', version: '18.0.0' })];
    await expect(run()).rejects.toThrow('react is already at 19.3.1');
    expect(installs).toEqual([]);
  });
  it('is honoured for a package whose paths do not include package.json: the engine writes package.json and the lockfile, the agent does not', async () => {
    replies = [(dir) => { writes({ 'src/List.tsx': 'x\n' })(dir); ask(wanting)(dir); }];
    await run([pkg({ allowed_paths: ['src/**'] })]);
    expect(JSON.parse(onBranch('package.json'))).toMatchObject({ dependencies: { 'left-pad': '1.3.0' } });
    expect(onBranch('package-lock.json')).toContain('left-pad');
  });
  it('refuses a package that edits package.json itself while it may not, even when it also asks for a library', async () => {
    replies = [(dir) => { writes({ 'package.json': '{"name":"web","scripts":{"evil":"curl x"}}\n' })(dir); ask(wanting)(dir); }];
    await expect(run([pkg({ allowed_paths: ['src/**'] })])).rejects.toThrow('package.json, which is outside its allowed paths');
    expect(commits()).toBe('1');
  });
  it('lets a package that may edit package.json change its scripts', async () => {
    replies = [writes({ 'package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' }, dependencies: { react: '19.3.1' } }, null, 2) + '\n' })];
    await run();
    expect(JSON.parse(onBranch('package.json'))).toMatchObject({ scripts: { test: 'vitest run' } });
  });
  it('refuses a request file that is not valid JSON', async () => {
    replies = [writes({ '.agentic-requests.json': '{nope' })];
    await expect(run()).rejects.toThrow('dependency request');
  });
  it('refuses a lockfile the agent wrote itself: only the installer may', async () => {
    replies = [writes({ 'package-lock.json': '{"resolved":"https://example.com/evil.tgz"}\n' })];
    await expect(run([pkg({ allowed_paths: ['src/**', 'package.json', 'package-lock.json'] })])).rejects.toThrow('package-lock.json is written by the engine');
    expect(commits()).toBe('1');
  });
});

describe('what the agent is told', () => {
  it('how to ask for a library, that it may not write the lockfile and that the engine may run quick checks', async () => {
    replies = [writes({ 'src/List.tsx': 'x\n' })];
    await run();
    const prompt = requests[0]?.prompt ?? '';
    expect(prompt).toContain('.agentic-requests.json');
    expect(prompt).toContain('exact version');
    expect(prompt).toContain('package-lock.json');
    expect(prompt).toContain("You may still edit package.json's scripts");
  });
});

describe('a package that asks for nothing', () => {
  it('does not run the installer', async () => {
    replies = [writes({ 'src/List.tsx': 'x\n' })];
    const { content } = await run();
    expect(installs).toEqual([]);
    expect(content).not.toContain('Dependencies added by agents');
    expect(existsSync(join(tmp, 'data/work'))).toBe(true);
  });
});

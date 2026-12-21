/** A package's own quick checks run on what its agent wrote, and the agent gets bounded chances to fix what they find. */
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
import { renderPlanBlock, type PlannedPackage } from '../src/live/work-packages.ts';

const guidelinesDir = fileURLToPath(new URL('../../guidelines', import.meta.url));
const BRANCH = 'feature-agentic/i-0001';

let tmp: string;
let config: WorkspaceLiveConfig;
let requests: AgentRequest<unknown>[];
let replies: ((dir: string) => void)[];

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
const writes = (files: Record<string, string>) => (dir: string) => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
};
const pkg: PlannedPackage = { id: 'WP-001', title: 'Build it', repository: 'backend', depends_on: [], allowed_paths: ['src/**'], instructions: 'Build it.' };
const ctx = (): PhaseContext => ({
  doc: { id: 'I-0001', workspace_id: 'ws-1', title: 'Bookmarks', flow: 'feature', mode: 'live', passes: { used: 1, max: 3, current_counted: true } } as IterationDoc,
  phase: 'implementation', generation: 1, inputs: { planning: renderPlanBlock([pkg]) }, findings: null, signal: new AbortController().signal,
} as PhaseContext);
const run = () => implementationRunner({ dataDir: join(tmp, 'data'), guidelinesDir, agent, configFor: () => config }).run(ctx());

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const clone = () => join(tmp, 'data/repositories/ws-1/I-0001/backend.git');
const filesOnBranch = () => git(clone(), 'ls-tree', '-r', '--name-only', BRANCH).split('\n');

/** Fails, saying so, until src/ok.txt exists. Leaves a file of its own behind, as an installer would. */
const needsOk = [process.execPath, '-e', "const fs=require('fs');fs.mkdirSync('node_modules',{recursive:true});fs.writeFileSync('node_modules/left.txt','x');if(!fs.existsSync('src/ok.txt')){console.error('src/ok.txt is missing');process.exit(1)}"];

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-repair-'));
  const seed = join(tmp, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  writes({ 'README.md': 'seed\n', 'src/App.java': 'class App {}\n' })(seed);
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'seed');
  const remote = join(tmp, 'remote.git');
  git(tmp, 'clone', '-q', '--bare', seed, remote);
  config = { repositories: { backend: { remote, base: 'main', checks: [], quick_checks: [needsOk] } } };
  requests = [];
  replies = [];
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('a package whose quick check fails', () => {
  it('gives the same agent the failure and keeps what it fixed', async () => {
    replies = [writes({ 'src/New.java': 'x\n' }), writes({ 'src/ok.txt': 'ok\n' })];
    await run();
    expect(requests).toHaveLength(2);
    const prompt = requests[1]?.prompt ?? '';
    expect(prompt).toContain('src/ok.txt is missing');
    expect(prompt).toContain('<data name="check_failure">');
    expect(prompt).toContain('You cannot run anything');
    expect(filesOnBranch()).toEqual(expect.arrayContaining(['src/New.java', 'src/ok.txt']));
  });
  it('works in the checkout that already holds its first attempt', async () => {
    const seen: string[] = [];
    replies = [writes({ 'src/New.java': 'x\n' }), (dir) => {
      seen.push(readFileSync(join(dir, 'src/New.java'), 'utf8'));
      writes({ 'src/ok.txt': 'ok\n' })(dir);
    }];
    await run();
    expect(seen).toEqual(['x\n']);
    expect(requests[1]?.cwd).toBe(requests[0]?.cwd);
  });
  it('never commits what the check itself left behind', async () => {
    replies = [writes({ 'src/ok.txt': 'ok\n' })];
    await run();
    expect(filesOnBranch().filter((p) => p.startsWith('node_modules'))).toEqual([]);
  });
  it('gives up after the configured number of attempts and still commits, so verification reports it in full', async () => {
    config.repositories.backend = { ...config.repositories.backend!, repair_attempts: 1 };
    replies = [writes({ 'src/New.java': 'a\n' }), writes({ 'src/New.java': 'b\n' })];
    await run();
    expect(requests).toHaveLength(2);
    expect(git(clone(), 'show', `${BRANCH}:src/New.java`)).toBe('b');
  });
  it('allows no repair attempt when it is set to 0', async () => {
    config.repositories.backend = { ...config.repositories.backend!, repair_attempts: 0 };
    replies = [writes({ 'src/New.java': 'a\n' })];
    await run();
    expect(requests).toHaveLength(1);
  });
  it('still rejects a repair that writes outside the package paths', async () => {
    replies = [writes({ 'src/New.java': 'x\n' }), writes({ 'src/ok.txt': 'ok\n', 'pom.xml': '<project/>\n' })];
    await expect(run()).rejects.toThrow('pom.xml, which is outside its allowed paths');
    expect(git(clone(), 'rev-list', '--count', BRANCH)).toBe('1');
  });
});

describe('a package that needs no repair', () => {
  it('calls the agent once when the quick check passes', async () => {
    replies = [writes({ 'src/ok.txt': 'ok\n' })];
    await run();
    expect(requests).toHaveLength(1);
  });
  it('calls the agent once when no quick check is configured', async () => {
    config.repositories.backend = { remote: config.repositories.backend!.remote, base: 'main', checks: [] };
    replies = [writes({ 'src/New.java': 'x\n' })];
    await run();
    expect(requests).toHaveLength(1);
    expect(existsSync(join(tmp, 'data/work'))).toBe(true);
  });
});

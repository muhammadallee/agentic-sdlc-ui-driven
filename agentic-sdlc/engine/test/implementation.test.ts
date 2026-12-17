/** Implementation of work packages against real git repositories, with a scripted agent. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PhaseBlockedError, type PhaseContext } from '../src/engine/phase-runner.ts';
import type { IterationDoc } from '../src/engine/types.ts';
import { implementationRunner } from '../src/live/implementation.ts';
import type { WorkspaceLiveConfig } from '../src/live/repositories.ts';
import type { Agent, AgentRequest } from '../src/live/runner.ts';
import { renderPlanBlock, type PlannedPackage } from '../src/live/work-packages.ts';

const guidelinesDir = fileURLToPath(new URL('../../guidelines', import.meta.url));
const BRANCH = 'feature-agentic/i-0001';

let tmp: string;
let remote: string;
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
function wp(id: string, over: Partial<PlannedPackage> = {}): PlannedPackage {
  return { id, title: `Package ${id}`, repository: 'backend', depends_on: [], allowed_paths: ['src/**'], instructions: `Build ${id}.`, ...over };
}
function ctx(packages: PlannedPackage[], over: { pass?: number; findings?: string } = {}): PhaseContext {
  const doc = { id: 'I-0001', workspace_id: 'ws-1', title: 'Bookmarks', flow: 'feature', mode: 'live', passes: { used: over.pass ?? 1, max: 3, current_counted: true } } as IterationDoc;
  return { doc, phase: 'implementation', generation: over.pass ?? 1, inputs: { planning: `# Plan\n\n${renderPlanBlock(packages)}` }, findings: over.findings ?? null, signal: new AbortController().signal };
}
const run = (context: PhaseContext) => implementationRunner({ dataDir: join(tmp, 'data'), guidelinesDir, agent, configFor: () => config }).run(context);

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' }).trim();
}
const clone = () => join(tmp, 'data/repositories/ws-1/I-0001/backend.git');
const branchFile = (path: string) => git(clone(), 'show', `${BRANCH}:${path}`);
const branchHead = () => git(clone(), 'rev-parse', BRANCH);

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-impl-'));
  const seed = join(tmp, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  writes({ 'README.md': 'seed\n', 'src/App.java': 'class App {}\n' })(seed);
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'seed');
  remote = join(tmp, 'remote.git');
  git(tmp, 'clone', '-q', '--bare', seed, remote);
  config = { repositories: { backend: { remote, base: 'main', checks: [] } } };
  requests = [];
  replies = [];
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('what the agent gets', () => {
  it('the files of the repository and no .git', async () => {
    let seen: string[] = [];
    let app = '';
    replies = [(dir) => {
      seen = readdirSync(dir).sort();
      app = readFileSync(join(dir, 'src/App.java'), 'utf8');
      writes({ 'src/New.java': 'x\n' })(dir);
    }];
    await run(ctx([wp('WP-001')]));
    expect(seen).toEqual(['README.md', 'src']);
    expect(app).toBe('class App {}\n');
  });
  it('edit access, its instructions and the paths it may write', async () => {
    replies = [writes({ 'pom.xml': '<project/>\n' })];
    await run(ctx([wp('WP-001', { allowed_paths: ['src/main/**', 'pom.xml'] })]));
    expect(requests[0]?.access).toBe('edit');
    expect(requests[0]?.prompt).toContain('Build WP-001.');
    expect(requests[0]?.prompt).toContain('- src/main/**\n- pom.xml');
  });
  it('a directory that is gone afterwards', async () => {
    replies = [writes({ 'src/New.java': 'x\n' })];
    await run(ctx([wp('WP-001')]));
    expect(existsSync(requests[0]?.cwd ?? '')).toBe(false);
  });
});

describe('what is kept', () => {
  it('changes inside the allowed paths are committed on the iteration branch', async () => {
    replies = [writes({ 'src/Bookmark.java': 'class Bookmark {}\n' })];
    const output = await run(ctx([wp('WP-001')]));
    expect(branchFile('src/Bookmark.java')).toBe('class Bookmark {}');
    expect(output.content).toContain('src/Bookmark.java');
    expect(output.content).toContain(branchHead());
  });
  it('the remote is not touched by implementation', async () => {
    const before = git(remote, 'for-each-ref');
    replies = [writes({ 'src/Bookmark.java': 'x\n' })];
    await run(ctx([wp('WP-001')]));
    expect(git(remote, 'for-each-ref')).toBe(before);
  });
  it('a later package sees what an earlier one built', async () => {
    let seen = '';
    replies = [writes({ 'src/One.java': 'one\n' }), (dir) => {
      seen = readFileSync(join(dir, 'src/One.java'), 'utf8');
    }];
    await run(ctx([wp('WP-002', { depends_on: ['WP-001'] }), wp('WP-001')]));
    expect(seen).toBe('one\n');
    expect(requests.map((r) => /Build (WP-\d+)/.exec(r.prompt)?.[1])).toEqual(['WP-001', 'WP-002']);
  });
  it('a deletion inside the allowed paths is kept', async () => {
    replies = [(dir) => rmSync(join(dir, 'src/App.java'))];
    await run(ctx([wp('WP-001')]));
    expect(git(clone(), 'ls-tree', '-r', '--name-only', BRANCH)).toBe('README.md');
  });
});

describe('what is refused (AC-05, AC-18)', () => {
  async function refused(act: (dir: string) => void, message: RegExp) {
    replies = [act];
    await expect(run(ctx([wp('WP-001')]))).rejects.toThrow(message);
    expect(branchHead()).toBe(git(remote, 'rev-parse', 'main'));
  }
  it('a new file outside the allowed paths, along with the allowed work next to it', async () => {
    await refused(writes({ 'src/Ok.java': 'ok\n', 'deploy.sh': 'echo hi\n' }), /WP-001 changed deploy\.sh, which is outside its allowed paths/);
  });
  it('an edit outside the allowed paths', async () => {
    await refused(writes({ 'README.md': 'rewritten\n' }), /WP-001 changed README\.md/);
  });
  it('a deletion outside the allowed paths', async () => {
    await refused((dir) => rmSync(join(dir, 'README.md')), /WP-001 changed README\.md/);
  });
  it('a planted .git directory', async () => {
    await refused(writes({ '.git/config': '[core]\n\tfsmonitor = calc.exe\n' }), /WP-001 created \.git/);
  });
  it('a planted .git directory below an allowed path', async () => {
    await refused(writes({ 'src/.git/config': 'x\n' }), /WP-001 created src\/\.git/);
  });
  it('a new .gitignore that would hide other writes', async () => {
    await refused(writes({ 'src/.gitignore': '*\n', 'src/hidden.java': 'x\n' }), /WP-001 changed src\/\.gitignore/);
  });
});

describe('retries and passes', () => {
  it('a retry after a failure does not run the packages that already landed', async () => {
    const plan = [wp('WP-001'), wp('WP-002', { depends_on: ['WP-001'] })];
    replies = [writes({ 'src/One.java': 'one\n' }), () => {
      throw new Error('connection reset');
    }];
    await expect(run(ctx(plan))).rejects.toThrow('connection reset');
    requests = [];
    replies = [writes({ 'src/Two.java': 'two\n' })];
    await run(ctx(plan));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.prompt).toContain('Build WP-002.');
    expect(branchFile('src/One.java')).toBe('one');
    expect(branchFile('src/Two.java')).toBe('two');
  });
  it('a package that needed no changes is still recorded as done', async () => {
    const plan = [wp('WP-001'), wp('WP-002', { depends_on: ['WP-001'] })];
    replies = [writes({ 'src/One.java': 'one\n' }), () => undefined];
    await run(ctx(plan));
    requests = [];
    await run(ctx(plan));
    expect(requests).toEqual([]);
  });
  it('a first pass in which no package wrote anything stops and says so', async () => {
    const plan = [wp('WP-001'), wp('WP-002', { depends_on: ['WP-001'] })];
    replies = [() => undefined, () => undefined];
    const stopped = run(ctx(plan));
    await expect(stopped).rejects.toThrow(PhaseBlockedError);
    await expect(stopped).rejects.toThrow(/finished without changing any file/);
    expect(branchHead()).toBe(git(remote, 'rev-parse', 'main'));
  });
  it('after that, unblocking runs the packages again', async () => {
    replies = [() => undefined];
    await expect(run(ctx([wp('WP-001')]))).rejects.toThrow(/without changing any file/);
    requests = [];
    replies = [writes({ 'src/One.java': 'one\n' })];
    await run(ctx([wp('WP-001')]));
    expect(requests).toHaveLength(1);
    expect(branchFile('src/One.java')).toBe('one');
  });
  it('the next pass runs the packages again, on top of the first, and is told what failed', async () => {
    replies = [writes({ 'src/One.java': 'broken\n' })];
    await run(ctx([wp('WP-001')]));
    requests = [];
    replies = [writes({ 'src/One.java': 'fixed\n' })];
    await run(ctx([wp('WP-001')], { pass: 2, findings: 'OneTest fails: expected 2' }));
    expect(requests[0]?.prompt).toContain('OneTest fails: expected 2');
    expect(branchFile('src/One.java')).toBe('fixed');
  });
});

describe('configuration', () => {
  it('a package for a repository nobody has configured blocks and says what to do', async () => {
    const attempt = run(ctx([wp('WP-001', { repository: 'frontend' })]));
    await expect(attempt).rejects.toThrow(PhaseBlockedError);
    await expect(attempt).rejects.toThrow(/no frontend repository is configured/);
    expect(requests).toEqual([]);
  });
  it('a planning document without valid work packages blocks', async () => {
    const context = { ...ctx([]), inputs: { planning: '# Plan without packages\n' } };
    await expect(run(context)).rejects.toThrow(PhaseBlockedError);
  });
});

/** Work packages run side by side only when that is safe (plan section 4.3, AC-18). Real git, scripted agents. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PhaseContext } from '../src/engine/phase-runner.ts';
import type { IterationDoc } from '../src/engine/types.ts';
import { implementationRunner } from '../src/live/implementation.ts';
import { git, repositoryPath } from '../src/live/repositories.ts';
import type { Agent } from '../src/live/runner.ts';
import { renderPlanBlock, type PlannedPackage } from '../src/live/work-packages.ts';

const guidelinesDir = fileURLToPath(new URL('../../guidelines', import.meta.url));
let tmp: string;
let remote: string;
/** Package id -> lets that package's agent finish. Present once the agent has started. */
let started: Map<string, { finish: () => void; fail: (e: Error) => void; sees: string[] }>;

const pkg = (id: string, paths: string[], depends_on: string[] = []): PlannedPackage => ({ id, title: id, repository: 'frontend', depends_on, allowed_paths: paths, instructions: 'Build it.' });

const agent: Agent = (request) => new Promise((resolve, reject) => {
  const id = /Implement work package (WP-[\w-]+):/.exec(request.prompt)?.[1] ?? '';
  started.set(id, {
    sees: [],
    fail: reject,
    finish: () => {
      const file = join(request.cwd, 'src', id.toLowerCase(), 'index.ts');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `export const id = '${id}';\n`);
      resolve(undefined as never);
    },
  });
});

function run(packages: PlannedPackage[], limits: { maxWorkers?: number } = {}) {
  const runner = implementationRunner({
    dataDir: join(tmp, 'data'), guidelinesDir, agent, ...limits,
    configFor: () => ({ repositories: { frontend: { remote, base: 'main', checks: [] } } }),
  });
  const doc = { id: 'I-0001', workspace_id: 'ws-1', title: 't', flow: 'feature', mode: 'live', requirements: 'r', passes: { used: 1, max: 3, current_counted: true } } as unknown as IterationDoc;
  const ctx: PhaseContext = { doc, phase: 'implementation', generation: 1, inputs: { planning: renderPlanBlock(packages) }, findings: null, signal: new AbortController().signal };
  return runner.run(ctx);
}
const until = async (condition: () => boolean) => {
  for (let i = 0; i < 400 && !condition(); i++) await new Promise((r) => setTimeout(r, 15));
  expect(condition()).toBe(true);
};
const settleBriefly = () => new Promise((r) => setTimeout(r, 400));
const running = () => [...started.keys()].sort();
const files = async () => (await git(['ls-tree', '-r', '--name-only', 'refs/heads/feature-agentic/i-0001'], { gitDir: repositoryPath(join(tmp, 'data'), 'ws-1', 'I-0001', 'frontend') })).trim().split('\n').sort();
const finish = (id: string) => started.get(id)?.finish();

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-parallel-'));
  started = new Map();
  const source = join(tmp, 'source');
  mkdirSync(source);
  writeFileSync(join(source, 'README.md'), 'app\n');
  await git(['init', '--quiet', '-b', 'main', source]);
  const at = { gitDir: join(source, '.git'), workTree: source };
  await git(['add', '.'], at);
  await git(['commit', '--quiet', '-m', 'start'], at);
  remote = source;
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

describe('work packages', () => {
  it('two that touch different paths run at the same time, and both end up on the branch', async () => {
    const done = run([pkg('WP-001', ['src/wp-001/**']), pkg('WP-002', ['src/wp-002/**'])]);
    await until(() => started.size === 2);
    finish('WP-002');
    finish('WP-001');
    await done;
    expect(await files()).toEqual(['README.md', 'src/wp-001/index.ts', 'src/wp-002/index.ts']);
  });
  it('a dependent one starts only after what it depends on is committed', async () => {
    const done = run([pkg('WP-001', ['src/wp-001/**']), pkg('WP-002', ['src/wp-002/**'], ['WP-001'])]);
    await until(() => started.size === 1);
    await settleBriefly();
    expect(running()).toEqual(['WP-001']);
    finish('WP-001');
    await until(() => started.size === 2);
    expect(await files()).toContain('src/wp-001/index.ts');
    finish('WP-002');
    await done;
  });
  it.each([
    ['the same directory', ['src/**'], ['src/**']],
    ['a directory inside the other', ['src/**'], ['src/wp-002/**']],
    ['the same file', ['src/wp-001/**', 'package.json'], ['src/wp-002/**', 'package.json']],
  ])('two that may write %s take turns', async (_, first, second) => {
    const done = run([pkg('WP-001', first), pkg('WP-002', second)]);
    await until(() => started.size === 1);
    await settleBriefly();
    expect(running()).toEqual(['WP-001']);
    finish('WP-001');
    await until(() => started.size === 2);
    finish('WP-002');
    await done;
  });
  it('no more than the worker limit run at once', async () => {
    const all = ['WP-001', 'WP-002', 'WP-003'].map((id) => pkg(id, [`src/${id.toLowerCase()}/**`]));
    const done = run(all, { maxWorkers: 2 });
    await until(() => started.size === 2);
    await settleBriefly();
    expect(running()).toEqual(['WP-001', 'WP-002']);
    finish('WP-001');
    await until(() => started.size === 3);
    finish('WP-002');
    finish('WP-003');
    await done;
  });
  it('when one fails, the one already running keeps its work and nothing new is started', async () => {
    const done = run([pkg('WP-001', ['src/wp-001/**']), pkg('WP-002', ['src/wp-002/**']), pkg('WP-003', ['src/wp-003/**'])], { maxWorkers: 2 });
    const outcome = done.then(() => null, (e: Error) => e.message);
    await until(() => started.size === 2);
    started.get('WP-001')?.fail(new Error('the model was unreachable'));
    await settleBriefly();
    finish('WP-002');
    expect(await outcome).toContain('the model was unreachable');
    expect(running()).toEqual(['WP-001', 'WP-002']);
    expect(await files()).toEqual(['README.md', 'src/wp-002/index.ts']);
  });
  it('a retry runs only the packages that did not finish', async () => {
    const plan = [pkg('WP-001', ['src/wp-001/**']), pkg('WP-002', ['src/wp-002/**'])];
    const first = run(plan).then(() => null, (e: Error) => e.message);
    await until(() => started.size === 2);
    finish('WP-002');
    started.get('WP-001')?.fail(new Error('interrupted'));
    await first;
    started = new Map();
    const second = run(plan);
    await until(() => started.size === 1);
    await settleBriefly();
    expect(running()).toEqual(['WP-001']);
    finish('WP-001');
    await second;
  });
});

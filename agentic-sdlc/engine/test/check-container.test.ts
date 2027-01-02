/**
 * Check commands execute the repository's own code. A repository can be configured to run them in a container.
 *
 * The first group uses a stand-in for the container runtime and runs everywhere. The second runs real containers
 * and is enabled with AGENTIC_TEST_CONTAINER_RUNTIME=podman (or docker).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCoordinator } from '../src/artifacts/coordinator.ts';
import { PhaseBlockedError, type PhaseContext } from '../src/engine/phase-runner.ts';
import type { IterationDoc } from '../src/engine/types.ts';
import { CheckContainer, type WorkspaceLiveConfig } from '../src/live/repositories.ts';
import type { Agent, AgentRequest } from '../src/live/runner.ts';
import { renderPlanBlock } from '../src/live/work-packages.ts';
import { verificationRunner } from '../src/live/verification.ts';

const guidelinesDir = fileURLToPath(new URL('../../guidelines', import.meta.url));
let tmp: string;
let dataDir: string;
let config: WorkspaceLiveConfig;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' }).trim();
}

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-container-'));
  dataDir = join(tmp, 'data');
  const root = join(dataDir, 'projects/ws-1');
  mkdirSync(root, { recursive: true });
  const coordinator = openCoordinator(root);
  for (const name of ['spec', 'plan', 'tasks']) {
    await coordinator.register({ artifact_id: `${name.toUpperCase()}-I-0001`, kind: name, canonical_path: `artifacts/iterations/I-0001/${name}.md`, owner: 'spec-kit', scope: { type: 'iteration', iteration_id: 'I-0001' }, base_commit: '0'.repeat(40) }, `# ${name}\n`);
  }
  const work = join(tmp, 'seed');
  mkdirSync(join(work, 'src'), { recursive: true });
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(join(work, 'README.md'), 'seed\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'seed');
  git(work, 'checkout', '-q', '-b', 'feature-agentic/i-0001');
  writeFileSync(join(work, 'src/app.js'), 'module.exports = 7\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'work');
  const target = join(dataDir, 'repositories/ws-1/I-0001/frontend.git');
  mkdirSync(dirname(target), { recursive: true });
  git(tmp, 'clone', '-q', '--bare', work, target);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const agent: Agent = <T>(request: AgentRequest<T>): Promise<T> => Promise.resolve((request.schema ? request.schema.parse({ remaining: [] }) : undefined) as T);
const ctx = (): PhaseContext => ({
  doc: { id: 'I-0001', workspace_id: 'ws-1', title: 'x', flow: 'feature', mode: 'live', passes: { used: 1, max: 3, current_counted: true } } as IterationDoc,
  phase: 'verification', generation: 1, inputs: { planning: renderPlanBlock([{ id: 'WP-001', title: 'a', repository: 'frontend', depends_on: [], allowed_paths: ['src/**'], instructions: 'Build.' }]) }, findings: null, signal: new AbortController().signal,
});
const run = (options: { containerProgram?: (runtime: string) => string[]; checkTimeoutMs?: number } = {}) => verificationRunner({
  dataDir, guidelinesDir, agent, ...options,
  configFor: () => config,
  oracleFor: () => ({ ready: true, reason: '' }),
  specKitInit: (dir) => {
    mkdirSync(join(dir, '.specify'), { recursive: true });
    return Promise.resolve();
  },
}).run(ctx());
function configure(checks: string[][], container: unknown) {
  config = { repositories: { frontend: { remote: 'unused', base: 'main', checks, container: CheckContainer.parse(container) } } };
}

describe('the container setting', () => {
  it('has no network unless a person turns it on', () => {
    expect(CheckContainer.parse({ image: 'node:22' })).toEqual({ runtime: 'docker', image: 'node:22', network: 'none', prepare: [] });
  });
  it.each(['--privileged', '-v', 'node:22 --privileged', ''])('does not accept %j as an image', (image) => {
    expect(CheckContainer.safeParse({ image }).success).toBe(false);
  });
  it.each([{ image: 'n', network: 'host' }, { image: 'n', runtime: 'bash' }, { image: 'n', privileged: true }])('does not accept %j', (value) => {
    expect(CheckContainer.safeParse(value).success).toBe(false);
  });
});

describe('with a stand-in runtime', () => {
  let calls: string;
  /** Records how it was called, then exits with `code`. */
  const standIn = (code: number, output = '') => () => [process.execPath, '-e',
    `require('fs').appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(1)) + '\\n'); console.error(${JSON.stringify(output)}); process.exit(${code})`, '--'];
  const invoked = () => readFileSync(calls, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as string[]);
  beforeEach(() => {
    calls = join(tmp, 'calls.jsonl');
  });

  it('the command is handed to the runtime, locked down, with only the checkout mounted', async () => {
    configure([['npm', 'test', '--', '--run']], { image: 'node:22' });
    await run({ containerProgram: standIn(0) });
    const [args = []] = invoked();
    const pair = (flag: string) => args[args.indexOf(flag) + 1];
    expect(args[0]).toBe('run');
    expect(args).toContain('--rm');
    expect(pair('--network')).toBe('none');
    expect(pair('--cap-drop')).toBe('ALL');
    expect(pair('--security-opt')).toBe('no-new-privileges');
    expect(pair('--workdir')).toBe('/work');
    expect(pair('--entrypoint')).toBe('npm');
    expect(args.filter((a) => a === '--mount' || a === '--volume' || a === '-v')).toEqual(['--mount']);
    expect(pair('--mount')).toMatch(/^type=bind,source=.*I-0001-verify-.*frontend,target=\/work$/);
    expect(args.slice(args.indexOf('node:22'))).toEqual(['node:22', 'test', '--', '--run']);
  });
  it.each([
    ['mcr.microsoft.com/playwright:v1.66.1-noble', true],
    ['mcr.microsoft.com/playwright:v1.40.0-jammy', false],
    ['node:22', false],
  ])('in %s, the browser storage of Node itself is switched off: %s', async (image, off) => {
    configure([['npm', 'test']], { image });
    await run({ containerProgram: standIn(0) });
    expect((invoked()[0] ?? []).includes('NODE_OPTIONS=--no-experimental-webstorage')).toBe(off);
  });
  it('the command itself never runs on this computer', async () => {
    const marker = join(tmp, 'ran-on-the-host');
    configure([[process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`]], { image: 'node:22' });
    await run({ containerProgram: standIn(0) });
    expect(existsSync(marker)).toBe(false);
  });
  it('installs first, and only the installation may use the network', async () => {
    configure([['npm', 'test']], { image: 'node:22', prepare: [['npm', 'ci', '--ignore-scripts']] });
    await run({ containerProgram: standIn(0) });
    const starts = invoked().filter((args) => args.includes('run'));
    expect(starts.map((args) => [args.slice(args.indexOf('node:22') + 1).join(' '), args[args.indexOf('--network') + 1]])).toEqual([['ci --ignore-scripts', 'bridge'], ['test', 'none']]);
  });
  it('runs no check when the installation fails, and reports what it said', async () => {
    configure([['npm', 'test']], { image: 'node:22', prepare: [['npm', 'ci']] });
    const output = await run({ containerProgram: standIn(1, 'lockfile is out of date') });
    expect(output.verification?.passed).toBe(false);
    expect(output.verification?.findings).toContain('lockfile is out of date');
    expect(output.content).toContain('No check of it was run');
    expect(invoked().filter((args) => args.includes('run'))).toHaveLength(1);
  });
  it('the report says the check ran in a container', async () => {
    configure([['npm', 'test']], { image: 'node:22' });
    const output = await run({ containerProgram: standIn(0) });
    expect(output.content).toContain('passed: frontend `check 1` (in node:22, no network)');
    expect(output.content).not.toContain('npm test');
  });
  it('a failing command is an ordinary failed check', async () => {
    configure([['npm', 'test']], { image: 'node:22' });
    const output = await run({ containerProgram: standIn(1, 'expected 3 bookmarks') });
    expect(output.verification?.passed).toBe(false);
    expect(output.verification?.findings).toContain('expected 3 bookmarks');
  });
  it('a runtime that cannot start the container blocks, so no implementation pass is spent on it', async () => {
    configure([['npm', 'test']], { image: 'node:22' });
    const result = run({ containerProgram: standIn(125, 'Cannot connect to the Docker daemon') });
    await expect(result).rejects.toThrow(PhaseBlockedError);
    await expect(result).rejects.toThrow(/Cannot connect to the Docker daemon/);
  });
  it('a runtime that is not installed blocks, and there is no falling back to this computer', async () => {
    const marker = join(tmp, 'ran-on-the-host');
    configure([[process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`]], { image: 'node:22' });
    await expect(run({ containerProgram: () => ['no-such-runtime-7731'] })).rejects.toThrow(/set to run in a container, but docker could not be started/);
    expect(existsSync(marker)).toBe(false);
  });
});

const runtime = process.env.AGENTIC_TEST_CONTAINER_RUNTIME;
describe.runIf(runtime)('with real containers', () => {
  const image = 'docker.io/library/node:22-bookworm-slim';
  const inside = async (script: string, options: { checkTimeoutMs?: number } = {}) => {
    configure([['node', '-e', script]], { runtime, image });
    return (await run(options)).verification;
  };

  it('the check sees the iteration branch', async () => {
    expect(await inside("process.exit(require('/work/src/app.js') === 7 ? 0 : 1)")).toEqual({ passed: true, findings: '' });
  }, 120_000);
  it('the check cannot read a file elsewhere on this computer', async () => {
    const secret = join(tmp, 'owner-secret.txt');
    writeFileSync(secret, 'hunter2');
    expect(readFileSync(secret, 'utf8')).toBe('hunter2');
    expect(await inside(`process.exit(require('fs').existsSync(${JSON.stringify(secret)}) ? 1 : 0)`)).toEqual({ passed: true, findings: '' });
  }, 120_000);
  it('the check does not see the service environment', async () => {
    process.env.AGENTIC_CONTAINER_CANARY = 'do-not-leak';
    try {
      expect(await inside("process.exit(Object.values(process.env).includes('do-not-leak') ? 1 : 0)")).toEqual({ passed: true, findings: '' });
    } finally {
      delete process.env.AGENTIC_CONTAINER_CANARY;
    }
  }, 120_000);
  it('the check cannot reach a server on this computer', async () => {
    const address = Object.values(networkInterfaces()).flat().find((i) => i?.family === 'IPv4' && !i.internal)?.address;
    expect(address).toBeTruthy();
    let reached = false;
    const server = createServer((_req, res) => {
      reached = true;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
    try {
      const at = server.address();
      const port = typeof at === 'object' && at ? at.port : 0;
      expect((await fetch(`http://${address}:${port}/`)).ok).toBe(true);
      reached = false;
      expect(await inside(`fetch('http://${address}:${port}/', { signal: AbortSignal.timeout(3000) }).then(() => process.exit(1), () => process.exit(0))`)).toEqual({ passed: true, findings: '' });
      expect(reached).toBe(false);
    } finally {
      server.close();
    }
  }, 120_000);
  it('a check that hangs is stopped and leaves no container behind', async () => {
    const verdict = await inside('setInterval(() => {}, 1000)', { checkTimeoutMs: 8000 });
    expect(verdict?.passed).toBe(false);
    expect(verdict?.findings).toContain('did not finish within 8s');
    expect(execFileSync(runtime ?? '', ['ps', '--all', '--filter', 'name=agentic-check-', '--format', '{{.Names}}'], { encoding: 'utf8' }).trim()).toBe('');
  }, 120_000);
});

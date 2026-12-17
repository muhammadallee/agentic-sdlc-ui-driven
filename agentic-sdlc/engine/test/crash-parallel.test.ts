/** A real kill in the middle of parallel work packages (plan M5 exit). */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { git, repositoryPath } from '../src/live/repositories.ts';
import { plan, runImplementation } from './fixtures/two-packages.ts';

it('keeps the package that was committed, discards the half-written one and runs only that one again', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agentic-crash-parallel-'));
  const remote = join(tmp, 'source');
  mkdirSync(remote);
  writeFileSync(join(remote, 'README.md'), 'app\n');
  await git(['init', '--quiet', '-b', 'main', remote]);
  const at = { gitDir: join(remote, '.git'), workTree: remote };
  await git(['add', '.'], at);
  await git(['commit', '--quiet', '-m', 'start'], at);
  const gitDir = repositoryPath(join(tmp, 'data'), 'ws-1', 'I-0001', 'frontend');
  const branch = 'refs/heads/feature-agentic/i-0001';

  const child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/hang-in-second-package.ts', import.meta.url)), tmp, remote], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  try {
    let working = false;
    child.stdout.on('data', (chunk: Buffer) => { if (chunk.toString().includes('SECOND_IS_WORKING')) working = true; });
    let committed = false;
    for (let i = 0; i < 200 && !(working && committed); i++) {
      if (child.exitCode !== null) throw new Error(`child exited early: ${child.exitCode}`);
      await new Promise((r) => setTimeout(r, 100));
      committed ||= working && (await git(['ls-tree', '-r', '--name-only', branch], { gitDir }).catch(() => '')).includes('src/wp-001/index.ts');
    }
    expect({ working, committed }).toEqual({ working: true, committed: true });
    child.kill('SIGKILL');
    await exited;

    const ran: string[] = [];
    await runImplementation(tmp, remote, plan, (request) => {
      const id = /Implement work package (WP-\d+):/.exec(request.prompt)?.[1] ?? '';
      ran.push(id);
      const file = join(request.cwd, 'src', id.toLowerCase(), 'index.ts');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, 'export const whole = 2;\n');
      return Promise.resolve(undefined as never);
    });

    expect(ran).toEqual(['WP-002']);
    expect(await git(['show', `${branch}:src/wp-001/index.ts`], { gitDir })).toBe('export const whole = 1;\n');
    expect(await git(['show', `${branch}:src/wp-002/index.ts`], { gitDir })).toBe('export const whole = 2;\n');
    const subjects = (await git(['log', '--format=%s', `refs/heads/main..${branch}`], { gitDir })).trim().split('\n');
    expect(subjects).toEqual(['WP-002: WP-002', 'WP-001: WP-001']);
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    await exited;
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}, 120_000);

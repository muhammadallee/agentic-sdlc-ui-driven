/** What the specification and planning agents are shown of the code that already exists. Real git throughout. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readCodeContext, type CodeContextLimits } from '../src/live/code-context.ts';
import type { WorkspaceLiveConfig } from '../src/live/repositories.ts';

let tmp: string;
let remote: string;
let config: WorkspaceLiveConfig;
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Pat', '-c', 'user.email=pat@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
const put = (root: string, file: string, content: string | Buffer) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), content);
};
const read = (limits?: Partial<CodeContextLimits>, workspace = 'ws-1') => readCodeContext({
  dataDir: join(tmp, 'data'), workspaceId: workspace, iterationId: 'I-0001', configFor: () => config, envFor: () => Promise.resolve({}), ...(limits ? { limits } : {}),
});

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-code-context-'));
  remote = join(tmp, 'remote.git');
  const seed = join(tmp, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  put(seed, 'src/format-link.ts', 'export function formatLink(title: string, url: string): string {\n  return `${title} <${url}>`;\n}\n');
  put(seed, 'README.md', '# Links\n');
  put(seed, 'logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]));
  put(seed, '.env', 'API_KEY=hunter2\n');
  put(seed, 'certs/server.pem', '-----BEGIN PRIVATE KEY-----\nabc\n');
  put(seed, 'big.txt', 'x'.repeat(50_000));
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'base');
  git(tmp, 'clone', '-q', '--bare', seed, remote);
  config = { repositories: { frontend: { remote, base: 'main', checks: [] } } };
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('reading the existing code', () => {
  it('lists every file and shows the contents of small text files, so an agent can see that a file exists', async () => {
    const text = await read();
    expect(text).toContain('frontend');
    expect(text).toContain('src/format-link.ts');
    expect(text).toContain('export function formatLink(title: string, url: string): string {');
    expect(text).toContain('README.md');
  });

  it('lists but does not show binary files, large files, keys or environment files', async () => {
    const text = await read();
    for (const name of ['logo.png', 'big.txt', '.env', 'certs/server.pem']) expect(text).toContain(name);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('PRIVATE KEY');
    expect(text).not.toContain('xxxxxxxxxx');
    expect(text).toMatch(/not shown/i);
  });

  it('stops showing contents at the total limit and says so, while still listing every file', async () => {
    const text = await read({ totalChars: 60 });
    expect(text).toContain('src/format-link.ts');
    expect(text).toContain('README.md');
    expect(text).not.toContain('export function formatLink(title: string, url: string): string {');
    expect(text).toMatch(/not shown/i);
  });

  it('caps the file list and says how many were left out', async () => {
    const text = await read({ files: 2 });
    expect(text).toMatch(/\d+ more files/);
  });

  it('gives nothing when the workspace has no code repositories configured', async () => {
    config = { repositories: {} };
    expect(await read()).toBe('');
  });

  it('reports a repository it cannot read instead of failing the stage', async () => {
    config = { repositories: { frontend: { remote: join(tmp, 'does-not-exist.git'), base: 'main', checks: [] } } };
    const text = await read();
    expect(text).toContain('frontend');
    expect(text).toMatch(/could not be read/i);
  });

  it('shows the base branch as it was when the iteration started', async () => {
    await read();
    const person = join(tmp, 'person');
    git(tmp, 'clone', '-q', remote, person);
    put(person, 'later.ts', 'export const later = 1;\n');
    git(person, 'add', '-A');
    git(person, 'commit', '-q', '-m', 'later');
    git(person, 'push', '-q', 'origin', 'main');
    expect(await read()).not.toContain('later.ts');
  });
});

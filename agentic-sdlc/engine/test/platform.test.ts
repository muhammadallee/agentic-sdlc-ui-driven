import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeFileAtomic } from '../src/platform/atomic-write.ts';
import { resolveInside, toPortable } from '../src/platform/paths.ts';

let tmp: string;
let root: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-paths-'));
  root = join(tmp, 'repo');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(tmp, 'outside'));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe('resolveInside', () => {
  it('resolves a portable path under the root', () => {
    writeFileSync(join(root, 'src', 'a.ts'), '');
    expect(resolveInside(root, 'src/a.ts').toLowerCase()).toContain(join('repo', 'src', 'a.ts').toLowerCase());
  });
  it('resolves a file that does not exist yet', () => {
    expect(resolveInside(root, 'src/new/deep/file.ts').endsWith(join('src', 'new', 'deep', 'file.ts'))).toBe(true);
  });
  it.each(['../outside/x', 'src/../../outside/x', '..', '/etc/passwd', 'C:/Windows/win.ini', 'C:win.ini', '\\\\server\\share\\x', 'src\\..\\..\\x', 'src/a\0b', '', 'src/a.txt:hidden', 'src/a.txt::$DATA'])(
    'rejects %j', (p) => {
      expect(() => resolveInside(root, p)).toThrow(/outside|portable/);
    },
  );
  it('rejects a path that escapes through a link to a directory outside the root', () => {
    symlinkSync(join(tmp, 'outside'), join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => resolveInside(root, 'escape/secret.txt')).toThrow(/outside/);
  });
  it('rejects a dangling link, which would otherwise look like a file that does not exist yet', () => {
    mkdirSync(join(tmp, 'gone'));
    symlinkSync(join(tmp, 'gone'), join(root, 'dangling'), process.platform === 'win32' ? 'junction' : 'dir');
    rmSync(join(tmp, 'gone'), { recursive: true });
    expect(() => resolveInside(root, 'dangling/x')).toThrow(/outside|link/);
    expect(() => resolveInside(root, 'dangling')).toThrow(/outside|link/);
  });
  it('allows a link that stays inside the root', () => {
    symlinkSync(join(root, 'src'), join(root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => resolveInside(root, 'alias/a.ts')).not.toThrow();
  });
  it('is not fooled by a sibling that shares the root as a name prefix', () => {
    mkdirSync(join(tmp, 'repo-evil'));
    symlinkSync(join(tmp, 'repo-evil'), join(root, 'sib'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => resolveInside(root, 'sib/x')).toThrow(/outside/);
  });
});

describe('toPortable', () => {
  it('returns a forward-slash path relative to the root', () => {
    expect(toPortable(root, join(root, 'src', 'main', 'A.java'))).toBe('src/main/A.java');
  });
  it('refuses a path outside the root', () => {
    expect(() => toPortable(root, join(tmp, 'outside', 'x'))).toThrow(/outside/);
  });
  it.runIf(process.platform === 'win32')('treats drive-letter case as the same location', () => {
    const drive = root.charAt(0);
    const flipped = (drive === drive.toLowerCase() ? drive.toUpperCase() : drive.toLowerCase()) + root.slice(1);
    expect(toPortable(root, join(flipped, 'src', 'a.ts'))).toBe('src/a.ts');
  });
});

describe('writeFileAtomic', () => {
  const err = (code: string) => Object.assign(new Error(code), { code });
  const temps = () => readdirSync(root).filter((f) => f.includes('.tmp-'));

  it('creates the file with the given content and leaves no temp file', async () => {
    await writeFileAtomic(join(root, 'state.json'), '{"a":1}');
    expect(readFileSync(join(root, 'state.json'), 'utf8')).toBe('{"a":1}');
    expect(temps()).toEqual([]);
  });
  it('replaces an existing file', async () => {
    writeFileSync(join(root, 'state.json'), 'old');
    await writeFileAtomic(join(root, 'state.json'), 'new');
    expect(readFileSync(join(root, 'state.json'), 'utf8')).toBe('new');
  });
  it.each(['EPERM', 'EBUSY', 'EACCES'])('retries a rename that fails transiently with %s', async (code) => {
    const { renameSync } = await import('node:fs');
    let calls = 0;
    await writeFileAtomic(join(root, 'state.json'), 'new', {
      rename: (from, to) => { if (++calls < 3) throw err(code); renameSync(from, to); },
      delayMs: 1,
    });
    expect(calls).toBe(3);
    expect(readFileSync(join(root, 'state.json'), 'utf8')).toBe('new');
  });
  it('gives up after the attempt limit, keeps the old content and removes the temp file', async () => {
    writeFileSync(join(root, 'state.json'), 'old');
    let calls = 0;
    await expect(writeFileAtomic(join(root, 'state.json'), 'new', {
      rename: () => { calls++; throw err('EBUSY'); }, attempts: 4, delayMs: 1,
    })).rejects.toThrow('EBUSY');
    expect(calls).toBe(4);
    expect(readFileSync(join(root, 'state.json'), 'utf8')).toBe('old');
    expect(temps()).toEqual([]);
  });
  it('does not retry an error that is not transient', async () => {
    let calls = 0;
    await expect(writeFileAtomic(join(root, 'state.json'), 'new', {
      rename: () => { calls++; throw err('ENOSPC'); }, delayMs: 1,
    })).rejects.toThrow('ENOSPC');
    expect(calls).toBe(1);
    expect(existsSync(join(root, 'state.json'))).toBe(false);
  });
});

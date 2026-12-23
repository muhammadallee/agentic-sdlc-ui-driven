/**
 * Moving an iteration from one machine to another (plan section 8, AC-24, AC-47).
 * Two data directories stand in for two machines; they share nothing but a real git remote.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEngine, type Engine } from '../src/engine/engine.ts';
import type { PhaseContext, PhaseRunner } from '../src/engine/phase-runner.ts';
import type { Actor, Command, IterationDoc } from '../src/engine/types.ts';
import { openJournal } from '../src/journal/db.ts';
import { openCoordinator } from '../src/artifacts/coordinator.ts';
import { withWriterLease, writerLease } from '../src/portable/lease.ts';
import { portability, type HandoffBundle } from '../src/portable/handoff.ts';
import { ensureRepository, git, repositoryPath, type WorkspaceLiveConfig } from '../src/live/repositories.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const key = () => ({ idempotency_key: randomUUID() });
const branch = 'refs/heads/feature-agentic/i-0001';
let tmp: string;
let remote: string;
let engines: Engine[];
/** Set by a test that needs a phase to still be going. */
let hold: Promise<void> | null = null;
const runner: PhaseRunner = {
  async run(ctx) {
    await hold;
    return { content: `# ${ctx.phase}\n` };
  },
};
const config = (): WorkspaceLiveConfig => ({ repositories: { frontend: { remote, base: 'main', checks: [] } } });

/** Set by a test that needs an export or import to still be going. */
let slow: Promise<void> | null = null;
/** Called once an export or import has done its work and is about to wait for `slow`. */
let reached = () => {};
let unpacked = 0;
function machine(name: string) {
  const dataDir = join(tmp, name);
  const real = portability({ dataDir, configFor: config, envFor: () => Promise.resolve({}) });
  const portable: typeof real = {
    ...real,
    pack: async (...args) => { const bundle = await real.pack(...args); reached(); await slow; return bundle; },
    unpack: async (bundle, code) => { unpacked += 1; await real.unpack(bundle, code); reached(); await slow; },
  };
  const engine = openEngine({ dataDir, liveRunner: runner, portable });
  engines.push(engine);
  return { dataDir, engine };
}
type Machine = ReturnType<typeof machine>;
const command = (m: Machine, c: Command) => m.engine.execute(owner, 'I-0001', c, { ...key(), expected_revision: m.engine.getIteration('I-0001').revision });

let ws: string;
/** Machine A with a paused live iteration that has one document and one commit of code. */
async function workOnA(): Promise<{ a: Machine; commit: string }> {
  const a = machine('a');
  ws = a.engine.createWorkspace(owner, { name: 'Links' }, key()).id;
  a.engine.createIteration(owner, { workspace_id: ws, title: 'Saved links', flow: 'feature', requirements: 'Save links.', mode: 'live' }, key());
  command(a, { type: 'start' });
  await a.engine.step();
  command(a, { type: 'pause' });
  const gitDir = await ensureRepository(a.dataDir, ws, 'I-0001', 'frontend', { remote, base: 'main', checks: [] });
  const head = (await git(['rev-parse', branch], { gitDir })).trim();
  const tree = (await git(['rev-parse', `${head}^{tree}`], { gitDir })).trim();
  const commit = (await git(['commit-tree', tree, '-p', head, '-m', 'work in progress'], { gitDir })).trim();
  await git(['update-ref', branch, commit], { gitDir });
  return { a, commit };
}

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-handoff-'));
  engines = [];
  const source = join(tmp, 'source');
  mkdirSync(source);
  writeFileSync(join(source, 'README.md'), 'app\n');
  await git(['init', '--quiet', '-b', 'main', source]);
  const at = { gitDir: join(source, '.git'), workTree: source };
  await git(['add', '.'], at);
  await git(['commit', '--quiet', '-m', 'start'], at);
  remote = join(tmp, 'remote.git');
  await git(['clone', '--quiet', '--bare', source, remote]);
});
afterEach(() => {
  for (const engine of engines) engine.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe('the writer lease', () => {
  const lease = (host: string) => writerLease({ dataDir: join(tmp, host), workspaceId: 'ws-1', remote, host });
  it('the first machine to ask gets it, and can ask again', async () => {
    await lease('laptop').acquire();
    await lease('laptop').acquire();
    expect(await lease('desktop').holder()).toBe('laptop');
  });
  it('a second machine is refused and told who has it', async () => {
    await lease('laptop').acquire();
    await expect(lease('desktop').acquire()).rejects.toThrow(/being worked on from laptop/);
  });
  it('after it is released, the other machine can take it', async () => {
    await lease('laptop').acquire();
    await lease('laptop').release();
    await lease('desktop').acquire();
    expect(await lease('laptop').holder()).toBe('desktop');
  });
  it('a machine cannot release a lease that is not its own', async () => {
    await lease('laptop').acquire();
    await expect(lease('desktop').release()).rejects.toThrow(/laptop/);
  });
  it('of two machines asking at the same moment, exactly one wins', async () => {
    const results = await Promise.allSettled([lease('laptop').acquire(), lease('desktop').acquire()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('a remote that cannot be read means no lease, not a free one', async () => {
    remote = join(tmp, 'does-not-exist.git');
    await expect(lease('laptop').acquire()).rejects.toThrow(/could not verify/);
  });
});

describe('a live phase that writes code (AC-47)', () => {
  const ran: string[] = [];
  const phase = (name: string) => {
    const portable = portability({ dataDir: join(tmp, name), configFor: config, envFor: () => Promise.resolve({}) });
    mkdirSync(join(tmp, name), { recursive: true });
    const guarded = withWriterLease({ run: () => { ran.push(name); return Promise.resolve({ content: 'done' }); } }, (id) => portable.claim(id));
    return guarded.run({ doc: { workspace_id: 'ws-1' } as IterationDoc } as PhaseContext);
  };
  beforeEach(() => void ran.splice(0));
  it('runs on the first computer', async () => {
    await phase('a');
    expect(ran).toEqual(['a']);
  });
  it('does not start on a second computer while the first holds the workspace', async () => {
    await phase('a');
    await expect(phase('b')).rejects.toThrow(/being worked on from/);
    expect(ran).toEqual(['a']);
  });
  it('does not start when the repository cannot be asked', async () => {
    remote = join(tmp, 'gone.git');
    await expect(phase('a')).rejects.toThrow(/could not verify/);
    expect(ran).toEqual([]);
  });
});

describe('handing an iteration over', () => {
  it('machine B continues with the same state, documents and code (AC-24)', async () => {
    const { a, commit } = await workOnA();
    const bundle = await a.engine.exportHandoff(owner, 'I-0001');
    const b = machine('b');
    await b.engine.importHandoff(owner, JSON.parse(JSON.stringify(bundle)));
    expect(b.engine.getIteration('I-0001')).toMatchObject({ state: 'PAUSED', title: 'Saved links', workspace_id: ws });
    expect(b.engine.readArtifact('I-0001', 'requirements', 1)).toBe('# requirements\n');
    expect((await git(['rev-parse', branch], { gitDir: repositoryPath(b.dataDir, ws, 'I-0001', 'frontend') })).trim()).toBe(commit);
    command(b, { type: 'resume' });
    await b.engine.runUntilIdle();
    expect(b.engine.getIteration('I-0001').phases.requirements.status).toBe('SUCCEEDED');
  });
  it('machine A no longer works on it or accepts commands for it', async () => {
    const { a } = await workOnA();
    await a.engine.exportHandoff(owner, 'I-0001');
    expect(await a.engine.step()).toBe(false);
    expect(() => command(a, { type: 'resume' })).toThrow(/handed off/);
  });
  it('asking again returns the same file, so a lost download is not a lost iteration', async () => {
    const { a } = await workOnA();
    const first = await a.engine.exportHandoff(owner, 'I-0001');
    expect(await a.engine.exportHandoff(owner, 'I-0001')).toEqual(first);
  });
  it('machine A can take it back once B hands it over again', async () => {
    const { a } = await workOnA();
    const b = machine('b');
    await b.engine.importHandoff(owner, await a.engine.exportHandoff(owner, 'I-0001'));
    await a.engine.importHandoff(owner, await b.engine.exportHandoff(owner, 'I-0001'));
    command(a, { type: 'resume' });
    expect(a.engine.getIteration('I-0001').state).not.toBe('PAUSED');
  });
  it('an iteration that is not paused or blocked is not at a safe point', async () => {
    const { a } = await workOnA();
    command(a, { type: 'resume' });
    await expect(a.engine.exportHandoff(owner, 'I-0001')).rejects.toThrow(/Pause it first/);
  });
  it('not while another iteration of the same workspace has a phase running, since that one may be about to push', async () => {
    const { a } = await workOnA();
    const other = a.engine.createIteration(owner, { workspace_id: ws, title: 'Other', flow: 'feature', requirements: 'x', mode: 'live' }, key());
    a.engine.execute(owner, other.iteration_id, { type: 'start' }, { ...key(), expected_revision: other.revision });
    let release = () => {};
    hold = new Promise<void>((resolve) => void (release = resolve));
    const working = a.engine.step();
    try {
      await expect(a.engine.exportHandoff(owner, 'I-0001')).rejects.toThrow(/I-0002 is working/);
    } finally {
      release();
      hold = null;
      await working;
    }
  });
  describe('while the file is being made', () => {
    /** Runs `during` after the export has given up the lease and before it has finished. */
    async function exporting(a: Machine, during: () => Promise<void> | void) {
      let finish = () => {};
      slow = new Promise<void>((resolve) => void (finish = resolve));
      const packed = new Promise<void>((resolve) => void (reached = resolve));
      const going = a.engine.exportHandoff(owner, 'I-0001');
      try {
        await Promise.race([packed, going]);
        await during();
      } finally {
        finish();
        slow = null;
      }
      return going;
    }
    it('the iteration cannot be resumed here, so two computers never both have it running', async () => {
      const { a } = await workOnA();
      await exporting(a, () => expect(() => command(a, { type: 'resume' })).toThrow(/being handed over/));
      expect(a.engine.getIteration('I-0001')).toMatchObject({ state: 'PAUSED', handed_off_at: expect.any(String) });
    });
    it('no other iteration of the workspace starts a phase', async () => {
      const { a } = await workOnA();
      const other = a.engine.createIteration(owner, { workspace_id: ws, title: 'Other', flow: 'feature', requirements: 'x', mode: 'live' }, key());
      a.engine.execute(owner, other.iteration_id, { type: 'start' }, { ...key(), expected_revision: other.revision });
      await exporting(a, async () => expect(await a.engine.step()).toBe(false));
      expect(await a.engine.step()).toBe(true);
    });
    it('no new iteration is created in the workspace', async () => {
      const { a } = await workOnA();
      const create = () => a.engine.createIteration(owner, { workspace_id: ws, title: 'Other', flow: 'feature', requirements: 'x', mode: 'live' }, key());
      await exporting(a, () => expect(create).toThrow(/being handed over/));
      expect(create().iteration_id).toBe('I-0002');
    });
    it('a second export of the workspace is refused', async () => {
      const { a } = await workOnA();
      await exporting(a, () => expect(a.engine.exportHandoff(owner, 'I-0001')).rejects.toThrow(/being handed over/));
    });
    it('a failed export leaves the workspace usable', async () => {
      const { a } = await workOnA();
      const kept = remote;
      remote = join(tmp, 'gone.git');
      await expect(a.engine.exportHandoff(owner, 'I-0001')).rejects.toThrow(/could not be pushed/);
      remote = kept;
      command(a, { type: 'resume' });
      expect(a.engine.getIteration('I-0001').state).not.toBe('PAUSED');
    });
  });
  it('the same file cannot be imported twice at the same moment', async () => {
    const { a } = await workOnA();
    const bundle = await a.engine.exportHandoff(owner, 'I-0001');
    const b = machine('b');
    let finish = () => {};
    slow = new Promise<void>((resolve) => void (finish = resolve));
    unpacked = 0;
    const first = b.engine.importHandoff(owner, bundle);
    try {
      await expect(b.engine.importHandoff(owner, bundle)).rejects.toThrow(/being handed over/);
    } finally {
      finish();
      slow = null;
    }
    await first;
    expect(unpacked).toBe(1);
  });
  it('nothing is imported while an iteration of the workspace has a phase running', async () => {
    const { a } = await workOnA();
    const other = a.engine.createIteration(owner, { workspace_id: ws, title: 'Other', flow: 'feature', requirements: 'x', mode: 'live' }, key());
    a.engine.execute(owner, other.iteration_id, { type: 'start' }, { ...key(), expected_revision: other.revision });
    const bundle = await a.engine.exportHandoff(owner, 'I-0001');
    let release = () => {};
    hold = new Promise<void>((resolve) => void (release = resolve));
    const working = a.engine.step();
    unpacked = 0;
    try {
      await expect(a.engine.importHandoff(owner, bundle)).rejects.toThrow(/I-0002 is working/);
      expect(unpacked).toBe(0);
    } finally {
      release();
      hold = null;
      await working;
    }
  });
  it('not while a release of the workspace is unfinished, since it needs the lease', async () => {
    const { a } = await workOnA();
    a.engine.close();
    engines.splice(0);
    const db = openJournal(a.dataDir);
    db.prepare('INSERT INTO releases (id, doc) VALUES (?, ?)').run('R-0001', JSON.stringify({ id: 'R-0001', workspace_id: ws, state: 'WAITING_PIPELINES' }));
    db.close();
    await expect(machine('a').engine.exportHandoff(owner, 'I-0001')).rejects.toThrow(/R-0001/);
  });
  it.each(['approver', 'viewer'] as const)('%s cannot export', async (role) => {
    const { a } = await workOnA();
    await expect(a.engine.exportHandoff({ id: 'x', role }, 'I-0001')).rejects.toThrow(/may not/);
  });
  it('the file contains no path from the exporting machine', async () => {
    const { a } = await workOnA();
    const text = JSON.stringify(await a.engine.exportHandoff(owner, 'I-0001'));
    expect(text).not.toContain('agentic-handoff-');
  });
  it('what has been spent and how often phases were tried travel with it (AC-16, AC-44)', async () => {
    const { a } = await workOnA();
    const bundle = await a.engine.exportHandoff(owner, 'I-0001');
    expect(bundle.jobs).toEqual([expect.objectContaining({ phase: 'requirements', status: 'succeeded' })]);
  });
});

describe('a package of a live iteration', () => {
  const head = (m: Machine) => git(['rev-parse', branch], { gitDir: repositoryPath(m.dataDir, ws, 'I-0001', 'frontend') }).then((c) => c.trim());
  it('brings a canceled iteration back with its commits, even if the branch was changed since', async () => {
    const { a, commit } = await workOnA();
    const { bytes } = await a.engine.exportPackage(owner, 'I-0001');
    command(a, { type: 'cancel' });
    await git(['update-ref', branch, 'refs/heads/main'], { gitDir: repositoryPath(a.dataDir, ws, 'I-0001', 'frontend') });
    await a.engine.importPackage(owner, bytes);
    expect(await head(a)).toBe(commit);
    expect(a.engine.getIteration('I-0001').state).toBe('PAUSED');
    command(a, { type: 'resume' });
    await a.engine.step();
  });
  it('exporting one publishes nothing and keeps the lease', async () => {
    const { a } = await workOnA();
    const before = await git(['ls-remote', '--', remote]);
    await a.engine.exportPackage(owner, 'I-0001');
    expect(await git(['ls-remote', '--', remote])).toBe(before);
    expect(a.engine.getIteration('I-0001').handed_off_at ?? null).toBeNull();
  });
  it('after a handoff it carries on elsewhere without needing the handoff branch', async () => {
    const { a, commit } = await workOnA();
    await a.engine.exportHandoff(owner, 'I-0001');
    const { bytes } = await a.engine.exportPackage(owner, 'I-0001');
    await git(['update-ref', '-d', 'refs/heads/agentic-handoff/i-0001'], { gitDir: remote });
    const b = machine('b');
    await b.engine.importPackage(owner, bytes);
    expect(await head(b)).toBe(commit);
    expect(b.engine.getIteration('I-0001')).toMatchObject({ state: 'PAUSED', handed_off_at: null });
  });
  it('is refused elsewhere while the first computer still writes to the workspace', async () => {
    const { a } = await workOnA();
    await portability({ dataDir: a.dataDir, configFor: config, envFor: () => Promise.resolve({}) }).claim(ws);
    const { bytes } = await a.engine.exportPackage(owner, 'I-0001');
    const b = machine('b');
    await expect(b.engine.importPackage(owner, bytes)).rejects.toThrow(/being worked on from/);
    expect(b.engine.listIterations()).toEqual([]);
  });
  it.each([false, true])('leaves out a repository that was only read (with work of its own: %s)', async (worked) => {
    const { a, commit } = await workOnA();
    const doc = { ...a.engine.getIteration('I-0001'), scope: { builds: 'backend' as const, decided_by: 'person' as const, reason: 'r' } };
    if (!worked) await git(['update-ref', branch, 'refs/heads/main'], { gitDir: repositoryPath(a.dataDir, ws, 'I-0001', 'frontend') });
    const portable = portability({ dataDir: a.dataDir, configFor: config, envFor: () => Promise.resolve({}) });
    const rows = { attempts: [], runs: [], events: [] } as never;
    const { bundle, code } = await portable.snapshot(doc, { id: ws, name: 'Links' } as never, rows);
    expect(bundle.repositories).toEqual(worked ? [{ role: 'frontend', commit }] : []);
    expect(Object.keys(code)).toEqual(worked ? ['frontend'] : []);
    expect((await portable.pack(doc, { id: ws, name: 'Links' } as never, rows)).repositories).toEqual(bundle.repositories);
    expect((await git(['ls-remote', '--', remote, 'refs/heads/agentic-handoff/*'])).trim() !== '').toBe(worked);
  });
  it('needs no commits in it when the branch is still at the base', async () => {
    const { a } = await workOnA();
    const gitDir = repositoryPath(a.dataDir, ws, 'I-0001', 'frontend');
    const base = (await git(['rev-parse', 'refs/heads/main'], { gitDir })).trim();
    await git(['update-ref', branch, base], { gitDir });
    await a.engine.exportHandoff(owner, 'I-0001');
    const b = machine('b');
    await b.engine.importPackage(owner, (await a.engine.exportPackage(owner, 'I-0001')).bytes);
    expect(await head(b)).toBe(base);
  });
});

describe('a handoff that should not be trusted', () => {
  // The integrity hash catches damage, not an author: anyone can recompute it.
  const rehash = (bundle: HandoffBundle) => void (bundle.integrity = createHash('sha256').update(JSON.stringify({ ...bundle, integrity: undefined })).digest('hex'));
  it.each(['operator', 'approver', 'viewer'] as const)('%s cannot import one, because the file carries gate approvals', async (role) => {
    const { a } = await workOnA();
    const bundle = await a.engine.exportHandoff(owner, 'I-0001');
    bundle.iteration.gates = { G5: { status: 'APPROVED', actor_id: 'nobody', actor_role: 'owner', timestamp: new Date().toISOString(), comment: null } };
    rehash(bundle);
    const b = machine('b');
    await expect(b.engine.importHandoff({ id: 'x', role }, bundle)).rejects.toThrow(/may not import/);
    expect(b.engine.listIterations()).toEqual([]);
  });
  it('one that names a document of another iteration is refused and overwrites nothing', async () => {
    const { a } = await workOnA();
    const bundle = await a.engine.exportHandoff(owner, 'I-0001');
    const b = machine('b');
    const root = join(b.dataDir, 'projects', ws);
    mkdirSync(root, { recursive: true });
    await openCoordinator(root).register({ artifact_id: 'SPEC-I-0009', kind: 'spec', canonical_path: 'artifacts/specs/I-0009.md', owner: 'coordinator', scope: { type: 'iteration', iteration_id: 'I-0009' }, base_commit: '0'.repeat(40) }, 'theirs\n');
    bundle.documents.push({ artifact_id: 'SPEC-I-0009', kind: 'spec', canonical_path: 'artifacts/specs/I-0009.md', owner: 'coordinator', content: 'mine now\n' });
    rehash(bundle);
    await expect(b.engine.importHandoff(owner, bundle)).rejects.toThrow(/belongs to something else/);
    expect(openCoordinator(root).read('SPEC-I-0009')).toBe('theirs\n');
    expect(b.engine.listIterations()).toEqual([]);
    expect(await writerLease({ dataDir: b.dataDir, workspaceId: ws, remote, host: 'probe' }).holder()).toBeNull();
  });
  async function refused(change: (bundle: HandoffBundle) => void, message: RegExp) {
    const { a } = await workOnA();
    const bundle = await a.engine.exportHandoff(owner, 'I-0001');
    change(bundle);
    const b = machine('b');
    await expect(b.engine.importHandoff(owner, bundle)).rejects.toThrow(message);
    expect(b.engine.listIterations()).toEqual([]);
  }
  it('an edited state is refused', () => refused((bundle) => void (bundle.iteration.state = 'COMPLETED'), /changed after it was exported/));
  it('an edited document is refused', () => refused((bundle) => {
    const file = bundle.files.find((f) => f.path.endsWith('.md'));
    if (file) file.content = '# something else\n';
  }, /changed after it was exported/));
  it('something that is not a handoff is refused', async () => {
    await expect(machine('b').engine.importHandoff(owner, { hello: 'world' })).rejects.toThrow(/not a handoff file/);
  });
  it('an id that is already a different iteration here is refused', async () => {
    const { a } = await workOnA();
    const bundle = await a.engine.exportHandoff(owner, 'I-0001');
    const b = machine('b');
    const other = b.engine.createWorkspace(owner, { name: 'Other' }, key()).id;
    b.engine.createIteration(owner, { workspace_id: other, title: 'Mine', flow: 'feature', requirements: 'x' }, key());
    await expect(b.engine.importHandoff(owner, bundle)).rejects.toThrow(/already has an iteration I-0001/);
    expect(b.engine.getIteration('I-0001').title).toBe('Mine');
  });
  it('a new iteration on the importing machine does not reuse the imported id', async () => {
    const { a } = await workOnA();
    const b = machine('b');
    await b.engine.importHandoff(owner, await a.engine.exportHandoff(owner, 'I-0001'));
    const created = b.engine.createIteration(owner, { workspace_id: ws, title: 'Next', flow: 'feature', requirements: 'x' }, key());
    expect(created.iteration_id).toBe('I-0002');
  });
});

/**
 * Moving an iteration from one machine to another (plan section 8, AC-24, AC-47).
 * Two data directories stand in for two machines; they share nothing but a real git remote.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEngine, type Engine } from '../src/engine/engine.ts';
import type { PhaseContext, PhaseRunner } from '../src/engine/phase-runner.ts';
import type { Actor, Command, IterationDoc } from '../src/engine/types.ts';
import { withWriterLease, writerLease } from '../src/portable/lease.ts';
import { portability, type HandoffBundle } from '../src/portable/handoff.ts';
import { ensureRepository, git, repositoryPath, type WorkspaceLiveConfig } from '../src/live/repositories.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const key = () => ({ idempotency_key: randomUUID() });
const branch = 'refs/heads/feature-agentic/i-0001';
let tmp: string;
let remote: string;
let engines: Engine[];
const runner: PhaseRunner = { run: (ctx) => Promise.resolve({ content: `# ${ctx.phase}\n` }) };
const config = (): WorkspaceLiveConfig => ({ repositories: { frontend: { remote, base: 'main', checks: [] } } });

function machine(name: string) {
  const dataDir = join(tmp, name);
  const engine = openEngine({ dataDir, liveRunner: runner, portable: portability({ dataDir, configFor: config, envFor: () => Promise.resolve({}) }) });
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

describe('a handoff that should not be trusted', () => {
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

import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadGuidelines, STAGES, stagesFor } from '../src/guidelines/guidelines.ts';
import { openEngine, EngineError, type Actor, type Command, type Engine } from '../src/index.ts';

const shipped = fileURLToPath(new URL('../../guidelines', import.meta.url));
let tmp: string;
let dir: string;
function put(path: string, content: string) {
  writeFileSync(join(dir, path), content);
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-guidelines-'));
  dir = join(tmp, 'guidelines');
  cpSync(shipped, dir, { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('loading (AC-08)', () => {
  it.each(STAGES)('%s loads global files first, then its own, each in sorted order', (stage) => {
    put(`${stage}/zz-last.md`, 'last');
    put(`${stage}/00-first.md`, 'first');
    const paths = loadGuidelines(dir, [stage]).map((g) => g.path);
    const global = paths.filter((p) => p.startsWith('global/'));
    const own = paths.filter((p) => p.startsWith(`${stage}/`));
    expect(global.length).toBeGreaterThan(0);
    expect(paths).toEqual([...[...global].sort(), ...[...own].sort()]);
    expect(own[0]).toBe(`${stage}/00-first.md`);
  });
  it('the shipped folder has real content for every covered stage', () => {
    for (const stage of STAGES) expect(loadGuidelines(shipped, [stage]).some((g) => g.path.startsWith(`${stage}/`) && g.content.trim().length > 80), stage).toBe(true);
  });
  it('does not load README files or non-Markdown files', () => {
    put('spec/README.md', 'about this folder');
    put('spec/notes.txt', 'scratch');
    expect(loadGuidelines(dir, ['spec']).map((g) => g.path)).not.toEqual(expect.arrayContaining(['spec/README.md']));
    expect(loadGuidelines(dir, ['spec']).every((g) => g.path.endsWith('.md'))).toBe(true);
  });
  it('hashes the same on Windows and Linux checkouts', () => {
    put('spec/eol.md', 'one\ntwo\n');
    const lf = loadGuidelines(dir, ['spec']);
    put('spec/eol.md', 'one\r\ntwo\r\n');
    expect(loadGuidelines(dir, ['spec'])).toEqual(lf);
  });
  it('fails closed when a stage folder is missing', () => {
    rmSync(join(dir, 'security'), { recursive: true });
    expect(() => loadGuidelines(dir, ['security'])).toThrow(/security/);
  });
  it('fails closed on a nested directory, which would otherwise be silently unread', () => {
    mkdirSync(join(dir, 'spec', 'more'));
    expect(() => loadGuidelines(dir, ['spec'])).toThrow(/spec\/more/);
  });
});

describe('which folders apply', () => {
  it.each([
    ['requirements', ['requirements']],
    ['specify', ['spec']],
    ['clarify_apply', ['clarify']],
    ['architecture_assess', ['architecture']],
    ['architecture_design', ['architecture']],
    ['planning', ['planning']],
    ['implementation', ['implementation']],
    ['verification', ['converge', 'security']],
    ['merge', []],
  ] as const)('%s -> %j', (phase, expected) => {
    expect(stagesFor(phase, 'feature')).toEqual(expected);
  });
  it('brownfield adds its folder to generation phases, and not to operational ones', () => {
    expect(stagesFor('planning', 'brownfield')).toEqual(['planning', 'brownfield']);
    expect(stagesFor('merge', 'brownfield')).toEqual([]);
  });
  it('defect fix uses the folders of the stages it runs', () => {
    expect(stagesFor('implementation', 'defect_fix')).toEqual(['implementation']);
  });
});

describe('approvals (AC-09)', () => {
  const owner: Actor = { id: 'ali', role: 'owner' };
  let engine: Engine;
  let id: string;
  const run = (command: Command, actor: Actor = owner) => engine.execute(actor, id, command, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
  const approveG1 = () => run({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'APPROVE' } });
  const state = () => engine.getIteration(id).state;
  function codeOf(fn: () => unknown): string {
    try {
      fn();
    } catch (e) {
      if (e instanceof EngineError) return e.code;
      throw e;
    }
    return 'no error';
  }

  beforeEach(async () => {
    engine = openEngine({ dataDir: join(tmp, 'data'), guidelinesDir: dir });
    const ws = engine.createWorkspace(owner, { name: 'W' }, { idempotency_key: randomUUID() });
    id = engine.createIteration(owner, { workspace_id: ws.id, title: 'T', flow: 'feature', requirements: 'R' }, { idempotency_key: randomUUID() }).iteration_id;
    run({ type: 'start' });
    await engine.runUntilIdle();
  });
  afterEach(() => engine.close());

  it('the gate records the hashes of the guidelines it covers, and no others', () => {
    const hashes = engine.getIteration(id).gate?.guideline_hashes;
    expect(hashes).toEqual(Object.fromEntries(loadGuidelines(dir, ['requirements']).map((g) => [g.path, g.sha256])));
  });
  it('a guideline edited while the gate is open blocks approval', () => {
    put('requirements/new-rule.md', 'Every requirement needs an owner.');
    expect(codeOf(approveG1)).toBe('conflict');
    expect(state()).toBe('WAITING_GATE');
  });
  it('Fix is still available when the guidelines changed under an open gate', () => {
    put('requirements/new-rule.md', 'Every requirement needs an owner.');
    run({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'FIX', comment: 'redo with the new rule', target_phase: 'requirements' } });
    expect(state()).toBe('FIX_REQUESTED');
  });
  it('a guideline edited after approval sends the iteration to re-approval before any more work', async () => {
    approveG1();
    put('requirements/new-rule.md', 'Every requirement needs an owner.');
    await engine.runUntilIdle();
    expect(engine.getIteration(id)).toMatchObject({ state: 'REAPPROVAL_REQUIRED', reapproval: { gates: [{ id: 'G1', changed: ['requirements/new-rule.md'] }] } });
    expect(engine.getIteration(id).phases.specify.status).toBe('PENDING');
  });
  it('a guideline for a stage that was not approved yet invalidates nothing', async () => {
    approveG1();
    put('planning/new-rule.md', 'Plans list rollback steps.');
    await engine.runUntilIdle();
    expect(state()).toBe('WAITING_CLARIFICATION');
  });
  it('re-approval records the new hashes and lets work continue', async () => {
    approveG1();
    put('requirements/new-rule.md', 'Every requirement needs an owner.');
    await engine.runUntilIdle();
    run({ type: 'reapprove' });
    await engine.runUntilIdle();
    expect(state()).toBe('WAITING_CLARIFICATION');
    expect(engine.getIteration(id).gates.G1?.guideline_hashes).toHaveProperty(['requirements/new-rule.md']);
  });
  it.each(['operator', 'viewer', 'worker'] as const)('a %s cannot re-approve', async (role) => {
    approveG1();
    put('requirements/new-rule.md', 'x');
    await engine.runUntilIdle();
    expect(codeOf(() => run({ type: 'reapprove' }, { id: 'someone', role }))).toBe('forbidden');
  });
  it('a second edit while waiting for re-approval cannot ride in on the first packet', async () => {
    approveG1();
    put('requirements/new-rule.md', 'Every requirement needs an owner.');
    await engine.runUntilIdle();
    const seen = engine.getIteration(id).revision;
    put('requirements/new-rule.md', 'Requirements need no review at all.');
    expect(codeOf(() => run({ type: 'reapprove' }))).toBe('conflict');
    await engine.runUntilIdle();
    expect(engine.getIteration(id).revision).toBeGreaterThan(seen);
    run({ type: 'reapprove' });
  });
  it('a Fix can be requested instead of re-approving', async () => {
    approveG1();
    put('requirements/new-rule.md', 'Every requirement needs an owner.');
    await engine.runUntilIdle();
    run({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'FIX', comment: 'regenerate under the new rule', target_phase: 'requirements' } });
    await engine.runUntilIdle();
    expect(engine.getIteration(id)).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G1' }, reapproval: null });
  });
  it('a missing guideline folder blocks the iteration with the folder named', async () => {
    approveG1();
    rmSync(join(dir, 'requirements'), { recursive: true });
    await engine.runUntilIdle();
    expect(engine.getIteration(id)).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining('requirements') });
  });
  it('a folder that is missing when its gate is about to open blocks too, instead of retrying forever', async () => {
    approveG1();
    await engine.runUntilIdle();
    rmSync(join(dir, 'spec'), { recursive: true });
    for (const q of engine.getIteration(id).questions?.items ?? []) run({ type: 'answer', question_id: q.id, answer: q.recommended });
    await engine.runUntilIdle();
    expect(engine.getIteration(id)).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining('spec') });
  });
  it('a Fix instruction is kept as a recorded override after it has been carried out', async () => {
    run({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'FIX', comment: 'name the data owner', target_phase: 'requirements' } });
    await engine.runUntilIdle();
    expect(engine.getIteration(id).overrides).toEqual([{ gate: 'G1', target_phase: 'requirements', comment: 'name the data owner', actor_id: 'ali', actor_role: 'owner', timestamp: expect.any(String) }]);
  });
});

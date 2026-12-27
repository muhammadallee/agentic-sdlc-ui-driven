import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEngine, EngineError, type Actor, type Command, type Engine, type EngineOptions } from '../src/index.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const operator: Actor = { id: 'olga', role: 'operator' };
const viewer: Actor = { id: 'vic', role: 'viewer' };
const worker: Actor = { id: 'agent-1', role: 'worker' };

let dataDir: string;
let engine: Engine;
let id: string;

function open(options: Partial<EngineOptions> = {}): Engine {
  engine = openEngine({ dataDir, ...options });
  return engine;
}
function create(simulation: { verify_failures?: number } = {}): string {
  const ws = engine.createWorkspace(owner, { name: 'Payments' }, { idempotency_key: randomUUID() });
  return engine.createIteration(owner, { workspace_id: ws.id, title: 'Bookmarks', flow: 'feature', requirements: 'Save and list bookmarks.', simulation }, { idempotency_key: randomUUID() }).iteration_id;
}
function run(command: Command, actor: Actor = owner) {
  return engine.execute(actor, id, command, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
}
function errorOf(fn: () => unknown): { code: string; message: string } {
  try {
    fn();
  } catch (e) {
    if (e instanceof EngineError) return { code: e.code, message: e.message };
    throw e;
  }
  throw new Error('expected an EngineError');
}
const state = () => engine.getIteration(id).state;
const approve = (gate: 'G1' | 'G2' | 'G3' | 'G4' | 'G5') => run({ type: 'decide_gate', gate_id: gate, decision: { action: 'APPROVE' } });
const idle = () => engine.runUntilIdle();
function answerAll() {
  for (const q of engine.getIteration(id).questions?.items ?? []) run({ type: 'answer', question_id: q.id, answer: q.recommended });
}
const recommendedSelection = {
  backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] },
  frontend: { organization: 'feature_based_spa' },
};
const select = () => run({ type: 'select_architecture', selection: recommendedSelection });

async function toG(gate: 1 | 2 | 3 | 4 | 5) {
  run({ type: 'start' });
  await idle();
  if (gate === 1) return;
  approve('G1'); await idle(); answerAll(); await idle();
  if (gate === 2) return;
  approve('G2'); await idle(); select(); await idle();
  if (gate === 3) return;
  approve('G3'); await idle();
  if (gate === 4) return;
  approve('G4'); await idle();
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-engine-'));
  open();
  id = create();
});
afterEach(() => {
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('simulated feature flow', () => {
  it('starts READY and does nothing until a human starts it', async () => {
    expect(state()).toBe('READY');
    await idle();
    expect(state()).toBe('READY');
  });
  it('stops at G1 after requirements', async () => {
    await toG(1);
    expect(engine.getIteration(id)).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G1' } });
  });
  it('keeps which file versions an approval was for', async () => {
    run({ type: 'start' });
    await engine.runUntilIdle();
    const { artifact_hashes: open } = engine.getIteration(id).gate ?? {};
    approve('G1');
    expect(Object.keys(open ?? {})).not.toHaveLength(0);
    expect(engine.getIteration(id).gates.G1?.artifact_hashes).toEqual(open);
  });
  it('asks clarification questions after specify and waits for every answer', async () => {
    await toG(1);
    approve('G1'); await idle();
    expect(engine.getIteration(id)).toMatchObject({ state: 'WAITING_CLARIFICATION', waiting_for: 'questions' });
    const [first] = engine.getIteration(id).questions!.items;
    run({ type: 'answer', question_id: first!.id, answer: 'one' });
    expect(state()).toBe('WAITING_CLARIFICATION');
  });
  it('waits for a human architecture selection before G3', async () => {
    await toG(2);
    approve('G2'); await idle();
    expect(engine.getIteration(id)).toMatchObject({ state: 'WAITING_CLARIFICATION', waiting_for: 'architecture_selection' });
    expect(engine.getIteration(id).architecture?.selection).toBeNull();
    select(); await idle();
    expect(engine.getIteration(id).gate?.id).toBe('G3');
  });
  it('runs to COMPLETED through all five gates, with every event marked simulated', async () => {
    await toG(5);
    expect(engine.getIteration(id).gate?.id).toBe('G5');
    approve('G5'); await idle();
    expect(state()).toBe('COMPLETED');
    const events = engine.events(0);
    expect(events.every((e) => e.simulated)).toBe(true);
    expect(events.map((e) => e.id)).toEqual(events.map((_, i) => i + 1));
  });
});

describe('who may do what', () => {
  it.each([viewer, worker])('a $role cannot start an iteration', (actor) => {
    expect(errorOf(() => run({ type: 'start' }, actor)).code).toBe('forbidden');
  });
  it.each([operator, viewer, worker])('a $role cannot approve a gate', async (actor) => {
    await toG(1);
    expect(errorOf(() => run({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'APPROVE' } }, actor)).code).toBe('forbidden');
    expect(state()).toBe('WAITING_GATE');
  });
  it('an operator cannot confirm the architecture', async () => {
    await toG(2);
    approve('G2'); await idle();
    expect(errorOf(() => run({ type: 'select_architecture', selection: recommendedSelection }, operator)).code).toBe('forbidden');
  });
  it('a viewer cannot create a workspace', () => {
    expect(errorOf(() => engine.createWorkspace(viewer, { name: 'x' }, { idempotency_key: randomUUID() })).code).toBe('forbidden');
  });
  it('a forbidden caller gets forbidden even when their revision is stale', () => {
    expect(errorOf(() => engine.execute(viewer, id, { type: 'start' }, { idempotency_key: randomUUID(), expected_revision: 999 })).code).toBe('forbidden');
  });
});

describe('stale and repeated requests', () => {
  it('rejects a decision made against an old revision', async () => {
    await toG(1);
    const stale = engine.getIteration(id).revision;
    run({ type: 'pause' }); run({ type: 'resume' });
    expect(errorOf(() => engine.execute(owner, id, { type: 'decide_gate', gate_id: 'G1', decision: { action: 'APPROVE' } }, { idempotency_key: randomUUID(), expected_revision: stale })).code).toBe('conflict');
  });
  it('rejects a decision for a gate that is not the open one', async () => {
    await toG(1);
    expect(errorOf(() => approve('G4')).code).toBe('conflict');
  });
  it('replaying the same key returns the same answer and writes nothing', () => {
    const meta = { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision };
    const first = engine.execute(owner, id, { type: 'start' }, meta);
    const count = engine.events(0).length;
    expect(engine.execute(owner, id, { type: 'start' }, meta)).toEqual(first);
    expect(engine.events(0)).toHaveLength(count);
  });
  it('rejects a reused key with a different command', () => {
    const meta = { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision };
    engine.execute(owner, id, { type: 'start' }, meta);
    expect(errorOf(() => engine.execute(owner, id, { type: 'cancel' }, meta)).code).toBe('conflict');
  });
  it('a replay survives a restart', () => {
    const meta = { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision };
    const first = engine.execute(owner, id, { type: 'start' }, meta);
    engine.close(); open();
    expect(engine.execute(owner, id, { type: 'start' }, meta)).toEqual(first);
  });
});

describe('gates', () => {
  it('refuses to skip G5 and leaves everything as it was', async () => {
    await toG(5);
    const before = engine.getIteration(id);
    const e = errorOf(() => run({ type: 'decide_gate', gate_id: 'G5', decision: { action: 'SKIP', rationale: 'late', risk: 'low', compensating_control: 'none' } }));
    expect(e).toMatchObject({ code: 'policy', message: expect.stringContaining('mandatory') });
    expect(engine.getIteration(id)).toEqual(before);
  });
  it('refuses to skip G3', async () => {
    await toG(3);
    expect(errorOf(() => run({ type: 'decide_gate', gate_id: 'G3', decision: { action: 'SKIP', rationale: 'a', risk: 'b', compensating_control: 'c' } })).code).toBe('policy');
  });
  it('skips G1 when rationale, risk and compensating control are given, and records them', async () => {
    await toG(1);
    run({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'SKIP', rationale: 'spike', risk: 'rework', compensating_control: 'review at G2' } });
    await idle();
    expect(engine.getIteration(id).gates.G1).toMatchObject({ status: 'SKIPPED', actor_id: 'ali', risk: 'rework' });
    expect(engine.getIteration(id).waiting_for).toBe('questions');
  });
  it.each([
    { action: 'SKIP', rationale: 'spike', risk: '', compensating_control: 'x' },
    { action: 'FIX', comment: '   ', target_phase: 'requirements' },
    { action: 'FIX', comment: 'no target' },
  ])('rejects an incomplete decision %j', async (decision) => {
    await toG(1);
    expect(errorOf(() => run({ type: 'decide_gate', gate_id: 'G1', decision } as unknown as Command)).code).toBe('invalid');
  });
  it('rejects a Fix aimed at a phase the gate does not own', async () => {
    await toG(1);
    expect(errorOf(() => run({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'FIX', comment: 'x', target_phase: 'implementation' } })).code).toBe('invalid');
  });
  it('a Fix from G2 back to requirements invalidates downstream work and re-opens G1', async () => {
    await toG(2);
    run({ type: 'decide_gate', gate_id: 'G2', decision: { action: 'FIX', comment: 'tags are missing', target_phase: 'requirements' } });
    expect(state()).toBe('FIX_REQUESTED');
    await idle();
    const it_ = engine.getIteration(id);
    expect(it_).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G1' } });
    expect(it_.phases.specify.status).toBe('STALE');
    expect(it_.questions).toBeNull();
    expect(it_.gates.G1).toBeUndefined();
  });
  it('refuses to approve if an artifact changed after the gate opened', async () => {
    await toG(1);
    const file = engine.getIteration(id).artifacts.requirements!.path;
    writeFileSync(join(dataDir, file), 'quietly edited');
    expect(errorOf(() => approve('G1'))).toMatchObject({ code: 'conflict', message: expect.stringContaining('gate_inputs_unchanged') });
  });
});

describe('architecture selection', () => {
  const at = async () => { await toG(2); approve('G2'); await idle(); };
  it('rejects non-Oracle persistence', async () => {
    await at();
    expect(errorOf(() => run({ type: 'select_architecture', selection: { ...recommendedSelection, backend: { ...recommendedSelection.backend, database: 'postgresql' } } } as unknown as Command))).toMatchObject({ code: 'invalid', message: expect.stringContaining('Oracle') });
  });
  it('requires a rationale for a non-default choice', async () => {
    await at();
    const selection = { ...recommendedSelection, frontend: { organization: 'feature_sliced' } };
    expect(errorOf(() => run({ type: 'select_architecture', selection }))).toMatchObject({ code: 'invalid', message: expect.stringContaining('rationale') });
    run({ type: 'select_architecture', selection: { ...selection, rationale: 'Shared entities across many screens.' } });
    expect(engine.getIteration(id).architecture?.selection).toMatchObject({ actor_id: 'ali', frontend: { organization: 'feature_sliced' } });
  });
  it.each(['cqrs', 'saga'])('requires a rationale for adding %s', async (pattern) => {
    await at();
    expect(errorOf(() => run({ type: 'select_architecture', selection: { ...recommendedSelection, backend: { ...recommendedSelection.backend, optional_patterns: [pattern] } } }))).toMatchObject({ code: 'invalid' });
  });
  it('rejects an option that is not in the catalogue', async () => {
    await at();
    expect(errorOf(() => run({ type: 'select_architecture', selection: { ...recommendedSelection, frontend: { organization: 'jquery' } } }))).toMatchObject({ code: 'invalid' });
  });
});

describe('pause, defer, cancel', () => {
  it('pause keeps a waiting gate waiting and resume returns to it', async () => {
    await toG(1);
    run({ type: 'pause' });
    expect(errorOf(() => approve('G1')).code).toBe('conflict');
    run({ type: 'resume' });
    expect(state()).toBe('WAITING_GATE');
  });
  it('a phase already running when pause lands is persisted, and nothing further is scheduled', async () => {
    engine.close();
    open({ hooks: { afterSideEffect: () => { if (state() === 'RUNNING') run({ type: 'pause' }, operator); } } });
    run({ type: 'start' });
    await idle();
    expect(state()).toBe('PAUSED');
    expect(engine.getIteration(id).phases.requirements.status).toBe('SUCCEEDED');
    expect(engine.getIteration(id).gate).toBeNull();
  });
  it('deferring a question blocks; unblocking returns to the question', async () => {
    await toG(1);
    approve('G1'); await idle();
    const q = engine.getIteration(id).questions!.items[0]!;
    run({ type: 'defer', question_id: q.id, reason: 'waiting for legal' });
    expect(engine.getIteration(id)).toMatchObject({ state: 'BLOCKED', blocker: 'waiting for legal' });
    run({ type: 'unblock' });
    expect(engine.getIteration(id)).toMatchObject({ state: 'WAITING_CLARIFICATION', blocker: null });
  });
  it('cancel is terminal', async () => {
    run({ type: 'cancel' });
    expect(state()).toBe('CANCELED');
    expect(errorOf(() => run({ type: 'start' })).code).toBe('conflict');
  });
});

describe('budgets', () => {
  it('a failed verification spends another implementation pass', async () => {
    id = create({ verify_failures: 1 });
    await toG(5);
    expect(engine.getIteration(id)).toMatchObject({ gate: { id: 'G5' }, passes: { used: 2, max: 3 } });
  });
  it('stops for a manual fix after three failed passes', async () => {
    id = create({ verify_failures: 99 });
    await toG(5);
    expect(engine.getIteration(id)).toMatchObject({ state: 'MANUAL_FIX_REQUIRED', passes: { used: 3, max: 3 } });
  });
  it('refuses a Fix that would need a fourth pass, instead of accepting it and blocking forever', async () => {
    id = create({ verify_failures: 2 });
    await toG(5);
    expect(engine.getIteration(id)).toMatchObject({ gate: { id: 'G5' }, passes: { used: 3, max: 3 } });
    const before = engine.getIteration(id);
    expect(errorOf(() => run({ type: 'decide_gate', gate_id: 'G5', decision: { action: 'FIX', comment: 'one more try', target_phase: 'implementation' } }))).toMatchObject({ code: 'policy', message: expect.stringContaining('implementation passes') });
    expect(engine.getIteration(id)).toEqual(before);
  });
  it('infrastructure failures retry without spending a pass', async () => {
    let failures = 2;
    engine.close();
    open({ hooks: { beforeSideEffect: (phase) => { if (phase === 'implementation' && failures-- > 0) throw new Error('disk hiccup'); } } });
    await toG(5);
    expect(engine.getIteration(id)).toMatchObject({ gate: { id: 'G5' }, passes: { used: 1, max: 3 } });
  });
  it('blocks after three infrastructure failures, and a restart does not reset the count', async () => {
    let calls = 0;
    const hooks = { beforeSideEffect: () => { calls++; throw new Error('disk on fire'); } };
    engine.close(); open({ hooks });
    run({ type: 'start' });
    await engine.step();
    await engine.step();
    engine.close(); open({ hooks });
    await idle();
    expect(calls).toBe(3);
    expect(engine.getIteration(id)).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining('requirements failed 3 times') });
  });
  it('a human unblock grants the phase a fresh set of attempts', async () => {
    let failures = 3;
    engine.close();
    open({ hooks: { beforeSideEffect: () => { if (failures-- > 0) throw new Error('flaky'); } } });
    run({ type: 'start' }); await idle();
    expect(state()).toBe('BLOCKED');
    run({ type: 'unblock' }); await idle();
    expect(engine.getIteration(id).gate?.id).toBe('G1');
  });
});

describe('journal', () => {
  it('a state change and its event commit together or not at all', () => {
    engine.close();
    const raw = new Database(join(dataDir, 'journal.db'));
    raw.exec("CREATE TRIGGER refuse_start BEFORE INSERT ON events WHEN NEW.type = 'iteration.started' BEGIN SELECT RAISE(ABORT, 'refused'); END");
    raw.close();
    open();
    expect(() => run({ type: 'start' })).toThrow(/refused/);
    expect(engine.getIteration(id)).toMatchObject({ state: 'READY' });
  });
  it('a second engine cannot open the same data directory', () => {
    expect(errorOf(() => openEngine({ dataDir }))).toMatchObject({ code: 'locked' });
  });
  it('notifies subscribers only of committed events', () => {
    const seen: string[] = [];
    const off = engine.onEvent((e) => seen.push(e.type));
    run({ type: 'start' });
    off();
    run({ type: 'pause' });
    expect(seen).toEqual(['iteration.started']);
  });
});

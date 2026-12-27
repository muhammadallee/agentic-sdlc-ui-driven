/** What an iteration needs: a backend, a frontend, data. Oracle is asked for only when data is kept. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { onlyFor, simulatedRecommendation } from '../src/architecture/catalogue.ts';
import { dataFromText, dataOf } from '../src/engine/scope.ts';
import { openEngine, type Actor, type Command, type Engine, type IterationDoc, type PhaseContext, type PhaseOutput } from '../src/index.ts';
import { preamble } from '../src/live/prompt.ts';
import { fileURLToPath } from 'node:url';

const owner: Actor = { id: 'ali', role: 'owner' };
let dir: string;
let engine: Engine;
let id: string;
let seen: PhaseContext[];
let script: (ctx: PhaseContext) => Partial<PhaseOutput>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agentic-data-'));
  seen = [];
  engine = openEngine({ dataDir: dir, liveRunner: { run: (ctx) => { seen.push(ctx); return Promise.resolve({ content: `# ${ctx.phase} ${ctx.generation}\n`, ...script(ctx) }); } } });
});
afterEach(() => { engine.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

const doc = () => engine.getIteration(id);
const send = (command: Command) => engine.execute(owner, id, command, { idempotency_key: randomUUID(), expected_revision: doc().revision });
const create = (requirements: string, more: Record<string, unknown> = {}) => {
  const ws = engine.listWorkspaces()[0]?.id ?? engine.createWorkspace(owner, { name: 'Shop' }, { idempotency_key: randomUUID() }).id;
  id = engine.createIteration(owner, { workspace_id: ws, title: 'Work', flow: 'feature', requirements, ...more }, { idempotency_key: randomUUID() }).iteration_id;
};
async function to(gate: string): Promise<IterationDoc> {
  if (doc().state === 'READY') send({ type: 'start' });
  for (let i = 0; i < 30; i++) {
    await engine.runUntilIdle();
    const now = doc();
    if (now.gate?.id === gate || now.state === 'BLOCKED') return now;
    const rec = now.architecture?.recommendation;
    if (now.waiting_for === 'questions') for (const q of now.questions?.items ?? []) send({ type: 'answer', question_id: q.id, answer: q.recommended });
    else if (now.waiting_for === 'architecture_selection') send({ type: 'select_architecture', selection: { ...(rec?.backend ? { backend: { organization: rec.backend.recommended, topology: rec.topology?.recommended, optional_patterns: [] } } : {}), ...(rec?.frontend ? { frontend: { organization: rec.frontend.recommended } } : {}) } });
    else if (now.gate) send({ type: 'decide_gate', gate_id: now.gate.id, decision: { action: 'APPROVE' } });
    else throw new Error(`nothing to do at ${now.state} ${now.waiting_for ?? ''}`);
  }
  throw new Error('did not get there');
}

describe('reading it from words', () => {
  it.each([
    ['An API that converts a temperature. Nothing is stored.', 'none'],
    ['A stateless API that checks an IBAN.', 'none'],
    ['An API that adds two numbers. It needs no database.', 'none'],
    ['An API that converts a file without saving it.', 'none'],
    ['People save links to articles.', 'new'],
    ['An API for orders.', 'new'],
    ['An API for orders. Without a stored password nobody gets in.', 'new'],
  ])('%s', (text, need) => expect(dataFromText(text, 'feature').need).toBe(need));
  it('says which requirement needs it, and takes an existing system to have data', () => {
    expect(dataFromText('An API for links.\nPeople save a link.', 'feature')).toEqual({ need: 'new', because: 'REQ-002: People save a link.' });
    expect(dataFromText('Export orders.', 'brownfield').need).toBe('existing');
  });
});

describe('what follows from it', () => {
  it('a frontend has none, old iterations do not say, and a baseline with Oracle makes it existing', () => {
    const scope = (builds: 'backend' | 'frontend', need?: 'none' | 'new') => ({ scope: { builds, decided_by: 'requirements' as const, reason: '', ...(need ? { data: { need, because: '', decided_by: 'requirements' as const } } : {}) } });
    expect(dataOf(scope('frontend', 'new'))).toBe('none');
    expect(dataOf(scope('backend'))).toBe('unknown');
    expect(dataOf({})).toBe('unknown');
    expect(dataOf({ ...scope('backend', 'new'), baseline: { database: 'oracle' } })).toBe('existing');
    expect(dataOf({ ...scope('backend', 'none'), baseline: { database: 'oracle' } })).toBe('none');
  });
  it('agents are told that nothing is stored, once that is decided', () => {
    const guidelines = fileURLToPath(new URL('../../guidelines', import.meta.url));
    const ctx = (phase: 'planning' | 'requirements', need: 'none' | 'new') => ({ phase, doc: { flow: 'feature', scope: { builds: 'backend', decided_by: 'requirements', reason: '', data: { need, because: '', decided_by: 'requirements' } } } }) as unknown as PhaseContext;
    expect(preamble(guidelines, ctx('planning', 'none'))).toContain('stores no data');
    expect(preamble(guidelines, ctx('planning', 'new'))).not.toContain('stores no data');
  });
});

describe('in an iteration', () => {
  it('a practice run says it, and never mentions Oracle when nothing is kept', async () => {
    create('An API that converts a temperature. Nothing is stored.');
    expect((await to('G1')).scope).toMatchObject({ builds: 'backend', because: { backend: expect.stringContaining('REQ-001') }, data: { need: 'none', decided_by: 'requirements' } });
    await to('G4');
    for (const v of engine.artifacts(id)) expect(engine.readArtifact(id, v.phase, v.generation), v.phase).not.toMatch(/oracle/i);
  });
  it('a person changes it at G1, and the requirements are written again for that', async () => {
    script = (ctx) => (ctx.phase === 'requirements' ? { scope: { builds: 'both', reason: 'r', because: { backend: 'REQ-001', frontend: 'REQ-002' }, data: { need: 'new', because: 'REQ-001' } } } : {});
    create('Anything.', { mode: 'live' });
    await to('G1');
    send({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'FIX', target_phase: 'requirements', comment: 'Only an API, and it keeps nothing.', needs: { builds: 'backend', data: 'none' } } });
    const g1 = await to('G1');
    // The agent said otherwise again. What the person said stands.
    expect(g1.scope).toMatchObject({ builds: 'backend', decided_by: 'person', reason: 'Only an API, and it keeps nothing.', data: { need: 'none', decided_by: 'person' } });
    expect(seen.filter((c) => c.phase === 'requirements').at(-1)?.doc.scope).toMatchObject({ builds: 'backend' });
  });
  it('a frontend has no data, whatever was chosen, and the change belongs to the requirements', async () => {
    script = (ctx) => (ctx.phase === 'specify' ? { questions: [] } : {});
    create('Anything.', { mode: 'live' });
    await to('G1');
    const fix = (gate_id: 'G1' | 'G2', target_phase: string) => send({ type: 'decide_gate', gate_id, decision: { action: 'FIX', target_phase, comment: 'c', needs: { builds: 'frontend', data: 'new' } } });
    send({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'APPROVE' } });
    await to('G2');
    expect(() => fix('G2', 'specify')).toThrow(/requirements/);
    fix('G2', 'requirements');
    expect((await to('G1')).scope).toMatchObject({ builds: 'frontend', data: { need: 'none' } });
  });
  it('what was chosen at creation stands, and the data is still read from the requirements', async () => {
    script = (ctx) => (ctx.phase === 'requirements' ? { scope: { builds: 'both', reason: 'r', data: { need: 'none', because: 'Nothing is kept.' } } } : {});
    create('Anything.', { mode: 'live', builds: 'backend' });
    expect((await to('G1')).scope).toMatchObject({ builds: 'backend', decided_by: 'person', data: { need: 'none', decided_by: 'requirements' } });
  });
  it('a design that needs data after all leads back to the requirements and cannot be approved', async () => {
    let needs = true;
    script = (ctx) => (ctx.phase === 'requirements' ? { scope: { builds: 'backend', reason: 'r', data: { need: 'none', because: '' } } }
      : ctx.phase === 'specify' ? { questions: [] }
        : ctx.phase === 'architecture_assess' ? { recommendation: { ...onlyFor(simulatedRecommendation('r'), ['backend']), simulated: false } }
          : ctx.phase === 'architecture_design' && needs ? { correction: { target_phase: 'requirements', comment: 'REQ-002 asks for a history, which has to be stored.' } } : {});
    create('Anything.', { mode: 'live' });
    expect((await to('G3')).correction).toEqual({ gate: 'G3', target_phase: 'requirements', comment: 'REQ-002 asks for a history, which has to be stored.' });
    expect(() => send({ type: 'decide_gate', gate_id: 'G3', decision: { action: 'APPROVE' } })).toThrow(/has to be stored/);
    needs = false;
    send({ type: 'decide_gate', gate_id: 'G3', decision: { action: 'FIX', target_phase: 'requirements', comment: 'Keep the history.', needs: { builds: 'backend', data: 'new' } } });
    const g3 = await to('G3');
    expect(g3.correction).toBeNull();
    expect(dataOf(g3)).toBe('new');
    await to('G4');
  });
});

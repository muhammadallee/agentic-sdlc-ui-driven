/** A global setting that makes approval wait until every document of the gate has been read. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEngine, type Actor, type Command, type Engine, type PhaseContext, type PhaseOutput } from '../src/index.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const approver: Actor = { id: 'sam', role: 'approver' };
const viewer: Actor = { id: 'vee', role: 'viewer' };

let dataDir: string;
let engine: Engine;
let id: string;

const liveRunner = { run: (ctx: PhaseContext): Promise<PhaseOutput> => Promise.resolve({ content: `# ${ctx.phase}, generation ${ctx.generation}\n` }) };
const open = () => { engine = openEngine({ dataDir, liveRunner }); };
const doc = () => engine.getIteration(id);
const gatePath = () => Object.keys(doc().gate?.artifact_hashes ?? {})[0] ?? '';
const decide = (actor: Actor, action: 'APPROVE' | 'FIX' = 'APPROVE') => engine.execute(actor, id, action === 'APPROVE'
  ? { type: 'decide_gate', gate_id: 'G1', decision: { action: 'APPROVE' } } as Command
  : { type: 'decide_gate', gate_id: 'G1', decision: { action: 'FIX', target_phase: 'requirements', comment: 'again' } } as Command,
{ idempotency_key: randomUUID(), expected_revision: doc().revision });

let ws: string;
async function begin() {
  id = engine.createIteration(owner, { workspace_id: ws, title: 'Bookmarks', flow: 'feature', requirements: 'Save bookmarks.', mode: 'live' }, { idempotency_key: randomUUID() }).iteration_id;
  engine.execute(owner, id, { type: 'start' }, { idempotency_key: randomUUID(), expected_revision: doc().revision });
  await engine.runUntilIdle();
}
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-gate-views-'));
  open();
  ws = engine.createWorkspace(owner, { name: 'Payments' }, { idempotency_key: randomUUID() }).id;
});
afterEach(() => {
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('the preference', () => {
  it('is off until an owner turns it on', () => {
    expect(engine.preferences().require_documents_viewed).toBe(false);
  });
  it('is kept across a restart, and says who changed it in the event log', () => {
    engine.setPreferences(owner, { require_documents_viewed: true });
    engine.close();
    open();
    expect(engine.preferences().require_documents_viewed).toBe(true);
    expect(engine.events(0).find((e) => e.type === 'settings.changed')).toMatchObject({ actor: { id: 'ali' }, data: { changes: { require_documents_viewed: { was: false, now: true } } } });
  });
  it.each([approver, viewer, { id: 'op', role: 'operator' } as Actor])('is not for a $role', (actor) => {
    expect(() => engine.setPreferences(actor, { require_documents_viewed: true })).toThrow(/may not change settings/);
    expect(engine.preferences().require_documents_viewed).toBe(false);
  });
  it('refuses a value it does not know', () => {
    expect(() => engine.setPreferences(owner, { require_documents_viewed: 'yes' } as never)).toThrow();
    expect(() => engine.setPreferences(owner, { something_else: true } as never)).toThrow();
  });
  it('an unchanged value is not recorded as a change', () => {
    engine.setPreferences(owner, { require_documents_viewed: false });
    expect(engine.events(0).some((e) => e.type === 'settings.changed')).toBe(false);
  });
});

describe('with the preference off', () => {
  beforeEach(begin);
  it('a gate can be approved without reading anything', () => {
    expect(doc().gate?.id).toBe('G1');
    expect(() => decide(approver)).not.toThrow();
  });
  it('the status still says what has been read, and that nothing is required', () => {
    expect(engine.gateViews(id)).toEqual({ required: false, gate: 'G1', documents: [{ path: gatePath(), viewed: false }] });
  });
});

describe('with the preference on', () => {
  beforeEach(async () => {
    engine.setPreferences(owner, { require_documents_viewed: true });
    await begin();
  });

  it('approval waits until the documents have been read, and names them', () => {
    const path = gatePath();
    expect(() => decide(approver)).toThrow(new RegExp(`read.*${path.replaceAll('.', '\\.')}`, 'is'));
    expect(doc().state).toBe('WAITING_GATE');
  });
  it('approval goes through after the documents were read', () => {
    engine.recordGateView(approver, id, gatePath());
    expect(engine.gateViews(id)).toMatchObject({ required: true, documents: [{ viewed: true }] });
    expect(() => decide(approver)).not.toThrow();
  });
  it('a Fix does not need the documents to be read', () => {
    expect(() => decide(approver, 'FIX')).not.toThrow();
  });
  it('a document that was changed has to be read again', async () => {
    const before = gatePath();
    engine.recordGateView(approver, id, before);
    decide(approver, 'FIX');
    await engine.runUntilIdle();
    expect(doc().gate?.id).toBe('G1');
    expect(engine.gateViews(id).documents).toEqual([{ path: gatePath(), viewed: false }]);
    expect(() => decide(approver)).toThrow(/read/i);
  });
  it('reading something that is not in the gate is refused', () => {
    expect(() => engine.recordGateView(approver, id, 'iterations/I-0001/other.md')).toThrow(/not one of the documents/);
  });
  it('reading with no gate open is refused', () => {
    const path = gatePath();
    engine.recordGateView(approver, id, path);
    decide(approver);
    expect(() => engine.recordGateView(approver, id, path)).toThrow(/no review waiting/i);
  });
  it('reading is recorded once per person and document, with the content that was read', () => {
    engine.recordGateView(approver, id, gatePath());
    engine.recordGateView(approver, id, gatePath());
    expect(engine.events(0).filter((e) => e.type === 'gate.document_viewed')).toHaveLength(1);
  });
  it('reading is not something the engine itself or a worker can do', () => {
    expect(() => engine.recordGateView({ id: 'engine', role: 'engine' }, id, gatePath())).toThrow(/may not/);
  });
});

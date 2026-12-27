import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { renderRunRecord, runRecord } from '../src/engine/run-record.ts';
import { openEngine, type EngineEvent, type IterationDoc } from '../src/index.ts';

const doc = { id: 'I-0001', title: 'Bookmarks', state: 'CANCELED', mode: 'live', passes: { used: 2, max: 3 } } as unknown as IterationDoc;
const minute = (n: number) => new Date(Date.UTC(2027, 0, 1, 10, n)).toISOString();
const event = (n: number, type: string, data: Record<string, unknown> = {}, iteration_id = 'I-0001') => ({ occurred_at: minute(n), type, iteration_id, data }) as unknown as EngineEvent;
const run = (status: string, cost_usd: number) => ({ status, cost_usd }) as never;
const job = (status: string, ended_at: string) => ({ status, ended_at }) as never;

it('adds up a run that was given up', () => {
  const record = runRecord(doc, { jobs: [], agent_runs: [run('succeeded', 1.5), run('failed', 0.25)], limit_usd: 10 }, [
    event(0, 'iteration.ready'), event(5, 'iteration.started'), event(15, 'gate.opened'), event(16, 'gate.document_viewed'),
    event(20, 'iteration.started', {}, 'I-0002'), event(45, 'gate.approved'), event(50, 'phase.failed', { repeats_pass: 1 }), event(52, 'iteration.canceled'),
  ], minute(59));
  expect(record).toEqual({
    iteration_id: 'I-0001', title: 'Bookmarks', state: 'CANCELED', mode: 'live', started_at: minute(5), ended_at: minute(52),
    cost_usd: { spent: 1.75, reserved: 0, limit: 10 }, agent_runs: { total: 2, failed: 1, interrupted: 0 },
    passes: { used: 2, max: 3, repeated_failures: 1 },
    // 5 to 15 and 45 to 52 worked, 15 to 45 waited.
    time_ms: { total: 47 * 60_000, working: 17 * 60_000, waiting_for_person: 30 * 60_000 },
    interruptions: 0, fixes_by_hand: 0, unknown_requirements: null, imported: false,
  });
});

it('adds up a run that was paused, cut off and resumed, and is not over', () => {
  const record = runRecord({ ...doc, state: 'RUNNING' }, {
    jobs: [job('interrupted', minute(20)), job('interrupted', minute(20)), job('succeeded', minute(30)), job('interrupted', minute(35))],
    agent_runs: [run('interrupted', 2), run('running', 1), run('succeeded', 0.5)], limit_usd: 5,
  }, [
    event(0, 'iteration.started'), event(4, 'gate.opened'), event(6, 'iteration.paused'), event(16, 'iteration.resumed'), event(18, 'gate.approved'),
    event(20, 'phase.failed', { error_class: 'interrupted' }), event(40, 'verification.exhausted'), event(43, 'manual_fix.captured'),
  ], minute(50));
  expect(record).toMatchObject({
    started_at: minute(0), ended_at: null, cost_usd: { spent: 0.5, reserved: 3 }, agent_runs: { total: 3, interrupted: 1 }, interruptions: 2, fixes_by_hand: 1,
    // 0 to 4, 18 to 40 and 43 to 50 worked. 4 to 18 and 40 to 43 waited.
    time_ms: { total: 50 * 60_000, working: 33 * 60_000, waiting_for_person: 17 * 60_000 },
  });
  const text = renderRunRecord(record);
  expect(text).toContain('| Cost not known | up to $3.00');
  expect(text).toContain('| Working | 33 min, with the time the service was stopped');
  expect(text.trimEnd().split('\n').slice(-4)).toEqual(['- My minutes:', '- Was the change wanted:', '- What I changed by hand:', '- What I would do differently:']);
});

it('says that work from another computer is counted from its arrival', () => {
  const record = runRecord(doc, { jobs: [], agent_runs: [], limit_usd: 5 }, [event(0, 'iteration.imported'), event(0, 'iteration.paused'), event(10, 'iteration.resumed'), event(12, 'iteration.canceled')], minute(20));
  expect(record).toMatchObject({ imported: true, time_ms: { working: 2 * 60_000, waiting_for_person: 10 * 60_000 } });
  expect(renderRunRecord(record)).toContain('came from another computer');
});

it('has nothing to count before the start', () => {
  expect(runRecord(doc, { jobs: [], agent_runs: [], limit_usd: 5 }, [event(0, 'iteration.ready')], minute(20))).toMatchObject({ started_at: null, time_ms: { total: 0 } });
});

it('agrees with the clock for a practice run that is stopped and resumed, and for one that is given up', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-record-'));
  const owner = { id: 'ali', role: 'owner' } as const;
  let engine = openEngine({ dataDir: dir });
  try {
    const ws = engine.createWorkspace(owner, { name: 'Shop' }, { idempotency_key: randomUUID() }).id;
    const create = () => engine.createIteration(owner, { workspace_id: ws, title: 'T', flow: 'feature', requirements: 'R' }, { idempotency_key: randomUUID() }).iteration_id;
    const send = (id: string, type: 'start' | 'pause' | 'resume' | 'cancel') => engine.execute(owner, id, { type }, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
    const id = create();
    const from = Date.now();
    send(id, 'start');
    await engine.runUntilIdle();
    send(id, 'pause');
    engine.close();
    engine = openEngine({ dataDir: dir });
    await new Promise((resolve) => setTimeout(resolve, 300));
    send(id, 'resume');
    await engine.runUntilIdle();
    const record = engine.runRecord(id);
    const passed = Date.now() - from;
    expect(record.time_ms.waiting_for_person).toBeGreaterThanOrEqual(290);
    expect(Math.abs(record.time_ms.total - passed)).toBeLessThan(250);
    const other = create();
    send(other, 'start');
    send(other, 'cancel');
    await engine.runUntilIdle();
    expect(engine.runRecord(other)).toMatchObject({ state: 'CANCELED', ended_at: expect.any(String), cost_usd: { spent: 0 } });
    expect(() => engine.runRecord('I-9999')).toThrow(/does not exist/);
  } finally {
    engine.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

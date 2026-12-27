/** Money is not spent on a pass after the same failure has come back. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { simulatedRecommendation } from '../src/architecture/catalogue.ts';
import { openEngine, type Actor, type Command, type Engine, type PhaseContext } from '../src/index.ts';
import { failureKeys, repeats } from '../src/live/progress.ts';

describe('comparing failures', () => {
  it.each([
    [[['a'], ['a']], 0], [[['a'], ['b'], ['a']], 0], [[['a'], ['b'], ['c'], ['b']], 1], [[['a', 'b', 'c'], ['a']], null], [[['a'], ['a', 'b']], 0], [[['a']], null], [[[], ['a']], null], [[], null],
  ] as [string[][], number | null][])('%j: %s', (history, found) => { expect(repeats(history)).toBe(found); });
  it('leaves out what differs between two runs of the same failure', () => {
    expect(failureKeys('frontend:check 1', 'Error: no list (12ms) at src/a.ts:10:4')).toEqual(failureKeys('frontend:check 1', 'Error: no list (15ms) at src/a.ts:12:9'));
    expect(failureKeys('b', '2026-12-27T10:00:00.1Z error in C:\\x\\I-0001-verify-aB3\\src\\a.ts, build 1a2b3c4d')).toEqual(['b: <time> error in src\\a.ts, build <id>']);
    expect(failureKeys('b', '\u001b[31mfailed\u001b[0m')).toEqual(['b: failed']);
  });
  it('keeps different failures and checks apart', () => {
    expect(failureKeys('a', 'Error: one')).not.toEqual(failureKeys('a', 'Error: two'));
    expect(failureKeys('a', 'Error: one')).not.toEqual(failureKeys('b', 'Error: one'));
    expect(failureKeys('a', 'one\ntwo')).toEqual(['a: one', 'a: two']);
  });
});

describe('an iteration that goes in circles', () => {
  const owner: Actor = { id: 'ali', role: 'owner' };
  let dir: string; let engine: Engine; let id: string; let calls: PhaseContext[]; let failures: (string[] | undefined | null)[];
  const doc = () => engine.getIteration(id);
  const built = () => calls.filter((c) => c.phase === 'implementation');
  const run = async (command: Command) => { engine.execute(owner, id, command, { idempotency_key: randomUUID(), expected_revision: doc().revision }); await engine.runUntilIdle(); };
  const open = () => {
    engine = openEngine({
      dataDir: dir,
      liveRunner: {
        run: (ctx) => {
          calls.push(ctx);
          const content = `# ${ctx.phase}\n`;
          if (ctx.phase === 'specify') return Promise.resolve({ content, questions: [] });
          if (ctx.phase === 'architecture_assess') return Promise.resolve({ content, recommendation: { ...simulatedRecommendation('rev'), simulated: false } });
          if (ctx.phase !== 'verification') return Promise.resolve({ content });
          const failed = failures.shift();
          return Promise.resolve({ content, verification: failed === null ? { passed: true, findings: '' } : { passed: false, findings: 'it fails', ...(failed ? { failed } : {}) } });
        },
      },
    });
  };
  async function build(max: number, ...script: typeof failures) {
    failures = script;
    const ws = engine.createWorkspace(owner, { name: 'Shop' }, { idempotency_key: randomUUID() }).id;
    id = engine.createIteration(owner, { workspace_id: ws, title: 'T', flow: 'feature', requirements: 'R', mode: 'live', limits: { max_implementation_passes: max } }, { idempotency_key: randomUUID() }).iteration_id;
    await run({ type: 'start' });
    for (const gate_id of ['G1', 'G2', 'G3', 'G4'] as const) {
      if (gate_id === 'G3') await run({ type: 'select_architecture', selection: { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } } });
      await run({ type: 'decide_gate', gate_id, decision: { action: 'APPROVE' } });
    }
  }
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'agentic-progress-')); calls = []; open(); });
  afterEach(() => { engine.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

  it('stops before a third pass when the second fails in the same way', async () => {
    await build(3, ['a'], ['a']);
    expect(built()).toHaveLength(2);
    expect(doc()).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining('Pass 2 failed in the same way as pass 1') });
  });
  it('goes on while it makes progress', async () => {
    await build(3, ['a', 'b', 'c'], ['a'], null);
    expect(built()).toHaveLength(3);
    expect(doc()).toMatchObject({ gate: { id: 'G5' }, failed_passes: [] });
  });
  it('continues with what a person says, and then compares afresh, also after a restart', async () => {
    await build(3, ['a'], ['a'], ['a']);
    engine.close();
    open();
    await engine.runUntilIdle();
    expect(doc().state).toBe('BLOCKED');
    await run({ type: 'unblock', note: 'Use the other library.' });
    expect(built()).toHaveLength(3);
    expect(built().at(-1)?.doc.overrides).toContainEqual(expect.objectContaining({ target_phase: 'implementation', comment: 'Use the other library.' }));
    expect(doc()).toMatchObject({ state: 'MANUAL_FIX_REQUIRED', failed_passes: [{ pass: 3, keys: ['a'] }] });
  });
  it('keeps the history when one more pass is allowed, and stops when it comes back once more', async () => {
    await build(2, ['a'], ['b'], ['b']);
    expect(doc().state).toBe('MANUAL_FIX_REQUIRED');
    await run({ type: 'authorize_new_run' });
    expect(built()).toHaveLength(3);
    expect(doc().failed_passes?.map((p) => p.keys)).toEqual([['a'], ['b'], ['b']]);
  });
  it('compares nothing when a result does not say what failed', async () => {
    await build(3, undefined, undefined, undefined);
    expect(built()).toHaveLength(3);
    expect(doc().state).toBe('MANUAL_FIX_REQUIRED');
  });
});

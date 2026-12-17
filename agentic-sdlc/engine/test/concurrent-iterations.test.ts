/** Iterations do not wait for each other's agents (plan section 2.2, AC-29). */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openEngine, type Engine } from '../src/engine/engine.ts';
import type { PhaseRunner } from '../src/engine/phase-runner.ts';
import type { Actor } from '../src/engine/types.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const key = () => ({ idempotency_key: randomUUID() });
let dataDir: string;
let engine: Engine;
let held: { id: string; release: () => void }[];
let calls: string[];

const runner: PhaseRunner = {
  run: (ctx) => new Promise((resolve) => {
    calls.push(ctx.doc.id);
    held.push({ id: ctx.doc.id, release: () => resolve({ content: `# ${ctx.phase}\n` }) });
  }),
};
function iteration(workspaceId: string, title: string): string {
  const { iteration_id, revision } = engine.createIteration(owner, { workspace_id: workspaceId, title, flow: 'feature', requirements: 'x', mode: 'live' }, key());
  engine.execute(owner, iteration_id, { type: 'start' }, { ...key(), expected_revision: revision });
  return iteration_id;
}
const until = async (condition: () => boolean) => {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(condition()).toBe(true);
};

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-concurrent-'));
  held = [];
  calls = [];
  engine = openEngine({ dataDir, liveRunner: runner });
});
afterEach(() => {
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

it('a second iteration gets its phase run while the first one is still working', async () => {
  const ws = engine.createWorkspace(owner, { name: 'Links' }, key()).id;
  const first = iteration(ws, 'First');
  const second = iteration(ws, 'Second');
  const a = engine.step();
  await until(() => held.length === 1);
  const b = engine.step();
  await until(() => held.length === 2);
  expect(calls).toEqual([first, second]);

  held[1]?.release();
  await b;
  expect(engine.getIteration(second).phases.requirements.status).toBe('SUCCEEDED');
  expect(engine.getIteration(first).phases.requirements.status).toBe('RUNNING');
  held[0]?.release();
  await a;
  expect(engine.getIteration(first).phases.requirements.status).toBe('SUCCEEDED');
});

it('one iteration is never worked on twice at once', async () => {
  const ws = engine.createWorkspace(owner, { name: 'Links' }, key()).id;
  iteration(ws, 'Only');
  const a = engine.step();
  await until(() => held.length === 1);
  expect(await engine.step()).toBe(false);
  expect(calls).toHaveLength(1);
  held[0]?.release();
  await a;
});

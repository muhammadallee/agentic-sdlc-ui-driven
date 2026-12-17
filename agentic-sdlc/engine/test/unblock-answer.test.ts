/** When a phase stops because a person has to decide something, what they answer has to reach the run that follows. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openEngine, type Engine } from '../src/engine/engine.ts';
import { PhaseBlockedError, type PhaseRunner } from '../src/engine/phase-runner.ts';
import type { Actor, Command } from '../src/engine/types.ts';
import { preamble } from '../src/live/prompt.ts';

const guidelinesDir = fileURLToPath(new URL('../../guidelines', import.meta.url));
const owner: Actor = { id: 'ali', role: 'owner' };
let dataDir: string;
let engine: Engine;
let id: string;
let prompts: string[];

const liveRunner: PhaseRunner = {
  run: (ctx) => {
    prompts.push(preamble(guidelinesDir, ctx));
    if (prompts.length === 1) return Promise.reject(new PhaseBlockedError('The spec does not say which Node version to target. Owner must answer.'));
    return Promise.resolve({ content: `# ${ctx.phase}\n` });
  },
};
const run = (command: Command) => engine.execute(owner, id, command, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-unblock-'));
  prompts = [];
  engine = openEngine({ dataDir, liveRunner });
  const ws = engine.createWorkspace(owner, { name: 'Links' }, { idempotency_key: randomUUID() });
  id = engine.createIteration(owner, { workspace_id: ws.id, title: 'x', flow: 'feature', mode: 'live', requirements: 'r' }, { idempotency_key: randomUUID() }).iteration_id;
  run({ type: 'start' });
  await engine.runUntilIdle();
  expect(engine.getIteration(id).state).toBe('BLOCKED');
});
afterEach(() => {
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

it('the answer given when unblocking is in front of the phase when it runs again', async () => {
  run({ type: 'unblock', note: 'Target Node 22.' });
  await engine.runUntilIdle();
  expect(prompts).toHaveLength(2);
  expect(prompts[0]).not.toContain('Target Node 22.');
  expect(prompts[1]).toContain('Target Node 22.');
});
it('it is recorded with who gave it', () => {
  run({ type: 'unblock', note: 'Target Node 22.' });
  expect(engine.getIteration(id).overrides).toEqual([expect.objectContaining({ target_phase: 'requirements', comment: 'Target Node 22.', actor_id: 'ali', actor_role: 'owner' })]);
});
it('unblocking without an answer records nothing', () => {
  run({ type: 'unblock' });
  expect(engine.getIteration(id).overrides ?? []).toEqual([]);
});
it.each(['', '   '])('an empty answer (%j) is refused and the iteration stays blocked', (note) => {
  expect(() => run({ type: 'unblock', note })).toThrow();
  expect(engine.getIteration(id).state).toBe('BLOCKED');
});

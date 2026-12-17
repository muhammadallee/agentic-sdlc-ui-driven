import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { openEngine } from '../src/index.ts';

it('a process killed between a side effect and its commit recovers without repeating the side effect', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'agentic-crash-'));
  const owner = { id: 'ali', role: 'owner' as const };
  let engine = openEngine({ dataDir });
  const ws = engine.createWorkspace(owner, { name: 'w' }, { idempotency_key: randomUUID() });
  const { iteration_id: id } = engine.createIteration(owner, { workspace_id: ws.id, title: 't', flow: 'feature', requirements: 'r' }, { idempotency_key: randomUUID() });
  engine.execute(owner, id, { type: 'start' }, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
  engine.close();

  const child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/hang-after-side-effect.ts', import.meta.url)), dataDir], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk: Buffer) => { if (chunk.toString().includes('SIDE_EFFECT_DONE')) resolve(); });
    child.once('exit', (code) => reject(new Error(`child exited early: ${code}`)));
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGKILL');
  await exited;

  engine = openEngine({ dataDir });
  try {
    expect(engine.getIteration(id).phases.requirements.status).toBe('FAILED');
    await engine.runUntilIdle();
    const succeeded = engine.events(0).filter((e) => e.type === 'phase.succeeded');
    expect(succeeded).toHaveLength(1);
    expect(succeeded[0]!.data).toMatchObject({ phase: 'requirements', side_effect: 'reconciled', attempt: 2 });
    expect(engine.getIteration(id)).toMatchObject({ state: 'WAITING_GATE', passes: { used: 0 } });
  } finally {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 30_000);

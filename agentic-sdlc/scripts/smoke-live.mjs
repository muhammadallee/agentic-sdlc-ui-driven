#!/usr/bin/env node
// Runs the first two phases of a live iteration against the real Claude Code and the pinned Spec Kit.
// Costs money: a few capped calls on the cheapest model.
//   node scripts/smoke-live.mjs <empty-work-dir>
import { mkdirSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runClaude } from '../engine/src/claude/runner.ts';
import { claudeAgent, createLiveRunner } from '../engine/src/live/runner.ts';
import { initSpecKit } from '../engine/src/speckit/adapter.ts';

const dataDir = resolve(process.argv[2] ?? '');
if (!process.argv[2]) {
  console.error('usage: node scripts/smoke-live.mjs <empty-work-dir>');
  process.exit(2);
}
mkdirSync(dataDir, { recursive: true });
if (readdirSync(dataDir).length > 0) {
  console.error(`${dataDir} is not empty`);
  process.exit(2);
}

const root = fileURLToPath(new URL('..', import.meta.url));
const specify = resolve(root, 'runtime/tools/spec-kit-1.5.1', process.platform === 'win32' ? 'Scripts/specify.exe' : 'bin/specify');
let calls = 0;
let cost = 0;
let version = null;
const agent = claudeAgent({
  model: 'haiku', budgetUsd: 0.4, timeoutMs: 240_000,
  run: async (request) => {
    const result = await runClaude(request);
    calls += 1;
    cost += result.costUsd;
    version = result.version ?? version;
    console.log(`  call ${calls}: ${request.access}, $${result.costUsd.toFixed(3)}, ${Math.round(result.durationMs / 1000)}s`);
    return result;
  },
});
const runner = createLiveRunner({ dataDir, guidelinesDir: resolve(root, 'guidelines'), agent, specKitInit: initSpecKit(specify) });

const doc = {
  id: 'I-0001', workspace_id: 'smoke', title: 'Bookmarks', flow: 'feature', mode: 'live',
  requirements: 'A small service where a signed-in person can save a web link with a title, list their saved links and delete one.',
};
const run = (phase, inputs) => runner.run({ doc, phase, generation: 1, inputs, findings: null, signal: new AbortController().signal });

try {
  console.log('requirements');
  const requirements = await run('requirements', {});
  console.log(`  -> ${requirements.content.length} characters, mentions REQ-001: ${requirements.content.includes('REQ-001')}`);
  console.log('specify');
  const spec = await run('specify', { requirements: requirements.content });
  console.log(`  -> spec of ${spec.content.length} characters, ${spec.questions.length} question(s)`);
  for (const q of spec.questions) console.log(`     ${q.id}: ${q.question}`);
  console.log(JSON.stringify({ ok: true, claude: version, calls, cost_usd: Number(cost.toFixed(3)) }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, claude: version, calls, cost_usd: Number(cost.toFixed(3)), error: `${error.name}: ${error.message}` }));
  process.exit(1);
}

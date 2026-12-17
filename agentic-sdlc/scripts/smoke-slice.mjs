#!/usr/bin/env node
// Runs one whole live feature iteration against the real Claude Code and the pinned Spec Kit, on a
// throwaway local repository and the in-memory GitLab from the tests. The model calls are the only
// thing that leaves the machine. Costs money: capped calls on the cheapest model.
// The script plays the person: it approves every gate and takes every recommended answer.
//   node scripts/smoke-slice.mjs <empty-work-dir>
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runClaude } from '../engine/src/claude/runner.ts';
import { openEngine } from '../engine/src/engine/engine.ts';
import { claudeAgent } from '../engine/src/live/runner.ts';
import { createLiveService } from '../engine/src/live/service.ts';
import { initSpecKit } from '../engine/src/speckit/adapter.ts';
import { startFakeGitLab } from '../engine/test/fixtures/fake-gitlab.ts';

if (!process.argv[2]) {
  console.error('usage: node scripts/smoke-slice.mjs <empty-work-dir>');
  process.exit(2);
}
const work = resolve(process.argv[2]);
mkdirSync(work, { recursive: true });
if (readdirSync(work).length > 0) {
  console.error(`${work} is not empty`);
  process.exit(2);
}

const root = fileURLToPath(new URL('..', import.meta.url));
const specify = resolve(root, 'runtime/tools/spec-kit-1.5.1', process.platform === 'win32' ? 'Scripts/specify.exe' : 'bin/specify');
const guidelinesDir = resolve(root, 'guidelines');
const dataDir = join(work, 'data');
const write = (path, content) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=smoke', '-c', 'user.email=smoke@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' }).trim();

const seed = join(work, 'seed');
write(join(seed, 'package.json'), '{ "name": "smoke", "private": true, "type": "module" }\n');
git(seed, 'init', '-q', '-b', 'main');
git(seed, 'add', '-A');
git(seed, 'commit', '-q', '-m', 'seed');
const remote = join(work, 'frontend.git');
git(work, 'clone', '-q', '--bare', seed, remote);

const MAX_TOTAL_USD = 4;
let calls = 0;
let cost = 0;
let version = null;
const agent = claudeAgent({
  model: 'haiku', budgetUsd: 0.6, timeoutMs: 300_000,
  run: async (request) => {
    if (cost >= MAX_TOTAL_USD) throw new Error(`stopping: the run has already cost $${cost.toFixed(2)}`);
    const result = await runClaude(request);
    calls += 1;
    cost += result.costUsd;
    version = result.version ?? version;
    console.log(`    call ${calls}: ${request.access}, $${result.costUsd.toFixed(3)}, ${Math.round(result.durationMs / 1000)}s`);
    return result;
  },
});

const gl = await startFakeGitLab();
gl.addGroup('acme');
const tokenFor = () => Promise.resolve(gl.token);
const service = createLiveService({ dataDir, guidelinesDir, agent, specKitInit: initSpecKit(specify), tokenFor });
const engine = openEngine({
  dataDir, guidelinesDir, liveRunner: service.runner,
  gitlab: {
    tokenFor,
    pushMaster: (url) => {
      gl.projects.get(new URL(url).pathname.slice(1).replace(/\.git$/, ''))?.branches.set('master', '1'.repeat(40));
      return Promise.resolve();
    },
  },
});
service.attach(engine);

const owner = { id: 'smoke', role: 'owner' };
const key = () => ({ idempotency_key: randomUUID() });
let outcome = { ok: false, reached: 'setup' };
try {
  const ws = engine.createWorkspace(owner, { name: 'Smoke' }, key());
  const input = { base_url: gl.url, parent_group: 'acme', group: 'smoke', create_group_if_missing: true, projects: [{ role: 'orchestration', path: 'agentic-sdlc' }, { role: 'frontend', path: 'smoke-web' }] };
  const plan = await engine.gitlab.preview(owner, ws.id, input);
  await engine.gitlab.apply(owner, ws.id, { ...input, confirm: plan.hash });
  // The check is the person's, written before any model runs. The agent never sees or chooses it.
  const check = "import('./src/format-link.ts').then((m) => { const got = m.formatLink('Docs', 'https://x.dev'); if (got !== 'Docs <https://x.dev>') { console.error('got ' + got); process.exit(1); } }).catch((e) => { console.error(String(e)); process.exit(1); })";
  write(join(dataDir, 'config', 'workspaces', `${ws.id}.json`), JSON.stringify({
    repositories: { frontend: { remote, base: 'main', checks: [[process.execPath, '-e', check]] } },
  }));
  const { iteration_id: id } = engine.createIteration(owner, {
    workspace_id: ws.id, title: 'Link formatter', flow: 'feature', mode: 'live',
    requirements: "Frontend only: no backend, no database, no components, no dependencies. Add one TypeScript module at src/format-link.ts in the frontend repository with a named export formatLink(title: string, url: string): string that returns the title, a space, and the url in angle brackets. Example: formatLink('Docs', 'https://x.dev') returns 'Docs <https://x.dev>'. package.json already sets type to module. The file must run under Node's built-in type stripping, so use only erasable TypeScript syntax. Both values are joined exactly as given, including empty strings and the characters < and >: no escaping, no validation, no trimming. The owner has decided this and accepts that the result is not safe to render as HTML. In the frontend repository the code change is that one file, in one work package: no tests, tsconfig or dev dependencies are wanted there, because the owner runs their own check. This says nothing about the planning documents under specs/, which are written as usual and are not part of the code change.",
  }, key());
  const run = (command) => engine.execute(owner, id, command, { ...key(), expected_revision: engine.getIteration(id).revision });

  run({ type: 'start' });
  let merged = false;
  for (let turn = 0; turn < 40; turn++) {
    await engine.runUntilIdle();
    const doc = engine.getIteration(id);
    console.log(`  ${doc.state}${doc.gate ? ` ${doc.gate.id}` : ''}${doc.waiting_for ? ` (${doc.waiting_for})` : ''}, pass ${doc.passes.used}/${doc.passes.max}`);
    outcome = { ok: false, reached: `${doc.state}${doc.gate ? ` ${doc.gate.id}` : ''}` };
    if (doc.state === 'COMPLETED') {
      outcome = { ok: true, reached: 'COMPLETED', passes: doc.passes.used, files: git(remote, 'ls-tree', '-r', '--name-only', 'feature-agentic/i-0001').split('\n'), published: git(remote, 'show', 'feature-agentic/i-0001:src/format-link.ts') };
      break;
    }
    if (doc.state === 'WAITING_GATE' && doc.gate) {
      run({ type: 'decide_gate', gate_id: doc.gate.id, decision: { action: 'APPROVE' } });
    } else if (doc.waiting_for === 'questions') {
      const open = (doc.questions?.items ?? []).filter((q) => !q.answer);
      if (open.length === 0) throw new Error('waiting for questions, but none is open');
      for (const q of open) {
        console.log(`    ${q.id}: ${q.question} -> ${q.recommended}`);
        run({ type: 'answer', question_id: q.id, answer: q.recommended });
      }
    } else if (doc.waiting_for === 'architecture_selection' && doc.architecture) {
      const r = doc.architecture.recommendation;
      run({ type: 'select_architecture', selection: { backend: { organization: r.backend.recommended, topology: r.topology.recommended, optional_patterns: r.patterns.recommended }, frontend: { organization: r.frontend.recommended } } });
    } else if (doc.state === 'BLOCKED' && !merged && doc.blocker?.includes('to be merged')) {
      // Play the person merging in GitLab, with a green pipeline on the pushed commit.
      const mr = gl.mergeRequests[0];
      mr.state = 'merged';
      mr.commits = [git(remote, 'rev-parse', 'feature-agentic/i-0001')];
      gl.pipelines.push({ id: 1, project_id: mr.project_id, sha: git(remote, 'rev-parse', 'feature-agentic/i-0001'), status: 'success' });
      merged = true;
      run({ type: 'unblock' });
    } else {
      outcome.why = doc.blocker ?? doc.findings ?? Object.entries(doc.phases).filter(([, p]) => p.error).map(([name, p]) => `${name}: ${JSON.stringify(p.error)}`).join('; ');
      break;
    }
  }
} catch (error) {
  outcome = { ...outcome, ok: false, why: `${error.name}: ${error.message}` };
} finally {
  engine.close();
  await gl.close();
}
console.log(JSON.stringify({ ...outcome, claude: version, calls, cost_usd: Number(cost.toFixed(3)) }, null, 2));
process.exit(outcome.ok ? 0 : 1);

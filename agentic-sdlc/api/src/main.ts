#!/usr/bin/env node
/** Starts Agentic SDLC: engine, scheduler, API and the built UI, on loopback only. */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assertSpecKitVersion, claudeAgent, claudeProblem, createLiveService, EngineError, initSpecKit, openEngine, oracleCheckFor, releaseClaim, type Engine, type LiveService } from '@agentic-sdlc/engine';
import { createAuth } from './auth.ts';
import { gitlabTokens } from './credentials.ts';
import { oracleConnection, oracleTables } from './oracle.ts';
import { buildServer } from './server.ts';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const { values } = parseArgs({
  options: {
    'data-dir': { type: 'string', default: join(root, 'runtime', 'mission-control') },
    port: { type: 'string', default: '4317' },
    role: { type: 'string', default: 'owner' },
    'phase-delay': { type: 'string', default: '1200' },
    'no-open': { type: 'boolean', default: false },
    'release-poll-seconds': { type: 'string', default: '15' },
    // How many iterations may have a phase running at the same time.
    'max-iterations': { type: 'string', default: '3' },
    // Live iterations call Claude and cost money, so they are off unless asked for.
    live: { type: 'boolean', default: false },
    'live-model': { type: 'string', default: 'sonnet' },
    'live-budget': { type: 'string', default: '2' },
    'live-timeout-minutes': { type: 'string', default: '30' },
    // What all agents of one iteration may spend together before a person is asked. --live-budget is per agent run.
    'iteration-budget': { type: 'string', default: '10' },
  },
});

const iterationBudgetUsd = Number(values['iteration-budget']);
if (!(iterationBudgetUsd > 0)) {
  console.error('--iteration-budget must be a positive number');
  process.exit(2);
}

const roles = ['owner', 'approver', 'operator', 'viewer'] as const;
const role = roles.find((r) => r === values.role);
if (!role) {
  console.error(`--role must be one of: ${roles.join(', ')}`);
  process.exit(2);
}
const uiDir = join(root, 'ui', 'dist');
if (!existsSync(join(uiDir, 'index.html'))) {
  console.error('The UI has not been built. Run: pnpm --filter @agentic-sdlc/ui build');
  process.exit(20);
}

const dataDir = resolve(values['data-dir']);
const gitlab = gitlabTokens();

let live: LiveService | null = null;
if (values.live) {
  const budgetUsd = Number(values['live-budget']);
  const minutes = Number(values['live-timeout-minutes']);
  if (!(budgetUsd > 0) || !(minutes > 0)) {
    console.error('--live-budget and --live-timeout-minutes must be positive numbers');
    process.exit(2);
  }
  const specify = join(root, 'runtime', 'tools', 'spec-kit-1.5.1', process.platform === 'win32' ? 'Scripts/specify.exe' : 'bin/specify');
  try {
    await assertSpecKitVersion(async () => (await promisify(execFile)(specify, ['--version'], { env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })).stdout);
  } catch (e) {
    console.error(`Live mode needs the pinned Spec Kit at ${specify}\n${e instanceof Error ? e.message : String(e)}`);
    process.exit(20);
  }
  live = createLiveService({
    dataDir, guidelinesDir: join(root, 'guidelines'),
    agent: claudeAgent({ model: values['live-model'], budgetUsd, timeoutMs: minutes * 60_000 }),
    specKitInit: initSpecKit(specify),
    tokenFor: (origin) => gitlab.tokenFor(origin),
  });
}

let engine: Engine;
try {
  engine = openEngine({ dataDir, iterationBudgetUsd, ...(live ? { agentDefaults: { model: values['live-model'], call_budget_usd: Number(values['live-budget']), call_timeout_minutes: Number(values['live-timeout-minutes']) } } : {}), phaseDelayMs: Number(values['phase-delay']), gitlab, oracleCheck: oracleCheckFor({ dataDir, connect: oracleConnection() }), readTables: (_workspaceId, profile) => oracleTables()(profile), claimWriter: releaseClaim({ dataDir, tokenFor: (origin) => gitlab.tokenFor(origin), repositories: (id) => engine.gitlab.repositories(id) }), ...(live ? { liveRunner: live.runner, portable: live.portable, changes: live.changes, manualFix: live.manualFix, buildSetup: live.buildSetup } : {}) });
  live?.attach(engine);
} catch (e) {
  if (e instanceof EngineError && e.code === 'locked') {
    console.error(`Agentic SDLC is already running for ${dataDir}. Stop that instance first.`);
    process.exit(20);
  }
  throw e;
}

const auth = createAuth();
let port = Number(values.port);
const lock = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8')) as { verified_in_m0: Record<string, string> };
const app = buildServer({ engine, auth, port: () => port, uiDir, toolchain: lock.verified_in_m0, ...(live ? { agentProblem: () => claudeProblem() } : {}) });
await app.listen({ host: '127.0.0.1', port });
const address = app.server.address();
if (typeof address === 'object' && address) port = address.port;

const actor = { id: userInfo().username, role };
const url = `http://127.0.0.1:${port}/#token=${auth.issueLaunchToken(actor)}`;
// Lets the CLI find and authenticate to this instance. Removed on shutdown; the token dies with the process.
const serverFile = join(dataDir, 'server.json');
writeFileSync(serverFile, JSON.stringify({ port, pid: process.pid, token: auth.issueBearerToken(actor) }), { mode: 0o600 });

console.log(`Agentic SDLC is running. Open this link (it works once):\n\n  ${url}\n\nPress Ctrl+C to stop.`);
if (!values['no-open']) {
  const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] as const
    : process.platform === 'darwin' ? ['open', [url]] as const
    : ['xdg-open', [url]] as const;
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => console.log('Could not open a browser. Use the link above.')).unref();
}

let stopping = false;
async function schedule(): Promise<void> {
  while (!stopping) {
    let worked = false;
    try {
      worked = await engine.step();
    } catch (e) {
      console.error('scheduler:', e);
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (!worked) await new Promise((r) => setTimeout(r, 250));
  }
}
const slots = Number(values['max-iterations']);
if (!Number.isInteger(slots) || slots < 1) {
  console.error('--max-iterations must be a whole number of 1 or more');
  process.exit(2);
}
for (let slot = 0; slot < slots; slot++) void schedule();

// Releases wait on GitLab, so they are polled, on their own loop: a slow pipeline must not hold up iterations.
async function pollReleases(): Promise<void> {
  const every = Number(values['release-poll-seconds']) * 1000;
  while (!stopping) {
    let changed = false;
    try {
      changed = await engine.releases.tick();
    } catch (e) {
      if (!stopping) console.error('releases:', e);
    }
    await new Promise((r) => setTimeout(r, changed ? 250 : every));
  }
}
void pollReleases();

async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await app.close();
  engine.close();
  rmSync(serverFile, { force: true });
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

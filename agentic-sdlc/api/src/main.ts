#!/usr/bin/env node
/** Starts Mission Control: engine, scheduler, API and the built UI, on loopback only. */
import { spawn } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { EngineError, openEngine, type Engine } from '@agentic-sdlc/engine';
import { createAuth } from './auth.ts';
import { gitlabTokens } from './credentials.ts';
import { buildServer } from './server.ts';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const { values } = parseArgs({
  options: {
    'data-dir': { type: 'string', default: join(root, 'runtime', 'mission-control') },
    port: { type: 'string', default: '4317' },
    role: { type: 'string', default: 'owner' },
    'phase-delay': { type: 'string', default: '1200' },
    'no-open': { type: 'boolean', default: false },
  },
});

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
let engine: Engine;
try {
  engine = openEngine({ dataDir, phaseDelayMs: Number(values['phase-delay']), gitlab: gitlabTokens() });
} catch (e) {
  if (e instanceof EngineError && e.code === 'locked') {
    console.error(`Mission Control is already running for ${dataDir}. Stop that instance first.`);
    process.exit(20);
  }
  throw e;
}

const auth = createAuth();
let port = Number(values.port);
const app = buildServer({ engine, auth, port: () => port, uiDir });
await app.listen({ host: '127.0.0.1', port });
const address = app.server.address();
if (typeof address === 'object' && address) port = address.port;

const actor = { id: userInfo().username, role };
const url = `http://127.0.0.1:${port}/#token=${auth.issueLaunchToken(actor)}`;
// Lets the CLI find and authenticate to this instance. Removed on shutdown; the token dies with the process.
const serverFile = join(dataDir, 'server.json');
writeFileSync(serverFile, JSON.stringify({ port, pid: process.pid, token: auth.issueBearerToken(actor) }), { mode: 0o600 });

console.log(`Mission Control is running. Open this link (it works once):\n\n  ${url}\n\nPress Ctrl+C to stop.`);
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
void schedule();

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

/**
 * Mission Control for the M5 browser test: the real engine, API, built UI and handoff over a real git
 * remote, with a scripted phase runner. The requirements phase uses three agents at $0.60 each, and
 * the iteration may spend $1 before a person is asked.
 * usage: node e2e-handoff-service.ts <dataDir> <remote>
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openEngine, portability, type PhaseRunner } from '@agentic-sdlc/engine';
import { createAuth } from '../../src/auth.ts';
import { buildServer } from '../../src/server.ts';

const [dataDir, remote] = process.argv.slice(2);
if (!dataDir || !remote) throw new Error('usage: node e2e-handoff-service.ts <dataDir> <remote>');
mkdirSync(dataDir, { recursive: true });

const liveRunner: PhaseRunner = {
  run: async (ctx) => {
    const labels = ctx.phase === 'requirements' ? ['product analyst', 'domain reviewer', 'risk reviewer'] : [];
    for (const label of labels) {
      await ctx.agents?.track(label, async (onCost) => {
        await new Promise((r) => setTimeout(r, 40));
        onCost(0.6);
      });
    }
    return { content: `# ${ctx.phase}\n\nScripted output for the browser test.\n`, ...(ctx.phase === 'specify' ? { questions: [] } : {}) };
  },
};

const portable = portability({
  dataDir,
  configFor: () => ({ repositories: { frontend: { remote, base: 'main', checks: [] } } }),
  envFor: () => Promise.resolve({}),
});
const engine = openEngine({ dataDir, liveRunner, portable, iterationBudgetUsd: 1 });
const auth = createAuth();
let port = 0;
const app = buildServer({ engine, auth, port: () => port, uiDir: fileURLToPath(new URL('../../../ui/dist', import.meta.url)) });
await app.listen({ host: '127.0.0.1', port: 0 });
const address = app.server.address();
if (typeof address === 'object' && address) port = address.port;
console.log(JSON.stringify({ url: `http://127.0.0.1:${port}/#token=${auth.issueLaunchToken({ id: 'tester', role: 'owner' })}`, platform: process.platform }));

for (;;) {
  if (!(await engine.step())) await new Promise((r) => setTimeout(r, 100));
}

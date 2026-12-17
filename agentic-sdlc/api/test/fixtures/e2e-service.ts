/**
 * Mission Control for the M2 browser tests: the real engine, API and built UI, with an in-memory
 * GitLab behind it and a throwaway copy of the guidelines that the test is allowed to edit.
 * usage: node e2e-service.ts <dataDir> <guidelinesDir>
 */
import { fileURLToPath } from 'node:url';
import { openEngine } from '@agentic-sdlc/engine';
import { startFakeGitLab } from '../../../engine/test/fixtures/fake-gitlab.ts';
import { createAuth } from '../../src/auth.ts';
import { buildServer } from '../../src/server.ts';

const [dataDir, guidelinesDir] = process.argv.slice(2);
if (!dataDir || !guidelinesDir) throw new Error('usage: node e2e-service.ts <dataDir> <guidelinesDir>');

const gitlab = await startFakeGitLab();
gitlab.addGroup('acme');
const engine = openEngine({
  dataDir, guidelinesDir, phaseDelayMs: 40,
  gitlab: {
    tokenFor: (origin) => Promise.resolve(origin === gitlab.url ? gitlab.token : null),
    pushMaster: (remote) => {
      gitlab.projects.get(new URL(remote).pathname.slice(1).replace(/\.git$/, ''))?.branches.set('master', '1'.repeat(40));
      return Promise.resolve();
    },
  },
});
const auth = createAuth();
let port = 0;
const app = buildServer({ engine, auth, port: () => port, uiDir: fileURLToPath(new URL('../../../ui/dist', import.meta.url)) });
await app.listen({ host: '127.0.0.1', port: 0 });
const address = app.server.address();
if (typeof address === 'object' && address) port = address.port;
console.log(JSON.stringify({ url: `http://127.0.0.1:${port}/#token=${auth.issueLaunchToken({ id: 'tester', role: 'owner' })}`, gitlab: gitlab.url }));

for (;;) {
  if (!(await engine.step())) await new Promise((r) => setTimeout(r, 100));
}

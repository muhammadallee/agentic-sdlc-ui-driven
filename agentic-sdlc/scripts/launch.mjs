#!/usr/bin/env node
// Portable launcher for Mission Control. Builds the UI if needed, then starts the control service.
// Extra arguments go to api/src/main.ts (for example --port 5000 or --no-open).
//   --check   start on a throwaway data directory, sign in once, print the result as JSON and exit
import { execSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(join(root, 'ui', 'dist', 'index.html'))) {
  console.log('Building the Mission Control UI (first run only)...');
  execSync('pnpm --filter @agentic-sdlc/ui build', { cwd: root, stdio: 'inherit' });
}

const main = join(root, 'api', 'src', 'main.ts');
const args = process.argv.slice(2);
if (!args.includes('--check')) {
  const child = spawn(process.execPath, [main, ...args], { stdio: 'inherit' });
  // Ctrl+C reaches the child too; wait for it to shut down cleanly.
  process.on('SIGINT', () => {});
  child.on('exit', (code) => process.exit(code ?? 1));
} else {
  const dataDir = mkdtempSync(join(tmpdir(), 'agentic-launch-'));
  const child = spawn(process.execPath, [main, '--no-open', '--port', '0', '--data-dir', dataDir], { stdio: ['ignore', 'pipe', 'inherit'] });
  const finish = (result) => {
    child.once('exit', () => {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      console.log(JSON.stringify(result));
      process.exit(result.ok ? 0 : 1);
    });
    child.kill();
  };
  const timer = setTimeout(() => finish({ ok: false, error: 'no launch link within 30s' }), 30_000);
  let out = '';
  child.stdout.on('data', async (chunk) => {
    out += chunk;
    const match = out.match(/http:\/\/(127\.0\.0\.1):(\d+)\/#token=([\w-]+)/);
    if (!match) return;
    out = '';
    clearTimeout(timer);
    const [, host, port, token] = match;
    const origin = `http://${host}:${port}`;
    try {
      const page = await fetch(`${origin}/`);
      const session = await fetch(`${origin}/api/v1/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ token }) });
      finish({ ok: page.ok && session.ok, host });
    } catch (e) {
      finish({ ok: false, error: String(e) });
    }
  });
}

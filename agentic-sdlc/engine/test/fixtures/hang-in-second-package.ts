// Runs two work packages side by side: WP-001 finishes, WP-002 writes a file and then hangs until it is killed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { plan, runImplementation } from './two-packages.ts';

const [tmp, remote] = process.argv.slice(2);
if (!tmp || !remote) throw new Error('usage: hang-in-second-package.ts <tmp> <remote>');
await runImplementation(tmp, remote, plan, (request) => {
  const second = request.prompt.includes('Implement work package WP-002:');
  const file = join(request.cwd, 'src', second ? 'wp-002' : 'wp-001', 'index.ts');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, second ? 'export const half =' : 'export const whole = 1;\n');
  if (!second) return Promise.resolve(undefined as never);
  process.stdout.write('SECOND_IS_WORKING\n');
  return new Promise<never>(() => setInterval(() => {}, 1000));
});

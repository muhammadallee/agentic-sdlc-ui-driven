/** Writes agentic-sdlc/schemas/*.v1.schema.json from the Zod contracts. `--check` fails on drift instead. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { exportedSchemas } from '../src/contracts/index.ts';

const dir = fileURLToPath(new URL('../../schemas/', import.meta.url));
const check = process.argv.includes('--check');
const drifted: string[] = [];
if (!check) mkdirSync(dir, { recursive: true });

for (const [name, schema] of Object.entries(exportedSchemas)) {
  const file = `${dir}${name}.v1.schema.json`;
  const text = JSON.stringify(z.toJSONSchema(schema, { io: 'input' }), null, 2) + '\n';
  if (!check) writeFileSync(file, text);
  else if (!existsSync(file) || readFileSync(file, 'utf8') !== text) drifted.push(name);
}

if (drifted.length > 0) {
  console.error(`Schema drift in: ${drifted.join(', ')}. Run: pnpm schemas:export`);
  process.exit(1);
}
console.log(`${Object.keys(exportedSchemas).length} schemas ${check ? 'up to date' : 'written'}`);

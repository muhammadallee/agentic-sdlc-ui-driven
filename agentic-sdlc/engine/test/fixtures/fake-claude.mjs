// Stands in for the `claude` executable in tests. Behaviour comes from FAKE_CLAUDE (JSON):
//   { structured, subtype, cost, hangMs, exitCode, isError, resultText, files: {path: content}, dump: path }
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const config = JSON.parse(process.env.FAKE_CLAUDE ?? '{}');
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
if (config.dump) writeFileSync(config.dump, JSON.stringify({ argv: process.argv.slice(2), prompt, cwd: process.cwd(), env: Object.keys(process.env) }));
for (const [path, content] of Object.entries(config.files ?? {})) {
  mkdirSync(dirname(join(process.cwd(), path)), { recursive: true });
  writeFileSync(join(process.cwd(), path), content);
}
if (config.stderr) process.stderr.write(config.stderr);
const say = (event) => process.stdout.write(JSON.stringify(event) + '\n');
say({ type: 'system', subtype: 'init', claude_code_version: '2.1.351' });
if (config.hangMs) await new Promise((r) => setTimeout(r, config.hangMs));
if (config.subtype !== 'none') {
  say({
    type: 'result', subtype: config.subtype ?? 'success', is_error: config.isError ?? (config.subtype ?? 'success') !== 'success',
    ...(config.resultText === undefined ? {} : { result: config.resultText }),
    total_cost_usd: config.cost ?? 0.01, duration_ms: 5,
    ...(config.structured === undefined ? {} : { structured_output: config.structured }),
  });
}
process.exitCode = config.exitCode ?? 0;

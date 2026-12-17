#!/usr/bin/env node
// S5: path safety, atomic writes, launchers, git link behaviour, line endings, OS credential store.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const evidenceDir = join(root, 'docs/m0/evidence');
mkdirSync(evidenceDir, { recursive: true });
const win = process.platform === 'win32';

const checks = [];
function check(name, fn) {
  try {
    const detail = fn();
    checks.push({ name, pass: true, detail });
  } catch (e) {
    checks.push({ name, pass: false, detail: String(e.stderr || e.stdout || e).slice(0, 700) });
  }
  const c = checks.at(-1);
  console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${name} :: ${JSON.stringify(c.detail)}`);
}
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, encoding: 'utf8', timeout: 120_000 }).trim();
const launched = (out) => {
  const r = JSON.parse(out.split(/\r?\n/).at(-1));
  if (!r.ok || r.host !== '127.0.0.1') throw new Error(out);
  return r;
};

check('path containment and atomic write tests', () => {
  const vitest = join(root, 'engine/node_modules/vitest/vitest.mjs');
  run(process.execPath, [vitest, 'run', 'test/platform.test.ts', '--reporter=dot'], join(root, 'engine'));
  return 'engine/test/platform.test.ts passed';
});

check('launcher: node', () => launched(run(process.execPath, ['scripts/launch.mjs', '--check'])));
if (win) {
  check('launcher: cmd.exe', () => launched(run('cmd', ['/c', join(root, 'scripts', 'mission-control.cmd'), '--check'])));
  check('launcher: PowerShell 7', () => launched(run('pwsh', ['-NoProfile', '-File', join(root, 'scripts', 'mission-control.ps1'), '--check'])));
}
const sh = win ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/sh';
check(`launcher: ${win ? 'Git Bash' : 'sh'}`, () => launched(run(sh, ['scripts/mission-control.sh', '--check'])));

check('line endings pinned by .gitattributes', () => {
  const out = run('git', ['check-attr', 'eol', '--', 'scripts/mission-control.sh', 'scripts/mission-control.cmd', 'scripts/mission-control.ps1']);
  for (const [file, eol] of [['sh', 'lf'], ['cmd', 'crlf'], ['ps1', 'crlf']]) {
    if (!out.includes(`mission-control.${file}: eol: ${eol}`)) throw new Error(out);
  }
  return out.split(/\r?\n/);
});

const tmp = mkdtempSync(join(tmpdir(), 'agentic-s5-'));
try {
  check('file symlink support (observation, not a requirement)', () => {
    writeFileSync(join(tmp, 'target.txt'), 'x');
    let fileSymlink = 'supported';
    try { symlinkSync(join(tmp, 'target.txt'), join(tmp, 'link.txt'), 'file'); } catch (e) { fileSymlink = `unsupported (${e.code})`; }
    run('git', ['init', '-q', tmp]);
    let coreSymlinks = 'unset (git default)';
    try { coreSymlinks = run('git', ['-C', tmp, 'config', '--get', 'core.symlinks']); } catch { /* unset */ }
    return { fileSymlink, coreSymlinks };
  });

  check('OS credential store round-trip via @napi-rs/keyring', () => {
    writeFileSync(join(tmp, 'package.json'), JSON.stringify({ private: true }));
    const npmArgs = ['i', '--no-audit', '--no-fund', '--loglevel=error', '@napi-rs/keyring@2.1.3'];
    if (win) run('cmd', ['/c', 'npm', ...npmArgs], tmp); else run('npm', npmArgs, tmp);
    const probe = join(tmp, 'probe.mjs');
    writeFileSync(probe, `
      import { Entry } from '@napi-rs/keyring';
      const e = new Entry('agentic-sdlc-m0-probe', process.argv[2]);
      const secret = 'probe-' + process.argv[2];
      e.setPassword(secret);
      let ok = false;
      try { ok = e.getPassword() === secret; } finally { e.deletePassword(); }
      let gone = false;
      try { gone = e.getPassword() == null; } catch { gone = true; }
      console.log(JSON.stringify({ roundTrip: ok, deleted: gone }));
    `);
    const r = JSON.parse(run(process.execPath, [probe, randomUUID()], tmp));
    if (!r.roundTrip || !r.deleted) throw new Error(JSON.stringify(r));
    return r;
  });
} finally {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

const evidence = { spike: 'S5', ranAt: new Date().toISOString(), platform: `${process.platform}-${process.arch}`, node: process.version, checks };
writeFileSync(join(evidenceDir, `s5-platform-${process.platform}.json`), JSON.stringify(evidence, null, 2) + '\n');
console.log(`\n${checks.filter((c) => c.pass).length}/${checks.length} checks passed`);
process.exitCode = checks.every((c) => c.pass) ? 0 : 1;

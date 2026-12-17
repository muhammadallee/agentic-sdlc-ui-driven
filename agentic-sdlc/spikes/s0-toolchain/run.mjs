#!/usr/bin/env node
// S0: records installed tool versions and empirically tests the two open pins:
// TypeScript major (against typescript-eslint + vitest) and the SQLite library.
// Installs go to the OS temp directory and are removed afterwards.
import { execSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceDir = join(here, '../../docs/m0/evidence');
mkdirSync(evidenceDir, { recursive: true });

function run(cmd, cwd) {
  try {
    const out = execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000 });
    return { ok: true, out: out.trim() };
  } catch (e) {
    return { ok: false, out: `${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim() };
  }
}
const firstLine = (cmd) => run(cmd).out.split(/\r?\n/).find(Boolean) ?? 'unavailable';

const inventory = {
  node: process.version,
  pnpm: firstLine('pnpm --version'),
  npm: firstLine('npm --version'),
  git: firstLine('git --version'),
  claudeCode: firstLine('claude --version'),
  specKit: firstLine('specify --version'),
  java: firstLine('java -version 2>&1'),
  docker: firstLine('docker --version'),
};

const scratch = mkdtempSync(join(tmpdir(), 'agentic-s0-'));
const results = { typescript: [], sqlite: [] };
try {
  for (const ts of ['7.0.2', '6.0.3']) {
    const dir = join(scratch, `ts-${ts}`);
    mkdirSync(dir);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', private: true }));
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, module: 'nodenext', target: 'es2022', skipLibCheck: true, types: [] },
      include: ['a.ts'],
    }));
    writeFileSync(join(dir, 'a.ts'), 'export const add = (a: number, b: number): number => a + b;\n');
    writeFileSync(join(dir, 'eslint.config.js'),
      "import tseslint from 'typescript-eslint';\nexport default tseslint.config(...tseslint.configs.recommended);\n");
    const install = run(`npm i --no-audit --no-fund --loglevel=error typescript@${ts} typescript-eslint@8.76.0 eslint@10.17.0`, dir);
    const row = { version: ts, install: install.ok, typecheck: null, lint: null, detail: '' };
    if (install.ok) {
      const tc = run('npx --no-install tsc -p .', dir);
      const lint = run('npx --no-install eslint a.ts', dir);
      row.typecheck = tc.ok;
      row.lint = lint.ok;
      row.detail = [tc.ok ? '' : tc.out, lint.ok ? '' : lint.out].join('\n').trim().slice(0, 900);
    } else {
      row.detail = install.out.slice(0, 900);
    }
    results.typescript.push(row);
    rmSync(dir, { recursive: true, force: true });
  }

  // node:sqlite needs no install.
  const nodeSqlite = run(`node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(':memory:');d.exec('create table t(a)');console.log(d.prepare('select sqlite_version() v').get().v)"`);
  results.sqlite.push({ library: 'node:sqlite', works: nodeSqlite.ok, sqliteVersion: nodeSqlite.out, stability: 'experimental on Node 22' });

  const dir = join(scratch, 'bsq');
  mkdirSync(dir);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ private: true }));
  const t0 = Date.now();
  const inst = run('npm i --no-audit --no-fund --loglevel=error better-sqlite3@13.2.0', dir);
  const use = inst.ok
    ? run(`node -e "const D=require('better-sqlite3');const d=new D(':memory:');console.log(d.prepare('select sqlite_version() v').get().v)"`, dir)
    : inst;
  results.sqlite.push({ library: 'better-sqlite3@13.2.0', works: use.ok, sqliteVersion: use.out.slice(0, 600), installMs: Date.now() - t0 });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

const evidence = { spike: 'S0', ranAt: new Date().toISOString(), platform: `${process.platform}-${process.arch}`, inventory, results };
writeFileSync(join(evidenceDir, 's0-toolchain.json'), JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify(evidence, null, 2));

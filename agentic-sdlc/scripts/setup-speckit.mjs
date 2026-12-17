#!/usr/bin/env node
// Installs the Spec Kit version pinned in toolchain.lock.json into runtime/ (git-ignored).
// Leaves any global `specify` alone. Needs uv and git on PATH.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pins = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8')).verified_in_m0;
const version = pins['spec-kit'];
const venv = join(root, 'runtime', 'tools', `spec-kit-${version}`);
const win = process.platform === 'win32';
const python = join(venv, win ? 'Scripts/python.exe' : 'bin/python');
const bin = join(venv, win ? 'Scripts/specify.exe' : 'bin/specify');
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });

if (!existsSync(python)) run('uv', ['venv', '-q', venv]);
if (!existsSync(bin)) run('uv', ['pip', 'install', '-q', '--python', python, `specify-cli @ ${pins['spec-kit-source']}`]);

const out = execFileSync(bin, ['--version'], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
if (!out.includes(version)) {
  console.error(`expected Spec Kit ${version}, got: ${out.trim()}`);
  process.exit(1);
}
console.log(bin);

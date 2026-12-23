#!/usr/bin/env node
// Stores the password of a database schema in this computer's credential store, for the Oracle test.
//   node scripts/oracle-password.mjs links-test            (asks for the password; input is hidden)
//   node scripts/oracle-password.mjs links-test --delete
// The name is what follows os-keychain: in the workspace's database form.
import { createRequire } from 'node:module';
import { readHidden } from './hidden-input.mjs';

const { Entry } = createRequire(new URL('../api/package.json', import.meta.url))('@napi-rs/keyring');
const [given = '', ...flags] = process.argv.slice(2);
const name = given.replace(/^os-keychain:/, '');
if (!/^[\w./-]+$/.test(name) || flags.some((f) => f !== '--delete')) {
  console.error('usage: node scripts/oracle-password.mjs <name> [--delete]');
  process.exit(2);
}
const entry = new Entry(process.env.AGENTIC_SDLC_KEYRING_SERVICE || 'agentic-sdlc', `oracle:${name}`);
if (flags.includes('--delete')) {
  entry.deletePassword();
  console.log(`Removed the password for ${name}.`);
  process.exit(0);
}
const password = await readHidden(`Password for ${name} (input is hidden): `).catch(() => process.exit(130));
if (!password) {
  console.error('No password was entered. Nothing was stored.');
  process.exit(2);
}
entry.setPassword(password);
console.log(`Stored. In the workspace's database form, enter os-keychain:${name}`);

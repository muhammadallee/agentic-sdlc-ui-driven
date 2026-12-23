#!/usr/bin/env node
// Stores a GitLab access token in this computer's credential store, for Agentic SDLC to use.
//   node scripts/gitlab-token.mjs https://gitlab.example.com            (asks for the token; input is hidden)
//   node scripts/gitlab-token.mjs https://gitlab.example.com --release  (the separate token that tags and publishes)
//   node scripts/gitlab-token.mjs https://gitlab.example.com [--release] --delete
import { createRequire } from 'node:module';
import { readHidden } from './hidden-input.mjs';

const { Entry } = createRequire(new URL('../api/package.json', import.meta.url))('@napi-rs/keyring');
const [origin, ...flags] = process.argv.slice(2);
const release = flags.includes('--release');
const remove = flags.includes('--delete');
let valid = false;
try {
  valid = new URL(origin).origin === origin;
} catch { /* reported below */ }
if (!valid || flags.some((f) => f !== '--delete' && f !== '--release')) {
  console.error('usage: node scripts/gitlab-token.mjs <https://gitlab-host[:port]> [--release] [--delete]');
  process.exit(2);
}

const entry = new Entry(process.env.AGENTIC_SDLC_KEYRING_SERVICE || 'agentic-sdlc', `${release ? 'gitlab-release' : 'gitlab'}:${origin}`);
if (remove) {
  entry.deletePassword();
  console.log(`Removed the token for ${origin}.`);
  process.exit(0);
}

const token = (await readHidden(`Token for ${origin} (input is hidden): `).catch(() => process.exit(130))).trim();
if (!token) {
  console.error('No token was entered. Nothing was stored.');
  process.exit(2);
}
entry.setPassword(token);
console.log(`Stored. Agentic SDLC will use this token for ${origin}.`);

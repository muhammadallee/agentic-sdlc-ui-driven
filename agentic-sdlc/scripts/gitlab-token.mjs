#!/usr/bin/env node
// Stores a GitLab access token in this computer's credential store, for Mission Control to use.
//   node scripts/gitlab-token.mjs https://gitlab.example.com            (asks for the token; input is hidden)
//   node scripts/gitlab-token.mjs https://gitlab.example.com --release  (the separate token that tags and publishes)
//   node scripts/gitlab-token.mjs https://gitlab.example.com [--release] --delete
import { createRequire } from 'node:module';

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

function readHidden() {
  return new Promise((resolve, reject) => {
    const { stdin } = process;
    let value = '';
    if (stdin.isTTY) {
      process.stdout.write(`Token for ${origin} (input is hidden): `);
      stdin.setRawMode(true);
    }
    stdin.setEncoding('utf8');
    const finish = () => {
      if (stdin.isTTY) {
        stdin.setRawMode(false);
        process.stdout.write('\n');
      }
      stdin.pause();
      resolve(value.trim());
    };
    stdin.on('data', (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          if (stdin.isTTY) stdin.setRawMode(false);
          return reject(new Error('canceled'));
        }
        if (ch === '\r' || ch === '\n') return finish();
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    });
    stdin.on('end', finish);
  });
}

const token = await readHidden().catch(() => process.exit(130));
if (!token) {
  console.error('No token was entered. Nothing was stored.');
  process.exit(2);
}
entry.setPassword(token);
console.log(`Stored. Mission Control will use this token for ${origin}.`);

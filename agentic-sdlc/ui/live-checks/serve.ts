import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { test as base } from '@playwright/test';

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

export function folder(exercise: 1 | 2): string {
  const found = process.env[`EXERCISE_${exercise}`];
  if (!found || !existsSync(join(found, 'index.html'))) throw new Error(`EXERCISE_${exercise} has to name the folder with the built files of exercise ${exercise}, the one with index.html in it.`);
  return resolve(found);
}

/** One address for the length of a test. What is served there can be exchanged, as an update does. */
export const test = base.extend<{ site: { url: string; serve: (root: string) => void } }>({
  site: async ({}, use) => { // eslint-disable-line no-empty-pattern
    let root = '';
    const server = createServer((req, res) => {
      const path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname));
      const wanted = join(root, path);
      const inside = wanted.startsWith(root + sep) && existsSync(wanted) && statSync(wanted).isFile();
      const file = inside ? wanted : join(root, 'index.html');
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      createReadStream(file).pipe(res);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    await use({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, serve: (next) => { root = next; } });
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  },
});

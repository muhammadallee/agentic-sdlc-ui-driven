/**
 * Shows the built page of an iteration under review, on this computer only.
 *
 * The page is code that agents wrote and nobody has approved. Cookies do not know about ports, so a page on another
 * port of 127.0.0.1 would receive the session of the control panel. Each version therefore has a host name of its own,
 * which also keeps what it stores away from every other version. Browsers send names under `.localhost` to this computer.
 */
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { keptPage } from './keep.ts';

const IDLE_MS = 30 * 60_000;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf',
};
/** It may run its own code and talk to nobody but itself. */
const POLICY = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

export interface PreviewServer {
  /** Starts serving a kept page, and returns its address. */
  open(iterationId: string, commit: string): Promise<string>;
  close(): Promise<void>;
}

interface Options {
  dataDir: string;
  /** The commit of the page a person is deciding on now, or null when no review of it is open. */
  currentCommit: (iterationId: string) => string | null;
  now?: () => number;
}

export function previewServer({ dataDir, currentCommit, now = Date.now }: Options): PreviewServer {
  const pages = new Map<string, { iterationId: string; commit: string; used: number }>();
  let starting: Promise<{ server: Server; port: number }> | null = null;
  let port = 0;

  function say(res: ServerResponse, status: number, message: string): void {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Preview</title><body style="font:16px/1.5 system-ui;margin:3rem;max-width:36rem"><p>${message}</p></body></html>`);
  }

  function answer(req: IncomingMessage, res: ServerResponse): void {
    res.setHeader('content-security-policy', POLICY);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cross-origin-opener-policy', 'same-origin');
    res.setHeader('cache-control', 'no-store');
    const page = [...pages].find(([label]) => req.headers.host === `${label}.localhost:${port}`)?.[1];
    if (!page || currentCommit(page.iterationId) !== page.commit) return say(res, 410, 'This version is no longer under review. Open the page again from its review.');
    if (now() - page.used > IDLE_MS) return say(res, 410, 'This preview was closed after 30 minutes without use. Open it again from the review.');
    page.used = now();
    if (req.method !== 'GET' && req.method !== 'HEAD') return say(res, 405, 'The preview has no backend, so nothing can be sent to it.');
    // A service worker would go on answering for the page after the preview has ended.
    if (req.headers['service-worker']) return say(res, 403, 'A preview cannot install a service worker.');

    let path: string;
    try { path = decodeURIComponent((req.url ?? '/').split(/[?#]/, 1)[0] ?? '/'); } catch { return say(res, 400, 'This address is not valid.'); }
    const parts = path.split('/').filter(Boolean);
    if (parts.some((p) => p === '.' || p === '..' || /[\\:\0]/.test(p))) return say(res, 400, 'This address is not valid.');
    const root = keptPage(dataDir, page.iterationId, page.commit);
    const file = (...at: string[]) => { const full = join(root, ...at); return lstatSync(full, { throwIfNoEntry: false })?.isFile() ? full : null; };
    // The page decides itself what an address inside it shows, so a person who reloads there gets the page.
    const wanted = file(...parts) ?? file(...parts, 'index.html') ?? (extname(path) === '' && (req.headers.accept ?? '').includes('text/html') ? file('index.html') : null);
    if (!wanted) return say(res, 404, 'The preview has no such file.');
    res.writeHead(200, { 'content-type': TYPES[extname(wanted).toLowerCase()] ?? 'application/octet-stream' });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(wanted).on('error', () => res.destroy()).pipe(res);
  }

  function start(): Promise<{ server: Server; port: number }> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        try { answer(req, res); } catch { if (res.headersSent) res.destroy(); else say(res, 500, 'The preview could not be shown.'); }
      });
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const at = server.address();
        port = typeof at === 'object' && at ? at.port : 0;
        // It must not keep the service alive once everything else has stopped.
        server.unref();
        resolve({ server, port });
      });
    });
  }

  return {
    async open(iterationId, commit) {
      starting ??= start().catch((e: unknown) => { starting = null; throw e; });
      const { port: at } = await starting;
      const label = `preview-${createHash('sha256').update(`${iterationId}:${commit}`).digest('hex').slice(0, 12)}`;
      for (const [other, page] of pages) if (page.iterationId === iterationId && page.commit !== commit) pages.delete(other);
      pages.set(label, { iterationId, commit, used: now() });
      return `http://${label}.localhost:${at}/`;
    },
    async close() {
      pages.clear();
      const running = starting;
      starting = null;
      if (!running) return;
      const { server } = await running;
      await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
    },
  };
}

/** The built page a person can open before approving: what is kept of it, and the small server it comes from. */
import { request } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { builtBefore, dropPreviews, keepBuilt, keptPage } from '../src/preview/keep.ts';
import { previewServer, type PreviewServer } from '../src/preview/server.ts';

const COMMIT = 'a'.repeat(40);
const NEXT = 'b'.repeat(40);
let tmp: string;
let dataDir: string;
let checkout: string;

function files(root: string, contents: Record<string, string>) {
  for (const [path, content] of Object.entries(contents)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-preview-'));
  dataDir = join(tmp, 'data');
  checkout = join(tmp, 'checkout');
  mkdirSync(checkout);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('keeping the built page', () => {
  it('copies what the build wrote, for one commit, and lets go of the page before it', () => {
    files(checkout, { 'dist/index.html': 'one', 'dist/assets/app.js': 'x', 'src/secret.ts': 'source' });
    expect(keepBuilt(dataDir, 'I-0001', COMMIT, checkout)).toBeNull();
    const kept = keptPage(dataDir, 'I-0001', COMMIT);
    expect(existsSync(join(kept, 'assets/app.js'))).toBe(true);
    expect(existsSync(join(kept, 'src'))).toBe(false);
    expect(keepBuilt(dataDir, 'I-0001', NEXT, checkout)).toBeNull();
    expect(existsSync(kept)).toBe(false);
  });
  it('says so when the checks built nothing', () => {
    expect(keepBuilt(dataDir, 'I-0001', COMMIT, checkout)).toContain('do not build it');
    expect(existsSync(keptPage(dataDir, 'I-0001', COMMIT))).toBe(false);
  });
  it('does not take a page that the repository carries for one that was built now', () => {
    files(checkout, { 'dist/index.html': 'old' });
    utimesSync(join(checkout, 'dist/index.html'), 1000, 1000);
    const before = builtBefore(checkout);
    expect(keepBuilt(dataDir, 'I-0001', COMMIT, checkout, before)).toContain('do not build it');
    files(checkout, { 'dist/index.html': 'new' });
    expect(keepBuilt(dataDir, 'I-0001', COMMIT, checkout, before)).toBeNull();
  });
  it('forgets the pages of iterations that are over', () => {
    files(checkout, { 'dist/index.html': 'one' });
    keepBuilt(dataDir, 'I-0001', COMMIT, checkout);
    keepBuilt(dataDir, 'I-0002', COMMIT, checkout);
    dropPreviews(dataDir, (id) => id === 'I-0002');
    expect([existsSync(keptPage(dataDir, 'I-0001', COMMIT)), existsSync(keptPage(dataDir, 'I-0002', COMMIT))]).toEqual([false, true]);
  });
  it('never follows a link out of the checkout', () => {
    files(tmp, { 'outside/private.txt': 'private' });
    files(checkout, { 'dist/index.html': 'one' });
    symlinkSync(join(tmp, 'outside'), join(checkout, 'dist/linked'), 'junction');
    expect(keepBuilt(dataDir, 'I-0001', COMMIT, checkout)).toContain('link');
    expect(existsSync(keptPage(dataDir, 'I-0001', COMMIT))).toBe(false);
  });
  it('refuses names that are no iteration or commit', () => {
    expect(() => keptPage(dataDir, '../x', COMMIT)).toThrow();
    expect(() => keptPage(dataDir, 'I-0001', '../../x')).toThrow();
  });
});

describe('the server of the built page', () => {
  let server: PreviewServer;
  let current: string | null;
  let clock: number;
  beforeEach(() => {
    current = COMMIT;
    clock = 0;
    files(checkout, { 'dist/index.html': '<title>Bookmarks</title>', 'dist/assets/app.js': 'run()' });
    keepBuilt(dataDir, 'I-0001', COMMIT, checkout);
    server = previewServer({ dataDir, currentCommit: () => current, now: () => clock });
  });
  afterEach(() => server.close());

  function get(url: string, options: { host?: string; method?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
    const at = new URL(url);
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: at.port, path: at.pathname, method: options.method ?? 'GET', headers: { host: options.host ?? at.host, ...options.headers } }, (res) => {
        let body = '';
        res.on('data', (c: Buffer) => { body += c.toString(); });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      req.on('error', reject);
      req.end();
    });
  }

  it('has a host name of its own and a page that can only talk to itself', async () => {
    const url = await server.open('I-0001', COMMIT);
    expect(url).toMatch(/^http:\/\/preview-[0-9a-f]{12}\.localhost:\d+\/$/);
    const page = await get(url);
    expect(page).toMatchObject({ status: 200, body: '<title>Bookmarks</title>' });
    expect(page.headers['content-security-policy']).toContain("connect-src 'self'");
    expect(page.headers['content-security-policy']).toContain("form-action 'self'");
    expect(page.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(page.headers['set-cookie']).toBeUndefined();
    expect((await get(`${url}assets/app.js`)).headers['content-type']).toContain('javascript');
  });
  it('answers an address inside the page with the page, and a missing file with an error', async () => {
    const url = await server.open('I-0001', COMMIT);
    expect((await get(`${url}bookmarks/7`, { headers: { accept: 'text/html' } })).body).toContain('Bookmarks');
    expect((await get(`${url}api/bookmarks`, { headers: { accept: 'application/json' } })).status).toBe(404);
    expect((await get(`${url}assets/gone.js`, { headers: { accept: '*/*' } })).status).toBe(404);
  });
  it('serves nothing outside the kept files, to no other host name, and takes no writes', async () => {
    const url = await server.open('I-0001', COMMIT);
    files(dataDir, { 'server.json': 'token' });
    for (const path of ['..%2f..%2f..%2fserver.json', '..%5c..%5c..%5cserver.json', 'assets%00', '%']) expect((await get(url + path)).status, path).toBeGreaterThanOrEqual(400);
    const { port } = new URL(url);
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `evil.example:${port}`]) expect((await get(url, { host })).status, host).toBe(410);
    expect((await get(url, { method: 'POST' })).status).toBe(405);
  });
  it('lets the page install no worker, which would answer after the preview has ended', async () => {
    const url = await server.open('I-0001', COMMIT);
    expect((await get(`${url}assets/app.js`, { headers: { 'service-worker': 'script' } })).status).toBe(403);
  });
  it('ends with a new commit and with the review', async () => {
    const url = await server.open('I-0001', COMMIT);
    current = NEXT;
    expect(await get(url)).toMatchObject({ status: 410, body: expect.stringContaining('This version is no longer under review') as unknown });
    current = null;
    expect((await get(url)).status).toBe(410);
  });
  it('ends after 30 minutes without use, and opens again at the same address', async () => {
    const url = await server.open('I-0001', COMMIT);
    clock += 29 * 60_000;
    expect((await get(url)).status).toBe(200);
    clock += 29 * 60_000;
    expect((await get(url)).status).toBe(200);
    clock += 31 * 60_000;
    expect(await get(url)).toMatchObject({ status: 410, body: expect.stringContaining('30 minutes') as unknown });
    expect(await server.open('I-0001', COMMIT)).toBe(url);
    expect((await get(url)).status).toBe(200);
  });
  it('gives every version its own address, so that none sees what another stored', async () => {
    const url = await server.open('I-0001', COMMIT);
    keepBuilt(dataDir, 'I-0001', NEXT, checkout);
    expect(new URL(await server.open('I-0001', NEXT)).hostname).not.toBe(new URL(url).hostname);
  });
  it('stops with the service', async () => {
    const url = await server.open('I-0001', COMMIT);
    await server.close();
    await expect(get(url)).rejects.toThrow();
  });
});

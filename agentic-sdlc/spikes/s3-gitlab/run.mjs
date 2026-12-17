#!/usr/bin/env node
// S3: GitLab capability probe (REST v4).
//
// Part A always runs: can we tell 401, 403, 404, network failure and a malformed URL apart?
// Part B runs only when both are present, and is BLOCKED otherwise:
//   GITLAB_SPIKE_GROUP_ID  numeric id of a throwaway group
//   a token (scope: api) in the OS credential store, service "agentic-sdlc", account "gitlab-spike"
// Part B creates one project in that group, exercises it, and deletes that project again
// (pass --keep to leave it for inspection). GITLAB_SPIKE_URL defaults to https://gitlab.com.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceDir = join(here, '../../docs/m0/evidence');
mkdirSync(evidenceDir, { recursive: true });

const checks = [];
const record = (name, status, detail) => {
  checks.push({ name, status, detail });
  console.log(`${status.padEnd(7)} ${name} :: ${JSON.stringify(detail)}`);
};

async function classify(url, init = {}) {
  let parsed;
  try { parsed = new URL(url); } catch { return 'malformed_url'; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return 'malformed_url';
  try {
    const res = await fetch(parsed, { ...init, signal: AbortSignal.timeout(15_000) });
    if (res.status === 401) return 'unauthenticated';
    if (res.status === 403) return 'forbidden';
    if (res.status === 404) return 'not_found';
    return res.ok ? 'ok' : `http_${res.status}`;
  } catch {
    return 'network';
  }
}

// --- Part A
const server = createServer((req, res) => { res.writeHead(Number(req.url.slice(1))); res.end(); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const local = `http://127.0.0.1:${server.address().port}`;
const cases = [
  ['200 is ok', `${local}/200`, 'ok'],
  ['401 is unauthenticated', `${local}/401`, 'unauthenticated'],
  ['403 is forbidden', `${local}/403`, 'forbidden'],
  ['404 is not_found', `${local}/404`, 'not_found'],
  ['500 is neither not_found nor ok', `${local}/500`, 'http_500'],
  ['garbage is malformed_url', 'gitlab dot com', 'malformed_url'],
  ['ftp is malformed_url', 'ftp://gitlab.example.com', 'malformed_url'],
];
for (const [name, url, expected] of cases) {
  const got = await classify(url);
  record(`classify: ${name}`, got === expected ? 'PASS' : 'FAIL', { got });
}
server.close();
await new Promise((r) => server.once('close', r));
const refused = await classify(local);
record('classify: refused connection is network', refused === 'network' ? 'PASS' : 'FAIL', { got: refused });
const anon = await classify('https://gitlab.com/api/v4/version');
record('classify: real gitlab.com /version without a token is unauthenticated', anon === 'unauthenticated' ? 'PASS' : 'FAIL', { got: anon });

// --- Part B
const base = (process.env.GITLAB_SPIKE_URL ?? 'https://gitlab.com').replace(/\/+$/, '');
const groupId = process.env.GITLAB_SPIKE_GROUP_ID;

async function readToken() {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-s3-keyring-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
    const npm = ['i', '--no-audit', '--no-fund', '--loglevel=error', '@napi-rs/keyring@2.1.3'];
    if (process.platform === 'win32') execFileSync('cmd', ['/c', 'npm', ...npm], { cwd: dir });
    else execFileSync('npm', npm, { cwd: dir });
    writeFileSync(join(dir, 'entry.mjs'), "export { Entry } from '@napi-rs/keyring';\n");
    const { Entry } = await import(pathToFileURL(join(dir, 'entry.mjs')).href);
    try { return new Entry('agentic-sdlc', 'gitlab-spike').getPassword() ?? null; } catch { return null; }
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* native module may still be loaded on Windows */ }
  }
}

const liveSteps = [
  'create project and find it again by path (same id)',
  'empty master commit, main created from master, main set as default',
  'main and master protected',
  'direct push to main is rejected',
  'protected tag rule v*',
  'merge request lookup-or-create is idempotent',
  'pipeline found by project id + exact SHA + ref + source',
  'job statuses and allow_failure are visible',
  'annotated tag created at an exact SHA',
  'release created for the tag',
  'generic package upload verifies by sha256',
];

const token = groupId ? await readToken() : null;
if (!token) {
  const why = groupId ? 'no token in the OS credential store (service agentic-sdlc, account gitlab-spike)' : 'GITLAB_SPIKE_GROUP_ID is not set';
  for (const s of liveSteps) record(s, 'BLOCKED', why);
} else {
  await live(token);
}

async function live(token) {
  const api = async (method, path, body) => {
    const res = await fetch(`${base}/api/v4${path}`, {
      method,
      headers: { 'PRIVATE-TOKEN': token, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, ok: res.ok, json };
  };
  const must = async (method, path, body) => {
    const r = await api(method, path, body);
    if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} -> ${r.status}`);
    return r.json;
  };
  const step = async (name, fn) => {
    try { record(name, 'PASS', (await fn()) ?? {}); } catch (e) { record(name, 'FAIL', String(e.message ?? e).split(token).join('<token>')); }
  };

  const version = await api('GET', '/version');
  record('server version', version.ok ? 'PASS' : 'FAIL', { version: version.json?.version ?? null });

  const name = `agentic-spike-${randomBytes(4).toString('hex')}`;
  const project = await must('POST', '/projects', { name, path: name, namespace_id: Number(groupId), visibility: 'private' });
  const p = `/projects/${project.id}`;
  const work = mkdtempSync(join(tmpdir(), 'agentic-s3-git-'));
  // The token reaches git through environment config, so it never appears in argv or a remote URL.
  const gitEnv = {
    ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`oauth2:${token}`).toString('base64')}`,
    GIT_CONFIG_KEY_1: 'credential.helper', GIT_CONFIG_VALUE_1: '',
  };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=agentic-spike', '-c', 'user.email=spike@example.invalid', ...args], { cwd: work, env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    await step(liveSteps[0], async () => {
      const found = await must('GET', `/projects/${encodeURIComponent(project.path_with_namespace)}`);
      if (found.id !== project.id) throw new Error('lookup returned a different project');
    });
    git('init', '-q', '-b', 'master');
    git('commit', '-q', '--allow-empty', '-m', 'initialization anchor');
    git('remote', 'add', 'origin', project.http_url_to_repo);
    await step(liveSteps[1], async () => {
      git('push', '-q', 'origin', 'master');
      await must('POST', `${p}/repository/branches?branch=main&ref=master`);
      const updated = await must('PUT', p, { default_branch: 'main' });
      if (updated.default_branch !== 'main') throw new Error(`default is ${updated.default_branch}`);
    });
    await step(liveSteps[2], async () => {
      for (const b of ['main', 'master']) {
        await api('DELETE', `${p}/protected_branches/${b}`);
        const r = await must('POST', `${p}/protected_branches`, { name: b, push_access_level: 0, merge_access_level: 40, allow_force_push: false });
        if (r.push_access_levels?.some((l) => l.access_level !== 0)) throw new Error(`${b} still allows pushes`);
      }
    });
    await step(liveSteps[3], async () => {
      git('commit', '-q', '--allow-empty', '-m', 'must be rejected');
      let pushed = false;
      try { git('push', '-q', 'origin', 'HEAD:main'); pushed = true; } catch { /* expected */ }
      git('reset', '-q', '--hard', 'HEAD~1');
      if (pushed) throw new Error('GitLab accepted a direct push to a protected main');
    });
    await step(liveSteps[4], async () => { await must('POST', `${p}/protected_tags`, { name: 'v*', create_access_level: 40 }); });

    const branch = 'feature-agentic/I-0001';
    git('checkout', '-q', '-b', branch);
    writeFileSync(join(work, '.gitlab-ci.yml'), 'required:\n  script: ["echo ok"]\nadvisory:\n  script: ["exit 1"]\n  allow_failure: true\n');
    git('add', '.gitlab-ci.yml');
    git('commit', '-q', '-m', 'add pipeline');
    git('push', '-q', 'origin', branch);
    const sha = git('rev-parse', 'HEAD');

    await step(liveSteps[5], async () => {
      const q = `${p}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}&target_branch=main`;
      if ((await must('GET', q)).length !== 0) throw new Error('unexpected existing MR');
      const mr = await must('POST', `${p}/merge_requests`, { source_branch: branch, target_branch: 'main', title: 'S3 probe' });
      const again = await must('GET', q);
      if (again.length !== 1 || again[0].iid !== mr.iid) throw new Error('lookup did not return the created MR');
      const dup = await api('POST', `${p}/merge_requests`, { source_branch: branch, target_branch: 'main', title: 'S3 probe' });
      if (dup.status !== 409) throw new Error(`duplicate create returned ${dup.status}, expected 409`);
    });

    let pipeline = null;
    await step(liveSteps[6], async () => {
      const q = `${p}/pipelines?sha=${sha}&ref=${encodeURIComponent(branch)}&source=push`;
      for (let i = 0; i < 36; i++) {
        pipeline = (await must('GET', q))[0] ?? null;
        if (pipeline && ['success', 'failed', 'canceled', 'skipped'].includes(pipeline.status)) break;
        await new Promise((r) => setTimeout(r, 10_000));
      }
      if (!pipeline) throw new Error('no pipeline was created for the SHA');
      if (pipeline.sha !== sha) throw new Error('pipeline SHA mismatch');
      if (pipeline.status !== 'success') throw new Error(`pipeline ended as ${pipeline.status}; is a runner available?`);
      return { id: pipeline.id, status: pipeline.status };
    });
    await step(liveSteps[7], async () => {
      if (!pipeline) throw new Error('no pipeline to inspect');
      const jobs = await must('GET', `${p}/pipelines/${pipeline.id}/jobs`);
      const view = jobs.map((j) => ({ name: j.name, status: j.status, allow_failure: j.allow_failure }));
      if (!view.some((j) => j.name === 'advisory' && j.allow_failure === true)) throw new Error(JSON.stringify(view));
      return view;
    });
    await step(liveSteps[8], async () => {
      const tag = await must('POST', `${p}/repository/tags`, { tag_name: 'v0.0.0.1', ref: sha, message: 'S3 probe tag' });
      if (tag.commit?.id !== sha || tag.message !== 'S3 probe tag') throw new Error('tag is not annotated at the requested SHA');
    });
    await step(liveSteps[9], async () => { await must('POST', `${p}/releases`, { tag_name: 'v0.0.0.1', name: 'S3 probe' }); });
    await step(liveSteps[10], async () => {
      const bytes = randomBytes(256);
      const url = `${base}/api/v4${p}/packages/generic/probe/0.0.1/asset.bin`;
      const up = await fetch(url, { method: 'PUT', headers: { 'PRIVATE-TOKEN': token }, body: bytes });
      if (!up.ok) throw new Error(`upload -> ${up.status}`);
      const down = await fetch(url, { headers: { 'PRIVATE-TOKEN': token } });
      const h = (b) => createHash('sha256').update(b).digest('hex');
      if (!down.ok || h(Buffer.from(await down.arrayBuffer())) !== h(bytes)) throw new Error('downloaded bytes differ');
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
    if (process.argv.includes('--keep')) console.log(`project kept: ${project.web_url}`);
    else {
      const del = await api('DELETE', p);
      record('cleanup: probe project deletion requested', del.ok ? 'PASS' : 'FAIL', { status: del.status });
    }
  }
}

const evidence = { spike: 'S3', ranAt: new Date().toISOString(), target: base, checks };
writeFileSync(join(evidenceDir, 's3-gitlab.json'), JSON.stringify(evidence, null, 2) + '\n');
process.exitCode = checks.some((c) => c.status === 'FAIL') ? 1 : 0;

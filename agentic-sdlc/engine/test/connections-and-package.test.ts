/** The connections every workspace shares, and the zip of what an iteration produced. */
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGitLabClient } from '../src/gitlab/client.ts';
import { oracleReadiness } from '../src/oracle/readiness.ts';
import { openEngine, type Actor, type Engine } from '../src/index.ts';
import { repositoryPath } from '../src/live/repositories.ts';
import { unzip as read, zip } from '../src/platform/zip.ts';
import { startFakeGitLab, type FakeGitLab } from './fixtures/fake-gitlab.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const operator: Actor = { id: 'op', role: 'operator' };
const key = () => ({ idempotency_key: randomUUID() });
const oracle = { oracle_version: '19c', service_name: 'APPDB', environment: 'test' };
let dataDir: string;
let engine: Engine;
let gl: FakeGitLab;
let checked: () => Promise<{ passed: boolean; detail: string }>;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-shared-'));
  gl = await startFakeGitLab();
  gl.addGroup('acme');
  checked = () => Promise.resolve({ passed: true, detail: 'ok' });
  engine = openEngine({
    dataDir, oracleCheck: () => checked(),
    gitlab: {
      tokenFor: (origin) => Promise.resolve(origin === gl.url ? gl.token : null),
      pushMaster: (remote) => {
        gl.projects.get(new URL(remote).pathname.slice(1).replace(/\.git$/, ''))?.branches.set('master', '1'.repeat(40));
        return Promise.resolve();
      },
    },
  });
});
afterEach(async () => {
  engine.close();
  await gl.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
const workspace = (name = 'Links') => engine.createWorkspace(owner, { name }, key()).id;

describe('shared connections', () => {
  it('start empty and keep what an owner sets', () => {
    expect(engine.connections()).toMatchObject({ gitlab: null, oracle: null, workspaces_with_database: 0 });
    engine.setConnections(owner, { gitlab: { base_url: `${gl.url}/`, parent_group: 'acme' } });
    engine.setConnections(owner, { oracle });
    expect(engine.connections()).toMatchObject({ gitlab: { base_url: gl.url, parent_group: 'acme' }, oracle });
  });
  it('are for an owner to change, and refuse a credential in the address or an unknown environment', () => {
    expect(() => engine.setConnections(operator, { oracle })).toThrow(/may not/);
    expect(() => engine.setConnections(owner, { gitlab: { base_url: 'https://me:secret@gitlab.example.com', parent_group: 'acme' } })).toThrow(/credentials/);
    expect(() => engine.setConnections(owner, { oracle: { ...oracle, environment: 'production' } })).toThrow(/environment/);
  });
  it('keep the address of the database, without a user or a password, and with the same service', () => {
    const url = 'jdbc:oracle:thin:@//db.example.com:1521/APPDB';
    engine.setConnections(owner, { oracle: { ...oracle, url } });
    expect(engine.connections().oracle).toEqual({ ...oracle, url });
    const ws = workspace();
    expect(engine.linkWorkspaceDatabase(owner, ws, { schema_ref: 'LINKS', credential_ref: 'vault:links' }).profile).toMatchObject({ url });
    engine.setConnections(owner, { oracle: { ...oracle, url: 'other.example.com:1521/appdb' } });
    expect(engine.readiness(ws).profile).toMatchObject({ url: 'other.example.com:1521/appdb' });
    engine.setConnections(owner, { oracle });
    expect(engine.readiness(ws).profile).not.toHaveProperty('url');
    for (const bad of ['jdbc:oracle:thin:links/secret@//db.example.com:1521/APPDB', 'links/secret@db.example.com:1521/APPDB', 'db.example.com', 'db.example.com:1521/APPDB?wallet=x']) {
      expect(() => engine.setConnections(owner, { oracle: { ...oracle, url: bad } })).toThrow(/without a user name or password/);
    }
    expect(() => engine.setConnections(owner, { oracle: { ...oracle, url: 'db.example.com:1521/OTHER' } })).toThrow(/not the one in the URL/);
  });
  it('offers the groups the stored token may work in', async () => {
    gl.addGroup('acme/products');
    expect(await engine.gitlab.groups(owner, gl.url)).toEqual(['acme', 'acme/products']);
    await expect(engine.gitlab.groups(owner, 'http://127.0.0.1:1')).rejects.toThrow(/No GitLab token is stored/);
    await expect(engine.gitlab.groups({ id: 'v', role: 'viewer' }, gl.url)).rejects.toThrow(/may not/);
  });
  it('a project that exists is bound by its path and left alone', async () => {
    const existing = gl.addProject('acme/shop/api', { default_branch: 'main', branches: { main: 'a'.repeat(40) } });
    const ws = workspace('Shop');
    const input = { base_url: gl.url, parent_group: 'acme', group: 'shop-delivery', create_group_if_missing: true, projects: [{ role: 'orchestration', path: 'agentic-sdlc' }, { role: 'backend', path: 'api', bind_path: 'acme/shop/api' }] };
    const plan = await engine.gitlab.preview(owner, ws, input);
    expect(plan.items.find((i) => i.path === 'acme/shop/api')).toMatchObject({ action: 'reuse', steps: [] });
    const done = await engine.gitlab.apply(owner, ws, { ...input, confirm: plan.hash });
    expect(done.projects.map((p) => [p.role, p.path])).toEqual(expect.arrayContaining([['backend', 'acme/shop/api'], ['orchestration', 'acme/shop-delivery/agentic-sdlc']]));
    expect(done.projects).toHaveLength(2);
    expect(existing.protections.size).toBe(0);
    await expect(engine.gitlab.preview(owner, workspace('Other'), { ...input, projects: [{ role: 'backend', path: 'api', bind_path: 'acme/shop/none' }] })).rejects.toThrow(/was not found/);
  });
  it('a workspace adds only its schema and credential', () => {
    const ws = workspace('Saved Links');
    expect(() => engine.linkWorkspaceDatabase(operator, ws, { schema_ref: 'LINKS', credential_ref: 'vault:links' })).toThrow(/shared yet/);
    engine.setConnections(owner, { oracle });
    expect(() => engine.linkWorkspaceDatabase(operator, ws, { schema_ref: 'LINKS' })).toThrow(/where the password is kept/);
    expect(() => engine.linkWorkspaceDatabase(operator, ws, { schema_ref: 'LINKS', credential_ref: 'hunter2' })).toThrow(/never embedded/);
    expect(engine.linkWorkspaceDatabase(operator, ws, { schema_ref: 'LINKS', credential_ref: 'vault:links' }).profile).toEqual({ profile_id: 'saved-links-test', ...oracle, schema_ref: 'LINKS' });
    // The credential is not shown again, so leaving it out keeps it.
    engine.linkWorkspaceDatabase(operator, ws, { schema_ref: 'LINKS2' });
    expect(engine.listWorkspaces()[0]?.oracle_profile).toMatchObject({ schema_ref: 'LINKS2', credential_ref: 'vault:links' });
    expect(JSON.stringify([engine.connections(), engine.readiness(ws)])).not.toContain('vault:');
  });
  it('a changed database reaches every workspace that has one, keeps their schemas, and needs a new check', async () => {
    engine.setConnections(owner, { oracle });
    const [a, b, none] = [workspace('A'), workspace('B'), workspace('C')];
    engine.linkWorkspaceDatabase(owner, a, { schema_ref: 'A_SCHEMA', credential_ref: 'vault:a' });
    engine.linkWorkspaceDatabase(owner, b, { schema_ref: 'B_SCHEMA', credential_ref: 'vault:b' });
    expect((await engine.runOracleCheck(owner, a)).status).toBe('READY');
    engine.setConnections(owner, { oracle });
    expect(engine.readiness(a).status).toBe('READY');
    engine.setConnections(owner, { oracle: { ...oracle, service_name: 'OTHER' } });
    expect(engine.readiness(a)).toMatchObject({ status: 'BLOCKED', checked_at: null, profile: { service_name: 'OTHER', schema_ref: 'A_SCHEMA' } });
    expect(engine.readiness(b).profile).toMatchObject({ service_name: 'OTHER', schema_ref: 'B_SCHEMA' });
    expect(engine.readiness(none).status).toBe('NOT_CONFIGURED');
  });
  it('a check that ran while the shared database changed does not count', async () => {
    engine.setConnections(owner, { oracle });
    const ws = workspace();
    engine.linkWorkspaceDatabase(owner, ws, { schema_ref: 'A', credential_ref: 'vault:a' });
    let finish: () => void = () => undefined;
    checked = () => new Promise((resolve) => { finish = () => resolve({ passed: true, detail: 'ok' }); });
    const running = engine.runOracleCheck(owner, ws);
    engine.setConnections(owner, { oracle: { ...oracle, service_name: 'OTHER' } });
    finish();
    await expect(running).rejects.toThrow(/changed while the check was running/);
    expect(engine.readiness(ws).status).toBe('BLOCKED');
  });
  it('offers what an existing workspace uses while nothing is shared', () => {
    const ws = workspace();
    engine.linkOracleProfile(owner, ws, { schema_version: 1, profile_id: 'x', ...oracle, schema_ref: 'A', credential_ref: 'vault:a' });
    expect(engine.connections()).toMatchObject({ oracle: null, suggested: { oracle } });
  });
});

describe('an Oracle address with a password in it', () => {
  const unsafe = { schema_version: 1, profile_id: 'x', ...oracle, url: 'scott/tiger@//db.example.com:1521/APPDB', schema_ref: 'A', credential_ref: 'vault:a' };
  it('is refused on every way in', () => {
    expect(() => engine.linkOracleProfile(owner, workspace(), unsafe)).toThrow(/without a user name or password/);
    expect(() => engine.createWorkspace(owner, { name: 'X', oracle_profile: unsafe }, { idempotency_key: randomUUID() })).toThrow(/without a user name or password/);
  });
  it('is not shown when an earlier version stored it', () => {
    const shown = oracleReadiness(unsafe as never, null);
    expect(shown).toMatchObject({ status: 'BLOCKED', reasons: [expect.stringContaining('Enter it again')] });
    expect(JSON.stringify(shown)).not.toContain('tiger');
  });
});

describe('the list of parent groups', () => {
  it('has all of them, however many pages that takes', async () => {
    for (let i = 0; i < 1100; i++) gl.addGroup(`more/g${i}`);
    expect((await engine.gitlab.groups(owner, gl.url)).filter((g) => g.startsWith('more/'))).toHaveLength(1100);
  });
  it('can be exactly as long as the limit, and never passes a part off as the whole', async () => {
    const list = (pages: number, last: number) => {
      const answer = vi.fn((input: string | URL | Request) => {
        const page = Number(new URL(input instanceof Request ? input.url : input).searchParams.get('page'));
        return Promise.resolve(page <= pages ? Response.json(Array.from({ length: 100 }, (_, i) => ({ id: page * 1000 + i, full_path: `g${page}-${i}`, description: null }))) : last === 200 ? Response.json([]) : new Response('{}', { status: last }));
      });
      vi.stubGlobal('fetch', answer);
      return createGitLabClient({ baseUrl: 'https://gitlab.example.com', token: 't' }).groups();
    };
    try {
      await expect(list(100, 200)).resolves.toHaveLength(10_000);
      await expect(list(101, 200)).rejects.toThrow(/more than 10,000/);
      await expect(list(1, 404)).rejects.toThrow(/did not return all groups/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('checking GitLab', () => {
  it('passes with a token and a parent group, and says the release token is still missing', async () => {
    const result = await engine.gitlab.check(owner, { base_url: gl.url, parent_group: 'acme' });
    expect(result.ok).toBe(true);
    expect(result.steps.find((s) => s.name === 'Release token')?.detail).toContain('--release');
    expect(gl.mutations).toEqual([]);
  });
  it('says what is missing', async () => {
    const group = await engine.gitlab.check(owner, { base_url: gl.url, parent_group: 'nobody' });
    expect(group.steps.find((s) => s.name === 'Parent group')).toMatchObject({ ok: false });
    const token = await engine.gitlab.check(owner, { base_url: 'https://gitlab.example.invalid', parent_group: 'acme' });
    expect(token.ok).toBe(false);
    expect(token.steps[0]?.detail).toContain('gitlab-token.mjs https://gitlab.example.invalid');
  });
});

describe('the projects of a workspace', () => {
  it('are known by name and address after they were set up', async () => {
    const ws = workspace();
    const input = { base_url: gl.url, parent_group: 'acme', group: 'links', create_group_if_missing: true, projects: [{ role: 'orchestration', path: 'agentic-sdlc' }, { role: 'frontend', path: 'links-web' }] };
    const plan = await engine.gitlab.preview(owner, ws, input);
    const bound = await engine.gitlab.apply(owner, ws, { ...input, confirm: plan.hash });
    expect(bound.group_path).toBe('acme/links');
    expect(bound.projects.find((p) => p.role === 'frontend')).toMatchObject({ path: 'acme/links/links-web', web_url: `${gl.url}/acme/links/links-web` });
    expect(JSON.stringify([...gl.projects.values()].map((p) => p.description))).not.toContain(ws);
  });
  it('do not keep the name of a project that was replaced, or take the group of a bound one for their own', async () => {
    const ws = workspace();
    gl.addGroup('acme/links');
    gl.addGroup('acme/other');
    const [first, second] = ['one', 'two'].map((name) => gl.addProject(`acme/other/${name}`, { default_branch: 'main', branches: { main: '1'.repeat(40) } }));
    const bind = async (id: number | undefined) => {
      const input = { base_url: gl.url, parent_group: 'acme', group: 'links', create_group_if_missing: true, projects: [{ role: 'orchestration', path: 'docs', bind_project_id: id }] };
      return engine.gitlab.apply(owner, ws, { ...input, confirm: (await engine.gitlab.preview(owner, ws, input)).hash });
    };
    expect(await bind(first?.id)).toMatchObject({ group_path: 'acme/links', projects: [{ path: 'acme/other/one' }] });
    expect(await bind(second?.id)).toMatchObject({ projects: [{ project_id: second?.id, path: 'acme/other/two' }] });
  });
});

function unzip(bytes: Uint8Array): Map<string, { data: Buffer; mode: number }> {
  const buffer = Buffer.from(bytes);
  const found = new Map<string, { data: Buffer; mode: number }>();
  for (const [path, data] of read(bytes, () => true, 1e8)) {
    const central = buffer.lastIndexOf(Buffer.from(path, 'utf8')) - 46;
    found.set(path, { data, mode: buffer.readUInt32LE(central + 38) >>> 16 });
  }
  return found;
}

describe('exporting a package', () => {
  async function atG1(): Promise<string> {
    const ws = workspace();
    const { iteration_id, revision } = engine.createIteration(owner, { workspace_id: ws, title: 'Saved links: v2', flow: 'feature', requirements: 'Save links.' }, key());
    engine.execute(owner, iteration_id, { type: 'start' }, { ...key(), expected_revision: revision });
    await engine.runUntilIdle();
    return iteration_id;
  }
  it('holds the current documents, a summary, and a manifest whose checksums match', async () => {
    const id = await atG1();
    const { name, bytes } = await engine.exportPackage(owner, id);
    expect(name).toBe('I-0001-saved-links-v2.zip');
    const files = unzip(bytes);
    expect([...files.keys()]).toEqual(['README.md', 'artifacts/01-requirements.md', 'iteration.json', 'manifest.json']);
    expect(files.get('artifacts/01-requirements.md')?.data.toString()).toBe(engine.readArtifact(id, 'requirements', 1));
    expect(files.get('README.md')?.data.toString()).toContain('simulated run');
    const manifest = JSON.parse(files.get('manifest.json')?.data.toString() ?? '') as { files: { path: string; sha256: string }[] };
    for (const f of manifest.files) expect(createHash('sha256').update(files.get(f.path)?.data ?? '').digest('hex')).toBe(f.sha256);
    expect(engine.getIteration(id).state).toBe('WAITING_GATE');
  });
  it('holds the code on the iteration branch, byte for byte, without links', async () => {
    const id = await atG1();
    const source = join(dataDir, 'source');
    mkdirSync(join(source, 'src'), { recursive: true });
    const image = Buffer.from([0, 10, 255, 13, 10, 0]);
    writeFileSync(join(source, 'src', 'naïve file.bin'), image);
    writeFileSync(join(source, 'run.sh'), 'echo hi\n');
    writeFileSync(join(source, 'empty.txt'), '');
    const git = (...args: string[]) => execFileSync('git', ['-C', source, '-c', 'core.autocrlf=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args]).toString().trim();
    git('init', '--quiet', '-b', 'feature-agentic/i-0001');
    git('add', '.');
    git('update-index', '--chmod=+x', 'run.sh');
    const target = execFileSync('git', ['-C', source, 'hash-object', '-w', '--stdin'], { input: '/etc/passwd' }).toString().trim();
    git('update-index', '--add', '--cacheinfo', `120000,${target},link`);
    git('commit', '--quiet', '-m', 'work');
    execFileSync('git', ['clone', '--quiet', '--bare', source, repositoryPath(dataDir, engine.getIteration(id).workspace_id, id, 'frontend')]);
    const files = unzip((await engine.exportPackage(owner, id)).bytes);
    expect(files.get('code/frontend/src/naïve file.bin')?.data.equals(image)).toBe(true);
    expect(files.get('code/frontend/empty.txt')?.data.length).toBe(0);
    expect((files.get('code/frontend/run.sh')?.mode ?? 0) & 0o111).toBe(0o111);
    expect(files.has('code/frontend/link')).toBe(false);
    expect(JSON.parse(files.get('manifest.json')?.data.toString() ?? '')).toMatchObject({ repositories: [{ role: 'frontend', commit: git('rev-parse', 'HEAD'), left_out: ['link'] }] });
  });
});

describe('importing a package', () => {
  let other: { dataDir: string; engine: Engine } | null = null;
  afterEach(() => {
    other?.engine.close();
    if (other) rmSync(other.dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    other = null;
  });
  const elsewhere = () => {
    const dir = mkdtempSync(join(tmpdir(), 'agentic-other-'));
    other = { dataDir: dir, engine: openEngine({ dataDir: dir }) };
    return other.engine;
  };
  const run = (e: Engine, id: string, command: Parameters<Engine['execute']>[2]) => e.execute(owner, id, command, { ...key(), expected_revision: e.getIteration(id).revision });
  async function atG1(): Promise<string> {
    const { iteration_id: id } = engine.createIteration(owner, { workspace_id: workspace(), title: 'Saved links', flow: 'feature', requirements: 'Save links.' }, key());
    run(engine, id, { type: 'start' });
    await engine.runUntilIdle();
    return id;
  }
  it('an empty computer gets the workspace, the documents and the open gate, and goes on from there', async () => {
    const id = await atG1();
    const { bytes } = await engine.exportPackage(operator, id);
    const target = elsewhere();
    expect(await target.importPackage(owner, bytes)).toEqual({ iteration_id: id });
    expect(target.listWorkspaces().map((w) => w.name)).toEqual(['Links']);
    expect(target.getIteration(id)).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G1' }, title: 'Saved links' });
    expect(target.readArtifact(id, 'requirements', 1)).toBe(engine.readArtifact(id, 'requirements', 1));
    run(target, id, { type: 'decide_gate', gate_id: 'G1', decision: { action: 'APPROVE' } });
    await target.runUntilIdle();
    expect(target.getIteration(id).gates.G1?.status).toBe('APPROVED');
  });
  it('a canceled iteration comes back as it was, and an open one is never overwritten', async () => {
    const id = await atG1();
    const { bytes } = await engine.exportPackage(owner, id);
    await expect(engine.importPackage(owner, bytes)).rejects.toThrow(/still open.*Cancel it first/);
    run(engine, id, { type: 'cancel' });
    const { revision } = engine.getIteration(id);
    await engine.importPackage(owner, bytes);
    expect(engine.getIteration(id)).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G1' } });
    expect(engine.getIteration(id).revision).toBeGreaterThan(revision);
  });
  it('work that was under way waits for a person to resume it', async () => {
    const { iteration_id: id } = engine.createIteration(owner, { workspace_id: workspace(), title: 'Saved links', flow: 'feature', requirements: 'Save links.' }, key());
    run(engine, id, { type: 'start' });
    const { bytes } = await engine.exportPackage(owner, id);
    const target = elsewhere();
    await target.importPackage(owner, bytes);
    expect(target.getIteration(id).state).toBe('PAUSED');
    await target.runUntilIdle();
    expect(target.getIteration(id).state).toBe('PAUSED');
    run(target, id, { type: 'resume' });
    await target.runUntilIdle();
    expect(target.getIteration(id).state).toBe('WAITING_GATE');
  });
  it('is for an owner, because the package says what was approved', async () => {
    const { bytes } = await engine.exportPackage(owner, await atG1());
    await expect(elsewhere().importPackage(operator, bytes)).rejects.toThrow(/may not import/);
  });
  it('an id that is another iteration here is refused', async () => {
    const { bytes } = await engine.exportPackage(owner, await atG1());
    const target = elsewhere();
    const ws = target.createWorkspace(owner, { name: 'Other' }, key()).id;
    target.createIteration(owner, { workspace_id: ws, title: 'Mine', flow: 'feature', requirements: 'x' }, key());
    await expect(target.importPackage(owner, bytes)).rejects.toThrow(/already has an iteration I-0001 \(Mine\)/);
  });
  it('one that was unpacked and packed again as a folder still works, and an edited or older one does not', async () => {
    const { bytes } = await engine.exportPackage(owner, await atG1());
    const entries = [...read(bytes, () => true, 1e8)].map(([path, data]) => ({ path, data }));
    const target = elsewhere();
    await expect(target.importPackage(owner, zip(entries.filter((e) => e.path !== 'iteration.json')))).rejects.toThrow(/Export it again/);
    const edited = entries.map((e) => (e.path === 'iteration.json' ? { ...e, data: Buffer.from(e.data.toString().replace('Save links.', 'Drop links.')) } : e));
    await expect(target.importPackage(owner, zip(edited))).rejects.toThrow(/changed after it was exported/);
    await target.importPackage(owner, zip(entries.map((e) => ({ ...e, path: `my package/${e.path}` }))));
    expect(target.listIterations()).toHaveLength(1);
  });
});

describe('reading a zip', () => {
  const some = zip([{ path: 'a.txt', data: Buffer.from('hello '.repeat(100)) }, { path: 'empty', data: Buffer.alloc(0) }]);
  it('gives back what was packed, and only what was asked for', () => {
    expect([...read(some, () => true, 1000)].map(([p, d]) => [p, d.length])).toEqual([['a.txt', 600], ['empty', 0]]);
    expect([...read(some, (p) => p === 'empty', 1000).keys()]).toEqual(['empty']);
  });
  it('refuses what is too large, cut off, damaged or not a zip', () => {
    expect(() => read(some, () => true, 599)).toThrow(/more than is allowed/);
    expect(() => read(some.subarray(0, 60), () => true, 1000)).toThrow(/damaged/);
    expect(() => read(Buffer.from('not a zip'), () => true, 1000)).toThrow(/damaged/);
    const flipped = Buffer.from(some);
    flipped.writeUInt8((flipped.at(40) ?? 0) ^ 0xff, 40);
    expect(() => read(flipped, () => true, 1000)).toThrow(/damaged/);
  });
  it('refuses a file that claims to be smaller than it is', () => {
    const lying = Buffer.from(some);
    const central = lying.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    lying.writeUInt32LE(5, central + 24);
    expect(() => read(lying, () => true, 1000)).toThrow(/damaged/);
  });
});

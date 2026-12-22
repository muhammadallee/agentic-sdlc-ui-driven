/** The connections every workspace shares, and the zip of what an iteration produced. */
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEngine, type Actor, type Engine } from '../src/index.ts';
import { repositoryPath } from '../src/live/repositories.ts';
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
});

function unzip(bytes: Uint8Array): Map<string, { data: Buffer; mode: number }> {
  const buffer = Buffer.from(bytes);
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const found = new Map<string, { data: Buffer; mode: number }>();
  let at = buffer.readUInt32LE(end + 16);
  for (let n = buffer.readUInt16LE(end + 10); n > 0; n--) {
    const [packed, name, extra, comment] = [buffer.readUInt32LE(at + 20), buffer.readUInt16LE(at + 28), buffer.readUInt16LE(at + 30), buffer.readUInt16LE(at + 32)];
    const local = buffer.readUInt32LE(at + 42);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    found.set(buffer.subarray(at + 46, at + 46 + name).toString('utf8'), { data: inflateRawSync(buffer.subarray(start, start + packed)), mode: buffer.readUInt32LE(at + 38) >>> 16 });
    at += 46 + name + extra + comment;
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
    expect([...files.keys()]).toEqual(['README.md', 'documents/01-requirements.md', 'manifest.json']);
    expect(files.get('documents/01-requirements.md')?.data.toString()).toBe(engine.readArtifact(id, 'requirements', 1));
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

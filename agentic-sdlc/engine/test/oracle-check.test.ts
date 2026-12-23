/** Oracle readiness becomes READY only after a check a person configured has passed against the linked profile (plan section 5.4). */
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEngine, type Actor, type Engine } from '../src/index.ts';
import { runOracleCheck } from '../src/live/oracle-check.ts';
import { createLiveService, oracleCheckFor } from '../src/live/service.ts';
import { oracleReadiness } from '../src/oracle/readiness.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const profile = { schema_version: 1 as const, profile_id: 'free-test', oracle_version: '23ai Free', service_name: 'FREEPDB1', environment: 'test' as const, schema_ref: 'APP_TEST', credential_ref: 'os-keychain:oracle-test' };
const at = '2026-12-18T10:00:00.000Z';
const node = (script: string): string[] => [process.execPath, '-e', script];

describe('what the readiness says', () => {
  it('is NOT_CONFIGURED without a profile, whatever was checked', () => {
    expect(oracleReadiness(null, { passed: true, checked_at: at, profile_id: 'free-test', detail: 'ok' }).status).toBe('NOT_CONFIGURED');
  });
  it('is BLOCKED with a profile nobody has checked', () => {
    expect(oracleReadiness(profile, null)).toMatchObject({ status: 'BLOCKED', checked_at: null, reasons: ['The connection has not been tested yet.'] });
  });
  it('is READY after a passing check of this profile', () => {
    expect(oracleReadiness(profile, { passed: true, checked_at: at, profile_id: 'free-test', detail: 'ok' })).toMatchObject({ status: 'READY', checked_at: at, reasons: [] });
  });
  it('is BLOCKED, with the reason, after a failing check', () => {
    expect(oracleReadiness(profile, { passed: false, checked_at: at, profile_id: 'free-test', detail: 'ORA-01017: invalid credentials' })).toMatchObject({
      status: 'BLOCKED', checked_at: at, reasons: ['The last test failed: ORA-01017: invalid credentials'],
    });
  });
  it('does not count a pass against a different profile', () => {
    expect(oracleReadiness(profile, { passed: true, checked_at: at, profile_id: 'another', detail: 'ok' })).toMatchObject({
      status: 'BLOCKED', reasons: ['The database details changed after the last test. Test the connection again.'],
    });
  });
});

describe('running the configured check command', () => {
  it('passes when the command exits 0', async () => {
    expect(await runOracleCheck(node('console.log("migrated 3 files")'), { timeoutMs: 20_000 })).toMatchObject({ passed: true, detail: expect.stringContaining('migrated 3 files') });
  });
  it('fails with the end of the output when it exits non-zero', async () => {
    const result = await runOracleCheck(node('console.error("ORA-12541: no listener"); process.exit(3)'), { timeoutMs: 20_000 });
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('exited with code 3');
    expect(result.detail).toContain('ORA-12541: no listener');
  });
  it('fails when the command does not finish in time', async () => {
    const result = await runOracleCheck(node('setTimeout(() => {}, 60000)'), { timeoutMs: 500 });
    expect(result).toMatchObject({ passed: false, detail: expect.stringMatching(/did not finish within/) });
  });
  it('fails when there is no such program', async () => {
    expect((await runOracleCheck(['agentic-no-such-program'], { timeoutMs: 5_000 })).passed).toBe(false);
  });
  it('keeps secrets out of what it reports and does not pass the service environment on', async () => {
    const token = ['glpat', 'Zx9Qw8Er7Ty6Ui5Op4As'].join('-');
    process.env.AGENTIC_TEST_SECRET = 'hunter2-should-not-reach-the-check';
    try {
      const result = await runOracleCheck(node(`console.error(${JSON.stringify(token)}); console.error(process.env.AGENTIC_TEST_SECRET ?? 'no secret in the environment'); process.exit(1)`), { timeoutMs: 20_000 });
      expect(result.detail).not.toContain(token);
      expect(result.detail).toContain('no secret in the environment');
    } finally {
      delete process.env.AGENTIC_TEST_SECRET;
    }
  });
  it('an empty command is a failed check', async () => {
    expect(await runOracleCheck([], { timeoutMs: 1000 })).toMatchObject({ passed: false });
  });
});

describe('linking a profile to a workspace that has none, or another one', () => {
  let dataDir: string;
  let engine: Engine;
  let outcome: Promise<{ passed: boolean; detail: string }>;
  const key = () => ({ idempotency_key: randomUUID() });
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'agentic-oracle-link-'));
    outcome = Promise.resolve({ passed: true, detail: 'ok' });
    engine = openEngine({ dataDir, oracleCheck: () => outcome });
  });
  afterEach(() => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  it('makes the check possible, and records who linked what', async () => {
    const ws = engine.createWorkspace(owner, { name: 'Links' }, key()).id;
    expect(engine.linkOracleProfile(owner, ws, profile)).toMatchObject({ status: 'BLOCKED', profile: { service_name: 'FREEPDB1' } });
    expect((await engine.runOracleCheck(owner, ws)).status).toBe('READY');
    const event = engine.events(0).find((e) => e.type === 'oracle.profile_linked');
    expect(event).toMatchObject({ workspace_id: ws, actor: { id: 'ali' }, data: { profile_id: 'free-test' } });
    expect(JSON.stringify(event)).not.toContain('os-keychain');
  });
  it('an earlier pass does not vouch for a changed profile, even under the same name', async () => {
    const ws = engine.createWorkspace(owner, { name: 'Links', oracle_profile: profile }, key()).id;
    await engine.runOracleCheck(owner, ws);
    expect(engine.linkOracleProfile(owner, ws, { ...profile, service_name: 'OTHER' })).toMatchObject({ status: 'BLOCKED', checked_at: null });
  });
  it('also when it was changed back before the check finished', async () => {
    const ws = engine.createWorkspace(owner, { name: 'Links', oracle_profile: profile }, key()).id;
    let finish: (result: { passed: boolean; detail: string }) => void = () => {};
    outcome = new Promise((resolve) => void (finish = resolve));
    const checking = engine.runOracleCheck(owner, ws);
    engine.linkOracleProfile(owner, ws, { ...profile, service_name: 'OTHER' });
    engine.linkOracleProfile(owner, ws, profile);
    finish({ passed: true, detail: 'ok' });
    await expect(checking).rejects.toThrow(/changed while the check was running/);
    expect(engine.readiness(ws).status).toBe('BLOCKED');
  });
  it('a check that was running while the profile changed counts for nothing', async () => {
    const ws = engine.createWorkspace(owner, { name: 'Links', oracle_profile: profile }, key()).id;
    let finish: (result: { passed: boolean; detail: string }) => void = () => {};
    outcome = new Promise((resolve) => void (finish = resolve));
    const checking = engine.runOracleCheck(owner, ws);
    engine.linkOracleProfile(owner, ws, { ...profile, service_name: 'OTHER' });
    finish({ passed: true, detail: 'ok' });
    await expect(checking).rejects.toThrow(/changed while the check was running/);
    expect(engine.readiness(ws).status).toBe('BLOCKED');
  });
  it('refuses a production database, a password in place of a reference, an unknown workspace and a role that may not', () => {
    const ws = engine.createWorkspace(owner, { name: 'Links' }, key()).id;
    expect(() => engine.linkOracleProfile(owner, ws, { ...profile, environment: 'production' })).toThrow(/environment/);
    expect(() => engine.linkOracleProfile(owner, ws, { ...profile, credential_ref: 'hunter2' })).toThrow(/never embedded/);
    expect(() => engine.linkOracleProfile(owner, randomUUID(), profile)).toThrow(/does not exist/);
    expect(() => engine.linkOracleProfile({ id: 'x', role: 'approver' }, ws, profile)).toThrow(/may not/);
  });
});

describe('the engine', () => {
  let dataDir: string;
  let engine: Engine;
  let outcome: { passed: boolean; detail: string };
  let runs: number;
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'agentic-oracle-check-'));
    outcome = { passed: true, detail: 'migrated and queried' };
    runs = 0;
    engine = openEngine({ dataDir, oracleCheck: () => { runs += 1; return Promise.resolve(outcome); } });
  });
  afterEach(() => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const workspace = (withProfile = true) => engine.createWorkspace(owner, { name: 'Payments', ...(withProfile ? { oracle_profile: profile } : {}) }, { idempotency_key: randomUUID() });

  it('becomes READY after a passing check, and the result survives a restart', async () => {
    const ws = workspace();
    expect(engine.readiness(ws.id).status).toBe('BLOCKED');
    expect(await engine.runOracleCheck(owner, ws.id)).toMatchObject({ status: 'READY' });
    engine.close();
    engine = openEngine({ dataDir });
    expect(engine.readiness(ws.id)).toMatchObject({ status: 'READY', checked_at: expect.any(String) });
  });
  it('stays BLOCKED after a failing check and says why', async () => {
    const ws = workspace();
    outcome = { passed: false, detail: 'ORA-12541: no listener' };
    expect(await engine.runOracleCheck(owner, ws.id)).toMatchObject({ status: 'BLOCKED', reasons: ['The last test failed: ORA-12541: no listener'] });
  });
  it('a later failure overrides an earlier pass', async () => {
    const ws = workspace();
    await engine.runOracleCheck(owner, ws.id);
    outcome = { passed: false, detail: 'gone' };
    expect((await engine.runOracleCheck(owner, ws.id)).status).toBe('BLOCKED');
  });
  it('needs a profile to check', async () => {
    const ws = workspace(false);
    await expect(engine.runOracleCheck(owner, ws.id)).rejects.toThrow(/no Oracle database/i);
    expect(runs).toBe(0);
  });
  it('is for an owner or operator', async () => {
    const ws = workspace();
    for (const role of ['approver', 'viewer'] as const) await expect(engine.runOracleCheck({ id: 'x', role }, ws.id)).rejects.toThrow(/may not/);
    expect(runs).toBe(0);
  });
  it('is not available when the service has no check configured to run', async () => {
    engine.close();
    engine = openEngine({ dataDir });
    const ws = workspace();
    await expect(engine.runOracleCheck(owner, ws.id)).rejects.toThrow(/not available/);
  });
  it('is recorded as an event with the outcome', async () => {
    const ws = workspace();
    await engine.runOracleCheck(owner, ws.id);
    const event = engine.events(0).find((e) => e.type === 'oracle.checked');
    expect(event).toMatchObject({ workspace_id: ws.id, actor: { id: 'ali' }, data: { passed: true, profile_id: 'free-test' } });
  });
  it('rejects a workspace that does not exist', async () => {
    await expect(engine.runOracleCheck(owner, 'nope')).rejects.toThrow(/does not exist/);
  });
});

describe('the live service', () => {
  let dataDir: string;
  beforeEach(() => { dataDir = mkdtempSync(join(tmpdir(), 'agentic-oracle-service-')); });
  afterEach(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const service = () => createLiveService({
    dataDir, guidelinesDir: fileURLToPath(new URL('../../guidelines', import.meta.url)),
    agent: () => Promise.reject(new Error('no agent here')), specKitInit: () => Promise.resolve(), tokenFor: () => Promise.resolve(null),
  });
  const connect = (target: { schema_ref: string }) => Promise.resolve({ passed: true, detail: `signed in as ${target.schema_ref}` });
  const check = (using?: typeof connect) => oracleCheckFor({ dataDir, connect: using })('ws-1', { ...profile, url: 'jdbc:oracle:thin:@//db.example.com:1521/FREEPDB1' });
  const configure = (config: unknown) => {
    mkdirSync(join(dataDir, 'config', 'workspaces'), { recursive: true });
    writeFileSync(join(dataDir, 'config', 'workspaces', 'ws-1.json'), JSON.stringify(config));
  };

  it('runs the command the workspace configuration names', async () => {
    configure({ repositories: {}, oracle_check: node('console.log("connected, migrated, queried")') });
    expect(await check()).toMatchObject({ passed: true, detail: expect.stringContaining('connected, migrated, queried') });
  });
  it('reports a failing command as a failed check', async () => {
    configure({ repositories: {}, oracle_check: node('console.error("ORA-12514"); process.exit(1)') });
    expect(await check()).toMatchObject({ passed: false, detail: expect.stringContaining('ORA-12514') });
  });
  it('signs in by itself when no command is configured', async () => {
    expect(await check(connect)).toEqual({ passed: true, detail: 'signed in as APP_TEST' });
  });
  it('prefers the command, and gives it the address', async () => {
    configure({ oracle_check: node('console.log(process.env.ORACLE_URL)') });
    expect(await check(connect)).toMatchObject({ passed: true, detail: 'jdbc:oracle:thin:@//db.example.com:1521/FREEPDB1' });
  });
  it.each([[30, false], [0.5, false], [500, true], [0, true], [-1, true]])('a check limit of %s minutes is refused: %s', async (minutes, refused) => {
    configure({ repositories: { backend: { remote: 'git@gitlab.invalid:acme/api.git', checks: [['true']], timeout_minutes: minutes } } });
    const outcome = await service().portable.claim('ws-1').then(() => '', (e: Error) => e.message);
    expect(outcome.includes('not a valid live configuration')).toBe(refused);
  });
  it('refuses an empty command in the configuration', async () => {
    configure({ repositories: {}, oracle_check: [] });
    expect(await check(connect)).toMatchObject({ passed: false, detail: expect.stringContaining('not a valid live configuration') });
  });
});

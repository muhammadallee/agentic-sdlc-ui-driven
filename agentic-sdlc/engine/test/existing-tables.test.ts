/** Tables that were there before are read before the design, and changed only when a person approves each by name. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { simulatedRecommendation } from '../src/architecture/catalogue.ts';
import { openEngine, type Actor, type Command, type Engine, type PhaseContext, type PhaseOutput, type SchemaStructure } from '../src/index.ts';
import { preamble } from '../src/live/prompt.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const table = (name: string, ...columns: string[]) => ({ name, columns: columns.map((c) => ({ name: c, type: 'NUMBER', nullable: false })), primary_key: ['ID'], unique: [], foreign_keys: [] });
const shop = (...extra: string[]): SchemaStructure => ({ schema: 'SHOP', tables: [table('ORDERS', 'ID', ...extra), table('CUSTOMERS', 'ID')] });
const profile = { schema_version: 1, profile_id: 'shop-test', url: '//db.example.com:1521/APPDB', oracle_version: '19c', service_name: 'APPDB', environment: 'test', schema_ref: 'SHOP', credential_ref: 'os-keychain:shop' };

let dir: string;
let engine: Engine;
let id: string;
let calls: PhaseContext[];
let current: SchemaStructure | Error;
let reads: number;
let need: 'existing' | 'new';
let changes: NonNullable<PhaseOutput['table_changes']>;
let builds: 'both' | 'frontend';
const doc = () => engine.getIteration(id);
const run = (command: Command, actor = owner) => engine.execute(actor, id, command, { idempotency_key: randomUUID(), expected_revision: doc().revision });
const approve = (gate: 'G1' | 'G2' | 'G3' | 'G4', tables?: string[]) => run({ type: 'decide_gate', gate_id: gate, decision: { action: 'APPROVE', ...(tables ? { tables } : {}) } });
const ran = (phase: string) => calls.filter((c) => c.phase === phase);

function open() {
  engine = openEngine({
    dataDir: dir,
    liveRunner: {
      run: (ctx) => {
        calls.push(ctx);
        const content = `# ${ctx.phase}\n`;
        switch (ctx.phase) {
          case 'requirements': return Promise.resolve({ content, scope: { builds, reason: 'r', data: { need, because: 'Orders exist.' } } });
          case 'specify': return Promise.resolve({ content, questions: [] });
          case 'architecture_assess': return Promise.resolve({ content, recommendation: { ...simulatedRecommendation('rev'), simulated: false } });
          case 'architecture_design': return Promise.resolve({ content, table_changes: changes });
          case 'verification': return Promise.resolve({ content, verification: { passed: true, findings: '' } });
          default: return Promise.resolve({ content });
        }
      },
    },
    buildSetup: () => Promise.resolve([{ id: 'database', group: 'database', fix: 'database', ok: true, label: 'Oracle database', detail: '' }]),
    readTables: () => { reads += 1; return current instanceof Error ? Promise.reject(current) : Promise.resolve(current); },
  });
}
async function toG1(link = true) {
  const workspace = engine.createWorkspace(owner, { name: 'Shop' }, { idempotency_key: randomUUID() }).id;
  if (link) engine.linkOracleProfile(owner, workspace, profile);
  id = engine.createIteration(owner, { workspace_id: workspace, title: 'Returns', flow: 'feature', requirements: 'Return an order.', mode: 'live' }, { idempotency_key: randomUUID() }).iteration_id;
  run({ type: 'start' });
  await engine.runUntilIdle();
  approve('G1');
  await engine.runUntilIdle();
}
async function readAndApprove() {
  const { fingerprint } = (await engine.readTables(owner, id, { shared: 'unknown' }));
  run({ type: 'approve_tables', fingerprint });
  await engine.runUntilIdle();
}
async function toG3() {
  await toG1();
  await readAndApprove();
  approve('G2');
  await engine.runUntilIdle();
  run({ type: 'select_architecture', selection: { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } } });
  await engine.runUntilIdle();
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agentic-tables-'));
  calls = []; reads = 0; current = shop(); need = 'existing'; builds = 'both';
  changes = [{ table: 'orders', change: 'Add a column STATE.', why: 'A return has a state.' }, { table: 'RETURNS', change: 'New table.', why: 'Returns are kept.' }];
  open();
});
afterEach(() => { engine.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

describe('before the design', () => {
  it('waits after G1 until the tables have been read and approved', async () => {
    await toG1();
    expect(doc()).toMatchObject({ state: 'WAITING_CLARIFICATION', waiting_for: 'existing_tables' });
    expect(ran('specify')).toHaveLength(0);
    expect(reads).toBe(0);
    const seen = await engine.readTables(owner, id, { shared: 'yes' });
    expect(seen).toMatchObject({ shared: 'yes', approved: false, structure: { tables: [{ name: 'CUSTOMERS' }, { name: 'ORDERS' }] }, differences: [] });
    expect(engine.existingTables(id)).toEqual(seen);
    expect(engine.readiness(doc().workspace_id)).toMatchObject({ status: 'READY', detail: 'Signed in as SHOP and read the structure of SHOP.' });
    expect(doc().waiting_for).toBe('existing_tables');
    run({ type: 'approve_tables', fingerprint: seen.fingerprint });
    expect(doc().tables?.approved).toMatchObject({ schema: 'SHOP', names: ['CUSTOMERS', 'ORDERS'], actor_id: 'ali' });
    await engine.runUntilIdle();
    expect(ran('specify')).toHaveLength(1);
    expect(engine.existingTables(id)).toMatchObject({ approved: true });
  });
  it('tells every later stage what is there', async () => {
    await toG3();
    for (const phase of ['specify', 'architecture_design']) {
      const [ctx] = ran(phase) as [PhaseContext];
      expect(ctx.tables).toContain('ORDERS: ID NUMBER not null');
      expect(preamble(fileURLToPath(new URL('../../guidelines', import.meta.url)), ctx)).toMatch(/another system may use/);
    }
    expect(ran('requirements')[0]?.tables).toBeUndefined();
  });
  it('approves only what was read last', async () => {
    await toG1();
    const { fingerprint } = await engine.readTables(owner, id, { shared: 'no' });
    current = shop('STATE');
    await engine.readTables(owner, id, { shared: 'no' });
    expect(() => run({ type: 'approve_tables', fingerprint })).toThrow(/read again/);
  });
  it('keeps waiting when the database cannot be read, and says why', async () => {
    await toG1();
    current = new Error('The database server cannot be reached.');
    await expect(engine.readTables(owner, id, { shared: 'no' })).rejects.toThrow('cannot be reached');
    expect(doc()).toMatchObject({ waiting_for: 'existing_tables' });
    expect(engine.existingTables(id)).toBeNull();
  });
  it('cannot approve a schema of which nothing can be seen', async () => {
    await toG1();
    current = { schema: 'SHOP', tables: [] };
    const { fingerprint } = await engine.readTables(owner, id, { shared: 'no' });
    expect(() => run({ type: 'approve_tables', fingerprint })).toThrow(/may read its tables/);
  });
  it('needs a linked schema, a person who may do it, and an iteration that waits for it', async () => {
    await toG1(false);
    await expect(engine.readTables(owner, id, { shared: 'no' })).rejects.toThrow(/no Oracle database linked/);
    await expect(engine.readTables({ id: 'v', role: 'viewer' }, id, { shared: 'no' })).rejects.toThrow(/may not/);
    engine.linkOracleProfile(owner, doc().workspace_id, profile);
    await readAndApprove();
    await expect(engine.readTables(owner, id, { shared: 'no' })).rejects.toThrow(/not waiting/);
  });
  it.each([['new data', 'new', 'both'], ['a frontend', 'existing', 'frontend']] as const)('is not asked for %s', async (_, data, parts) => {
    need = data; builds = parts;
    await toG1();
    expect(doc().state).toBe('WAITING_GATE');
    expect(reads).toBe(0);
  });
  it('stays approved across a restart', async () => {
    await toG3();
    engine.close();
    open();
    expect(engine.existingTables(id)).toMatchObject({ approved: true, structure: { schema: 'SHOP' } });
  });
});

describe('a design that changes a table that was there', () => {
  it('needs an approval of its own, by name', async () => {
    await toG3();
    expect(doc().table_changes).toEqual({ phase: 'architecture_design', changes: [{ table: 'ORDERS', change: 'Add a column STATE.', why: 'A return has a state.' }] });
    expect(() => approve('G3')).toThrow(/ORDERS/);
    expect(() => approve('G3', ['ORDERS', 'CUSTOMERS'])).toThrow(/CUSTOMERS/);
    approve('G3', ['ORDERS']);
    expect(doc().gates.G3).toMatchObject({ status: 'APPROVED', tables: ['ORDERS'] });
  });
  it('asks nothing more when only new tables are added', async () => {
    changes = [{ table: 'RETURNS', change: 'New table.', why: 'Returns are kept.' }];
    await toG3();
    expect(doc().table_changes?.changes).toEqual([]);
    approve('G3');
  });
});

describe('before the build', () => {
  async function toBuild() {
    await toG3();
    approve('G3', ['ORDERS']);
    await engine.runUntilIdle();
    approve('G4');
  }
  it('begins when the tables are as they were approved', async () => {
    await toBuild();
    await engine.runUntilIdle();
    expect(ran('implementation').length).toBeGreaterThan(0);
    expect(await engine.buildSetup(id)).toContainEqual(expect.objectContaining({ id: 'tables', ok: true }));
  });
  it('stops when they changed, and goes on once the changes are approved', async () => {
    await toBuild();
    current = shop('TOTAL');
    await engine.runUntilIdle();
    expect(doc().waiting_for).toBe('build_setup');
    expect((await engine.buildSetup(id)).find((r) => r.id === 'tables')).toMatchObject({ ok: false, fix: 'tables', detail: expect.stringContaining('new column TOTAL') });
    const { fingerprint, differences } = await engine.readTables(owner, id, { shared: 'unknown' });
    expect(differences).toEqual(['ORDERS: there is a new column TOTAL, NUMBER.']);
    expect(ran('implementation')).toHaveLength(0);
    run({ type: 'approve_tables', fingerprint });
    expect(doc().waiting_for).toBe('build_setup');
    run({ type: 'start_build' });
    await engine.runUntilIdle();
    expect(ran('implementation').length).toBeGreaterThan(0);
  });
  it('can design again for the changed tables', async () => {
    await toBuild();
    current = shop('TOTAL');
    await engine.runUntilIdle();
    const { fingerprint } = await engine.readTables(owner, id, { shared: 'unknown' });
    run({ type: 'approve_tables', fingerprint, redesign: true });
    await engine.runUntilIdle();
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G3' } });
    expect(ran('architecture_design')).toHaveLength(2);
    expect(ran('architecture_design')[1]?.tables).toContain('TOTAL');
  });
  it('does not begin when the tables cannot be compared', async () => {
    await toBuild();
    current = new Error('The password has expired.');
    await engine.runUntilIdle();
    expect((await engine.buildSetup(id)).find((r) => r.id === 'tables')).toMatchObject({ ok: false, fix: 'look', detail: expect.stringContaining('password has expired') });
    expect(ran('implementation')).toHaveLength(0);
  });
});

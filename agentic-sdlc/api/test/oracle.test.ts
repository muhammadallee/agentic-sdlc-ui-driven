/** The built-in Oracle test, with the driver replaced. The credential store is the real one, under a service name of its own. */
import { Entry } from '@napi-rs/keyring';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { oracleConnection, oracleTables, structureFrom, type ReadDictionary, type Query } from '../src/oracle.ts';

const service = `agentic-sdlc-test-${process.pid}`;
const entry = new Entry(service, 'oracle:links-test');
const target = { url: 'jdbc:oracle:thin:@//db.example.com:1521/APPDB', schema_ref: 'LINKS', credential_ref: 'os-keychain:links-test' };
const test = (query: Query) => oracleConnection({ service, query });
const fails = (message: string): Query => () => Promise.reject(new Error(message));

beforeAll(() => entry.setPassword('s3cret-word'));
afterAll(() => { entry.deletePassword(); });

describe('the Oracle test', () => {
  it('signs in with the stored password and says what answered', async () => {
    let login: unknown;
    const outcome = await test((l) => { login = l; return Promise.resolve({ version: '19.22.0.0.0', canCreateTables: true }); })(target);
    expect(login).toEqual({ user: 'LINKS', password: 's3cret-word', connectString: '//db.example.com:1521/APPDB' });
    expect(outcome).toEqual({ passed: true, detail: 'Signed in as LINKS. Oracle 19.22.0.0.0 answered a test query.' });
  });
  it('mentions an account that cannot run migrations', async () => {
    expect((await test(() => Promise.resolve({ version: '19', canCreateTables: false }))(target)).detail).toContain('may not create tables');
  });
  it.each([
    ['ORA-01017: invalid credential', 'user name or the password is wrong'],
    ['NJS-503: connection could not be established', 'cannot be reached'],
    ['NJS-518: service not registered', 'does not know this service name'],
  ])('explains %s', async (message, meaning) => {
    expect(await test(fails(message))(target)).toEqual({ passed: false, detail: expect.stringContaining(meaning) });
  });
  it('never repeats the password', async () => {
    expect((await test(fails('refused s3cret-word'))(target)).detail).toBe('refused [redacted]');
  });
  it('says what is missing', async () => {
    const never = test(() => Promise.reject(new Error('must not run')));
    expect((await never({ ...target, url: undefined })).detail).toContain('Settings');
    expect((await never({ ...target, credential_ref: 'os-keychain:other' })).detail).toContain('node scripts/oracle-password.mjs other');
    expect((await never({ ...target, credential_ref: 'vault:links/test' })).detail).toContain('oracle_check');
  });
  it('really tries to connect when the driver is not replaced', async () => {
    const outcome = await oracleConnection({ service })({ ...target, url: '//127.0.0.1:1/APPDB' });
    expect(outcome).toEqual({ passed: false, detail: expect.stringContaining('cannot be reached') });
  }, 30_000);
});

describe('reading the tables of an existing schema', () => {
  const found: Awaited<ReturnType<ReadDictionary>> = {
    columns: [
      ['ORDERS', 'ID', 'NUMBER', 22, 0, null, 19, 0, 'N'], ['ORDERS', 'TOTAL', 'NUMBER', 22, 0, null, 10, 2, 'Y'],
      ['ORDERS', 'NOTE', 'VARCHAR2', 800, 200, 'C', null, null, 'Y'], ['ORDERS', 'AT', 'TIMESTAMP(6)', 11, 0, null, null, 6, 'N'],
      ['ORDERS', 'CUSTOMER', 'NUMBER', 22, 0, null, null, 0, 'N'],
    ],
    keys: [['ORDERS', 'FK_C', 'R', 'CUSTOMER', 'CUSTOMERS'], ['ORDERS', 'PK_O', 'P', 'ID', null], ['ORDERS', 'UQ_O', 'U', 'NOTE', null], ['ORDERS', 'UQ_O', 'U', 'AT', null]],
  };
  it('gives tables, columns and keys', () => {
    expect(structureFrom('LINKS', found)).toEqual({ schema: 'LINKS', tables: [{
      name: 'ORDERS',
      columns: [
        { name: 'ID', type: 'NUMBER(19)', nullable: false }, { name: 'TOTAL', type: 'NUMBER(10,2)', nullable: true }, { name: 'NOTE', type: 'VARCHAR2(200 CHAR)', nullable: true },
        { name: 'AT', type: 'TIMESTAMP(6)', nullable: false }, { name: 'CUSTOMER', type: 'NUMBER(*,0)', nullable: false },
      ],
      primary_key: ['ID'], unique: [{ name: 'UQ_O', columns: ['NOTE', 'AT'] }], foreign_keys: [{ name: 'FK_C', columns: ['CUSTOMER'], references: 'CUSTOMERS' }],
    }] });
  });
  it('signs in as the user that may only read, and asks about the schema', async () => {
    let asked: unknown[] = [];
    const read: ReadDictionary = (login, owner) => { asked = [login.user, owner]; return Promise.resolve(found); };
    expect((await oracleTables({ service, read })({ ...target, login_user: 'LINKS_READ' })).tables).toHaveLength(1);
    expect(asked).toEqual(['LINKS_READ', 'LINKS']);
  });
  it('explains a failure and never repeats the password', async () => {
    const failing = (message: string) => oracleTables({ service, read: () => Promise.reject(new Error(message)) })(target);
    await expect(failing('ORA-01017: s3cret-word')).rejects.toThrow('The user name or the password is wrong');
    await expect(failing('refused s3cret-word')).rejects.toThrow('refused [redacted]');
    await expect(oracleTables({ service })({ ...target, credential_ref: 'vault:x' })).rejects.toThrow('credential store');
  });
  it('really tries to connect when the driver is not replaced', async () => {
    await expect(oracleTables({ service })({ ...target, url: '//127.0.0.1:1/APPDB' })).rejects.toThrow('cannot be reached');
  }, 30_000);
  it('is not told that a user for reading cannot create tables', async () => {
    expect((await test(() => Promise.resolve({ version: '19', canCreateTables: false }))({ ...target, login_user: 'LINKS_READ' })).detail).toBe('Signed in as LINKS_READ. Oracle 19 answered a test query.');
  });
});

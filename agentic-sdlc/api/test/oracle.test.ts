/** The built-in Oracle test, with the driver replaced. The credential store is the real one, under a service name of its own. */
import { Entry } from '@napi-rs/keyring';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { oracleConnection, type Query } from '../src/oracle.ts';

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

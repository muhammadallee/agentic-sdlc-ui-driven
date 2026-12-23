/**
 * The built-in Oracle test: signs in to the workspace's schema and asks the database one question.
 *
 * The password is read from this computer's credential store for the length of the test. It is never logged, stored
 * elsewhere or sent to the page. A workspace that names its own `oracle_check` command does not come here.
 */
import { Entry } from '@napi-rs/keyring';

export interface OracleTarget {
  url?: string | undefined;
  schema_ref: string;
  credential_ref: string;
}
export type OracleOutcome = { passed: boolean; detail: string };
/** What the test needs from the driver. Tests replace it. */
export type Query = (login: { user: string; password: string; connectString: string }) => Promise<{ version: string; canCreateTables: boolean }>;

const passwordFor = (service: string, name: string): string | null => {
  try {
    return new Entry(service, `oracle:${name}`).getPassword() || null;
  } catch {
    return null;
  }
};

/** What Oracle calls a problem says little to someone who does not know it by heart. */
const MEANINGS: [RegExp, string][] = [
  [/ORA-01017/, 'The user name or the password is wrong. The user name is the schema of this workspace.'],
  [/ORA-28000/, 'The account is locked. A database administrator has to unlock it.'],
  [/ORA-28001/, 'The password has expired.'],
  [/ORA-01045/, 'The account may not sign in. It needs the CREATE SESSION privilege.'],
  [/ORA-12514|NJS-518/, 'The server answers, but it does not know this service name.'],
  [/ORA-12541|NJS-503|NJS-511|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/, 'The database server cannot be reached. Check the host, the port, and whether you need a VPN.'],
  [/NJS-510|NJS-521|ETIMEDOUT/, 'The database server did not answer in time. Check the host, the port, and whether you need a VPN.'],
];

const query: Query = async (login) => {
  // Loaded only when a test runs. It speaks to Oracle by itself, so no Oracle client has to be installed.
  const { default: oracledb } = await import('oracledb');
  const connection = await oracledb.getConnection({ ...login, connectTimeout: 15, transportConnectTimeout: 10 });
  try {
    connection.callTimeout = 15_000;
    await connection.execute('SELECT 1 FROM dual');
    const granted = await connection.execute<[number]>("SELECT COUNT(*) FROM session_privs WHERE privilege = 'CREATE TABLE'");
    return { version: connection.oracleServerVersionString, canCreateTables: (granted.rows?.[0]?.[0] ?? 0) > 0 };
  } finally {
    await connection.close().catch(() => undefined);
  }
};

export function oracleConnection(options: { service?: string; query?: Query } = {}): (target: OracleTarget) => Promise<OracleOutcome> {
  const service = options.service ?? process.env.AGENTIC_SDLC_KEYRING_SERVICE ?? 'agentic-sdlc';
  return async (target) => {
    const failed = (detail: string) => ({ passed: false, detail });
    if (!target.url) return failed('The address of the database is missing. An owner adds the URL in Settings, under Oracle database.');
    const [, kind, name = ''] = /^([\w-]+):(.+)$/.exec(target.credential_ref) ?? [];
    if (kind !== 'os-keychain') return failed('This test can only read a password from the credential store of this computer. Use a pointer that starts with os-keychain: or name your own command as oracle_check.');
    const password = passwordFor(service, name);
    if (!password) return failed(`No password is stored on this computer under ${name}. Store it with: node scripts/oracle-password.mjs ${name}`);
    try {
      const { version, canCreateTables } = await (options.query ?? query)({ user: target.schema_ref, password, connectString: target.url.replace(/^jdbc:oracle:thin:@/, '') });
      return { passed: true, detail: `Signed in as ${target.schema_ref}. Oracle ${version} answered a test query.${canCreateTables ? '' : ' This account may not create tables, so it cannot run migrations.'}` };
    } catch (e) {
      const said = (e instanceof Error ? e.message : String(e)).split('\n')[0]?.replaceAll(password, '[redacted]').slice(0, 300) ?? '';
      const meaning = MEANINGS.find(([pattern]) => pattern.test(said))?.[1];
      return failed(meaning ? `${meaning} (${said})` : said);
    }
  };
}

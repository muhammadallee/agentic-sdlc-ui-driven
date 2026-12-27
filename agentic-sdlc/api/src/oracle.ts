/**
 * The built-in Oracle test: signs in to the workspace's schema and asks the database one question.
 *
 * The password is read from this computer's credential store for the length of the test. It is never logged, stored
 * elsewhere or sent to the page. A workspace that names its own `oracle_check` command does not come here.
 */
import { Entry } from '@napi-rs/keyring';
import type { ExistingTable, SchemaStructure } from '@agentic-sdlc/engine';

export interface OracleTarget {
  url?: string | undefined;
  schema_ref: string;
  /** The user that signs in, when it is not the schema itself. */
  login_user?: string | undefined;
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
  [/ORA-01017/, 'The user name or the password is wrong. The user name is the schema of this workspace, or the user that you entered for signing in.'],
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

type Login = Parameters<Query>[0];

/** How to sign in, or what is missing for it. */
function loginFor(service: string, target: OracleTarget): Login | string {
  if (!target.url) return 'The address of the database is missing. An owner adds the URL in Settings, under Oracle database.';
  const [, kind, name = ''] = /^([\w-]+):(.+)$/.exec(target.credential_ref) ?? [];
  if (kind !== 'os-keychain') return 'This can only read a password from the credential store of this computer. Use a pointer that starts with os-keychain: or, for the test alone, name your own command as oracle_check.';
  const password = passwordFor(service, name);
  if (!password) return `No password is stored on this computer under ${name}. Store it with: node scripts/oracle-password.mjs ${name}`;
  return { user: target.login_user ?? target.schema_ref, password, connectString: target.url.replace(/^jdbc:oracle:thin:@/, '') };
}

/** What went wrong in plain words, never with the password in it. */
function explained(e: unknown, password: string): string {
  const said = (e instanceof Error ? e.message : String(e)).split('\n')[0]?.replaceAll(password, '[redacted]').slice(0, 300) ?? '';
  const meaning = MEANINGS.find(([pattern]) => pattern.test(said))?.[1];
  return meaning ? `${meaning} (${said})` : said;
}

/** What the data dictionary says about the tables of one schema. */
export interface Dictionary {
  /** Table, column, type, length in bytes, length in characters, `C` or `B`, precision, scale, `Y` or `N`. */
  columns: [string, string, string, number | null, number | null, string | null, number | null, number | null, string][];
  /** Table, constraint, `P`, `U` or `R`, column, and for `R` the table that is referred to. */
  keys: [string, string, string, string, string | null][];
}
/** Asks the data dictionary. Tests replace it. */
export type ReadDictionary = (login: Login, owner: string) => Promise<Dictionary>;

const MOST_ROWS = 100_000;
const COLUMNS = `SELECT c.table_name, c.column_name, c.data_type, c.data_length, c.char_length, c.char_used, c.data_precision, c.data_scale, c.nullable
  FROM all_tab_columns c JOIN all_tables t ON t.owner = c.owner AND t.table_name = c.table_name
  WHERE c.owner = UPPER(:owner) AND t.nested = 'NO' AND t.secondary = 'N' AND t.table_name NOT LIKE 'BIN$%'
  ORDER BY c.table_name, c.column_id`;
const KEYS = `SELECT c.table_name, c.constraint_name, c.constraint_type, cc.column_name, r.table_name
  FROM all_constraints c
  JOIN all_cons_columns cc ON cc.owner = c.owner AND cc.constraint_name = c.constraint_name AND cc.table_name = c.table_name
  LEFT JOIN all_constraints r ON r.owner = c.r_owner AND r.constraint_name = c.r_constraint_name
  WHERE c.owner = UPPER(:owner) AND c.constraint_type IN ('P', 'U', 'R')
  ORDER BY c.table_name, c.constraint_name, cc.position`;

const dictionary: ReadDictionary = async (login, owner) => {
  const { default: oracledb } = await import('oracledb');
  const connection = await oracledb.getConnection({ ...login, connectTimeout: 15, transportConnectTimeout: 10 });
  try {
    connection.callTimeout = 60_000;
    // The database itself then refuses any change, and both questions see the same moment.
    await connection.execute('SET TRANSACTION READ ONLY');
    const rows = async <T>(sql: string): Promise<T[]> => {
      const found = (await connection.execute<T>(sql, { owner }, { maxRows: MOST_ROWS + 1, outFormat: oracledb.OUT_FORMAT_ARRAY })).rows ?? [];
      // Half a schema must never look like a whole one.
      if (found.length > MOST_ROWS) throw new Error('This schema has more columns than can be read here.');
      return found;
    };
    return { columns: await rows<Dictionary['columns'][number]>(COLUMNS), keys: await rows<Dictionary['keys'][number]>(KEYS) };
  } finally {
    await connection.close().catch(() => undefined);
  }
};

function typeOf([, , type, bytes, characters, unit, precision, scale]: Dictionary['columns'][number]): string {
  if (type === 'VARCHAR2' || type === 'CHAR') return `${type}(${characters ?? bytes} ${unit === 'C' ? 'CHAR' : 'BYTE'})`;
  if (type === 'NVARCHAR2' || type === 'NCHAR') return `${type}(${characters})`;
  if (type === 'RAW') return `RAW(${bytes})`;
  if (type === 'FLOAT') return precision === null ? type : `FLOAT(${precision})`;
  if (type === 'NUMBER') return precision === null ? (scale === 0 ? 'NUMBER(*,0)' : type) : `NUMBER(${precision}${scale ? `,${scale}` : ''})`;
  return type;
}

/** Tables, columns and keys, from what the data dictionary says. */
export function structureFrom(schema: string, { columns, keys }: Dictionary): SchemaStructure {
  const tables = new Map<string, ExistingTable>();
  for (const row of columns) {
    const table = tables.get(row[0]) ?? { name: row[0], columns: [], primary_key: [], unique: [], foreign_keys: [] };
    table.columns.push({ name: row[1], type: typeOf(row), nullable: row[8] === 'Y' });
    tables.set(row[0], table);
  }
  for (const [name, constraint, kind, column, references] of keys) {
    const table = tables.get(name);
    if (!table) continue;
    if (kind === 'P') table.primary_key.push(column);
    else if (kind === 'U') {
      const key = table.unique.find((k) => k.name === constraint);
      if (key) key.columns.push(column);
      else table.unique.push({ name: constraint, columns: [column] });
    } else {
      const key = table.foreign_keys.find((k) => k.name === constraint);
      if (key) key.columns.push(column);
      else table.foreign_keys.push({ name: constraint, columns: [column], references: references ?? 'a table that this user may not see' });
    }
  }
  return { schema, tables: [...tables.values()] };
}

/** Reads the structure of the workspace's schema. Only the data dictionary is asked, so no row of a table is read. */
export function oracleTables(options: { service?: string; read?: ReadDictionary } = {}): (target: OracleTarget) => Promise<SchemaStructure> {
  const service = options.service ?? process.env.AGENTIC_SDLC_KEYRING_SERVICE ?? 'agentic-sdlc';
  return async (target) => {
    const login = loginFor(service, target);
    if (typeof login === 'string') throw new Error(login);
    try {
      return structureFrom(target.schema_ref.toUpperCase(), await (options.read ?? dictionary)(login, target.schema_ref));
    } catch (e) {
      throw new Error(explained(e, login.password));
    }
  };
}

export function oracleConnection(options: { service?: string; query?: Query } = {}): (target: OracleTarget) => Promise<OracleOutcome> {
  const service = options.service ?? process.env.AGENTIC_SDLC_KEYRING_SERVICE ?? 'agentic-sdlc';
  return async (target) => {
    const failed = (detail: string) => ({ passed: false, detail });
    const login = loginFor(service, target);
    if (typeof login === 'string') return failed(login);
    try {
      const { version, canCreateTables } = await (options.query ?? query)(login);
      // A user of its own is there to read, so that it cannot create tables is as it should be.
      return { passed: true, detail: `Signed in as ${login.user}. Oracle ${version} answered a test query.${canCreateTables || target.login_user ? '' : ' This account may not create tables, so it cannot run migrations.'}` };
    } catch (e) {
      return failed(explained(e, login.password));
    }
  };
}

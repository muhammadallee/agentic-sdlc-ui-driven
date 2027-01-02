/** The execution journal. One engine process owns the file for as long as it is open. */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { EngineError } from '../engine/errors.ts';

export type Db = Database.Database;

const schema = `
CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS iterations (id TEXT PRIMARY KEY, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL, occurred_at TEXT NOT NULL, workspace_id TEXT NOT NULL, iteration_id TEXT,
  actor_id TEXT NOT NULL, actor_role TEXT NOT NULL, revision INTEGER NOT NULL,
  simulated INTEGER NOT NULL, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS idempotency (key TEXT PRIMARY KEY, request_hash TEXT NOT NULL, response TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, iteration_id TEXT NOT NULL, phase TEXT NOT NULL, generation INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'interrupted')),
  error TEXT, started_at TEXT NOT NULL, ended_at TEXT
);
CREATE INDEX IF NOT EXISTS jobs_by_phase ON jobs (iteration_id, phase, generation);
CREATE TABLE IF NOT EXISTS gitlab_bindings (
  workspace_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (workspace_id, key)
);
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY, iteration_id TEXT NOT NULL, phase TEXT NOT NULL, label TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'interrupted')),
  cost_usd REAL NOT NULL DEFAULT 0, error TEXT, started_at TEXT NOT NULL, ended_at TEXT
);
CREATE INDEX IF NOT EXISTS agent_runs_by_iteration ON agent_runs (iteration_id);
CREATE TABLE IF NOT EXISTS releases (id TEXT PRIMARY KEY, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gate_views (
  iteration_id TEXT NOT NULL, path TEXT NOT NULL, sha256 TEXT NOT NULL, actor_id TEXT NOT NULL, viewed_at TEXT NOT NULL,
  PRIMARY KEY (iteration_id, path, sha256, actor_id)
);
CREATE TABLE IF NOT EXISTS requirement_results (iteration_id TEXT NOT NULL, doc TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS requirement_results_by_iteration ON requirement_results (iteration_id);
CREATE TABLE IF NOT EXISTS services (id TEXT PRIMARY KEY, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS service_contracts (
  service_id TEXT NOT NULL, version INTEGER NOT NULL, source TEXT NOT NULL CHECK (source IN ('code', 'design', 'person')),
  iteration_id TEXT, created_at TEXT NOT NULL, document TEXT NOT NULL, PRIMARY KEY (service_id, version)
);
PRAGMA user_version = 1;
`;

export function openJournal(dataDir: string): Db {
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(join(dataDir, 'journal.db'), { timeout: 250 });
  try {
    db.pragma('locking_mode = EXCLUSIVE');
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    // The first write acquires the exclusive lock, which is then held until close().
    db.exec(`BEGIN EXCLUSIVE; ${schema} COMMIT;`);
  } catch (e) {
    db.close();
    if (e instanceof Database.SqliteError && e.code.startsWith('SQLITE_BUSY')) {
      throw new EngineError('locked', 'another engine process already owns this data directory');
    }
    throw e;
  }
  return db;
}

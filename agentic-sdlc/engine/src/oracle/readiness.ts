/** Sanitised Oracle readiness for a workspace (plan section 5.4). Never touches credentials. */
import type { z } from 'zod';
import type { OracleProfileRef } from '../contracts/index.ts';
import { ORACLE_URL } from '../contracts/oracle-url.ts';

/** The last run of the check a person configured for the workspace. */
export interface OracleCheck {
  passed: boolean;
  checked_at: string;
  /** The profile it ran against, so a changed profile is not trusted on an old pass. */
  profile_id: string;
  detail: string;
}

export interface OracleReadiness {
  database_engine: 'oracle';
  status: 'NOT_CONFIGURED' | 'READY' | 'BLOCKED';
  profile: Omit<z.infer<typeof OracleProfileRef>, 'credential_ref' | 'schema_version'> | null;
  reasons: string[];
  /** What the last check said when it passed. */
  detail?: string;
  /** When the check last ran, or null. */
  checked_at: string | null;
}

export function oracleReadiness(profile: z.infer<typeof OracleProfileRef> | null, check: OracleCheck | null = null): OracleReadiness {
  if (!profile) {
    return { database_engine: 'oracle', status: 'NOT_CONFIGURED', profile: null, reasons: ['No Oracle database is linked to this workspace.'], checked_at: null };
  }
  const { profile_id, oracle_version, service_name, environment, schema_ref, login_user, url } = profile;
  // An earlier version could store an address with a password in it. That is never shown or used.
  const safe = !url || ORACLE_URL.test(url);
  const shown = { profile_id, oracle_version, service_name, environment, schema_ref, ...(login_user ? { login_user } : {}), ...(url && safe ? { url } : {}) };
  const blocked = (reason: string) => ({ database_engine: 'oracle' as const, status: 'BLOCKED' as const, profile: shown, reasons: [reason], checked_at: check?.checked_at ?? null });
  if (!safe) return blocked('The stored address of the database is not a plain host, port and service. Enter it again in Settings, without a user name or password.');
  if (!check) return blocked('The connection has not been tested yet.');
  if (check.profile_id !== profile.profile_id) return blocked('The database details changed after the last test. Test the connection again.');
  if (!check.passed) return blocked(`The last test failed: ${check.detail}`);
  return { database_engine: 'oracle', status: 'READY', profile: shown, reasons: [], detail: check.detail, checked_at: check.checked_at };
}

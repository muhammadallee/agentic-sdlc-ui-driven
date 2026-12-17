/** Sanitised Oracle readiness for a workspace (plan section 5.4). Never touches credentials. */
import type { z } from 'zod';
import type { OracleProfileRef } from '../contracts/index.ts';

export interface OracleReadiness {
  database_engine: 'oracle';
  status: 'NOT_CONFIGURED' | 'READY' | 'BLOCKED';
  profile: Omit<z.infer<typeof OracleProfileRef>, 'credential_ref' | 'schema_version'> | null;
  reasons: string[];
}

export function oracleReadiness(profile: z.infer<typeof OracleProfileRef> | null): OracleReadiness {
  if (!profile) {
    return { database_engine: 'oracle', status: 'NOT_CONFIGURED', profile: null, reasons: ['No Oracle profile is linked to this workspace.'] };
  }
  const { profile_id, oracle_version, service_name, environment, schema_ref } = profile;
  return {
    database_engine: 'oracle',
    status: 'BLOCKED',
    profile: { profile_id, oracle_version, service_name, environment, schema_ref },
    reasons: ['No connection or migration test has run against this profile.'],
  };
}

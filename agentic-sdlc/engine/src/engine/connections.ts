/**
 * The GitLab server and the Oracle database that every workspace shares. A workspace adds only what is its own:
 * its group and projects, and its schema and credential.
 */
import { z } from 'zod';
import { OracleProfileRef } from '../contracts/index.ts';

const text = z.string().trim().min(1).max(200);

export const SharedGitLab = z.strictObject({
  base_url: text,
  parent_group: text.regex(/^[A-Za-z0-9][\w.-]*(\/[A-Za-z0-9][\w.-]*)*$/, 'enter a group path such as my-org/products'),
});
/** Host, port and service. A user name or password in front of the @ does not match, so it can never be stored. */
const ORACLE_URL = /^(?:jdbc:oracle:thin:@)?(?:(?:tcps?:)?\/\/)?[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?:\d{1,5}\/([\w.$#-]+)$/;
const service = (url: string) => ORACLE_URL.exec(url)?.[1]?.toLowerCase();

const OracleServer = z.strictObject({
  /** Missing on settings saved before there was a field for it. */
  url: text.regex(ORACLE_URL, 'enter host, port and service without a user name or password, such as jdbc:oracle:thin:@//db.example.com:1521/APPDB').optional(),
  oracle_version: text,
  service_name: text,
  environment: OracleProfileRef.shape.environment,
});
export const SharedOracle = OracleServer.refine((o) => !o.url || service(o.url) === o.service_name.toLowerCase(), { path: ['service_name'], error: 'the service name is not the one in the URL' });
export const ConnectionsPatch = z.strictObject({ gitlab: SharedGitLab.optional(), oracle: SharedOracle.optional() });
export const WorkspaceDatabase = z.strictObject({
  schema_ref: text,
  /** Left out to keep the one that is stored. It is never sent to the page. */
  credential_ref: OracleProfileRef.shape.credential_ref.optional(),
});

export type SharedGitLab = z.output<typeof SharedGitLab>;
export type SharedOracle = z.output<typeof SharedOracle>;

export interface Connections {
  gitlab: SharedGitLab | null;
  oracle: SharedOracle | null;
  /** What existing workspaces already use, offered while nothing is shared yet. */
  suggested: { gitlab_url: string | null; oracle: SharedOracle | null };
  /** How many workspaces have a database, and so are affected when the shared one changes. */
  workspaces_with_database: number;
}
export interface GitLabCheck {
  /** Whether everything a new workspace needs is in place. */
  ok: boolean;
  steps: { name: string; ok: boolean; detail: string }[];
}

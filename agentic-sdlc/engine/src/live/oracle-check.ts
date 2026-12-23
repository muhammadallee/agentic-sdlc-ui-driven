/**
 * Runs the Oracle check a person configured for a workspace (plan section 5.4): a command that connects to the approved
 * Oracle instance and runs a migration, written by a person, which holds or reaches the credentials itself. This
 * service never sees them. Exit code 0 is a pass.
 */
import { execFile } from 'node:child_process';
import { checkEnvironment } from './check-environment.ts';
import { redactSecrets } from '../platform/redaction.ts';

export interface OracleCheckOutcome {
  passed: boolean;
  /** The end of what the command wrote, with credentials removed. */
  detail: string;
}

export function runOracleCheck(command: string[], options: { timeoutMs: number; cwd?: string; url?: string | undefined }): Promise<OracleCheckOutcome> {
  const [program, ...args] = command;
  if (!program) return Promise.resolve({ passed: false, detail: 'an empty command is configured' });
  return new Promise((resolve) => {
    execFile(program, args, { cwd: options.cwd ?? process.cwd(), env: { ...checkEnvironment(), ...(options.url ? { ORACLE_URL: options.url } : {}) }, timeout: options.timeoutMs, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      const tail = redactSecrets(`${stdout}\n${stderr}`.trim()).slice(-1500);
      if (!error) return resolve({ passed: true, detail: tail || 'The check finished without output.' });
      const why = error.killed ? `did not finish within ${Math.round(options.timeoutMs / 1000)}s` : typeof error.code === 'number' ? `exited with code ${error.code}` : `could not be run (${error.code ?? error.message})`;
      resolve({ passed: false, detail: tail ? `The check ${why}\n${tail}` : `The check ${why}` });
    });
  });
}

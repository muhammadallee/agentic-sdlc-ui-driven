import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { OracleReadiness } from '../types.ts';
import type { Role } from '../types.ts';
import { button, card } from './ui.ts';

const labels = { NOT_CONFIGURED: 'Not configured', READY: 'Ready', BLOCKED: 'Blocked' };
const styles = {
  NOT_CONFIGURED: 'bg-surface-sunken text-foreground-muted border border-border',
  READY: 'bg-success-muted text-on-success-muted',
  BLOCKED: 'bg-danger-muted text-on-danger-muted',
};

export function OracleReadinessPanel({ workspaceId, role }: { workspaceId: string; role: Role }) {
  const [readiness, setReadiness] = useState<OracleReadiness | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    api.readiness(workspaceId).then(
      (r) => { if (!stale) setReadiness(r); },
      (e: Error) => { if (!stale) setError(e.message); },
    );
    return () => { stale = true; };
  }, [workspaceId]);

  function check() {
    if (checking) return;
    setChecking(true);
    setCheckError(null);
    api.runOracleCheck(workspaceId).then(setReadiness, (e: Error) => setCheckError(e.message)).finally(() => setChecking(false));
  }
  const canCheck = (role === 'owner' || role === 'operator') && readiness?.profile != null;

  return (
    <section aria-label="Oracle database readiness" className={`${card} flex flex-col gap-sm`}>
      <div className="flex items-center justify-between gap-sm">
        <h3 className="font-h3 text-h3 text-foreground">Oracle Database</h3>
        {readiness && <span className={`font-label text-label px-sm py-xs rounded-full ${styles[readiness.status]}`}>{labels[readiness.status]}</span>}
      </div>
      {error ? (
        <p role="alert" className="font-body text-body-sm text-on-danger-muted">Readiness could not be loaded: {error}</p>
      ) : !readiness ? (
        <p className="font-body text-body-sm text-foreground-muted">Loading readiness…</p>
      ) : (
        <>
          {readiness.profile && (
            <dl className="grid grid-cols-2 gap-xs font-body text-body-sm">
              <dt className="text-foreground-muted">Version</dt><dd>{readiness.profile.oracle_version}</dd>
              <dt className="text-foreground-muted">Service</dt><dd className="font-mono text-mono">{readiness.profile.service_name}</dd>
              <dt className="text-foreground-muted">Environment</dt><dd>{readiness.profile.environment}</dd>
              <dt className="text-foreground-muted">Schema</dt><dd className="font-mono text-mono">{readiness.profile.schema_ref}</dd>
            </dl>
          )}
          <ul className="font-body text-body-sm text-foreground-muted flex flex-col gap-xs">
            {readiness.reasons.map((r) => <li key={r}>{r}</li>)}
          </ul>
          {readiness.checked_at && <p className="font-body text-body-sm text-foreground-muted">Last checked {new Date(readiness.checked_at).toLocaleString()}</p>}
          {checkError && <p role="alert" className="font-body text-body-sm text-on-danger-muted">The check could not be run: {checkError}</p>}
          {canCheck && (
            <button type="button" className={`${button.secondary} self-start`} disabled={checking} onClick={check}>
              {checking ? 'Checking…' : 'Run the Oracle check'}
            </button>
          )}
        </>
      )}
    </section>
  );
}

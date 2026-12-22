import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { OracleReadiness, Role, SharedOracle } from '../types.ts';
import { button, card, field, note } from './ui.ts';

const labels = { NOT_CONFIGURED: 'Not configured', READY: 'Ready', BLOCKED: 'Blocked' };
const styles = {
  NOT_CONFIGURED: 'bg-surface-sunken text-foreground-muted border border-border',
  READY: 'bg-success-muted text-on-success-muted',
  BLOCKED: 'bg-danger-muted text-on-danger-muted',
};

function DatabaseForm({ workspaceId, current, onSaved, onClose }: { workspaceId: string; current: OracleReadiness['profile']; onSaved: (r: OracleReadiness) => void; onClose: () => void }) {
  const [schema, setSchema] = useState(current?.schema_ref ?? '');
  const [credential, setCredential] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form aria-label="Oracle database" className="flex flex-col gap-md" onSubmit={(e) => {
      e.preventDefault();
      setBusy(true);
      setError(null);
      api.linkDatabase(workspaceId, { schema_ref: schema.trim(), ...(credential.trim() ? { credential_ref: credential.trim() } : {}) }).then(onSaved, (reason: Error) => { setError(reason.message); setBusy(false); });
    }}>
      <label className="flex flex-col gap-xs font-label text-label text-foreground">Schema
        <input className={field} required value={schema} disabled={busy} onChange={(e) => setSchema(e.target.value)} />
      </label>
      <label className="flex flex-col gap-xs font-label text-label text-foreground">Where the password is kept
        <input className={field} required={!current} value={credential} disabled={busy} onChange={(e) => setCredential(e.target.value)} />
        <span className={note}>A pointer such as os-keychain:links-test or vault:links/test. Never the password itself.{current && ' Leave it empty to keep the one that is stored.'}</span>
      </label>
      {error && <p role="alert" className="font-body text-body-sm text-on-danger-muted">The database was not saved: {error}</p>}
      <div className="flex flex-wrap gap-sm">
        <button type="submit" className={button.primary} disabled={busy}>Save database</button>
        <button type="button" className={button.secondary} disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/** The database of one workspace: its own schema and credential on the server that Settings describes. */
export function OracleReadinessPanel({ workspaceId, role, shared, onOpenSettings }: { workspaceId: string; role: Role; shared: SharedOracle | null; onOpenSettings: () => void }) {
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
  const [editing, setEditing] = useState(false);
  const mayChange = role === 'owner' || role === 'operator';
  const canCheck = mayChange && !editing && readiness?.profile != null;

  return (
    <section aria-label="Oracle database readiness" className={`${card} flex flex-col gap-md`}>
      <div className="flex items-center justify-between gap-sm">
        <h3 className="font-h3 text-h3 text-foreground">Oracle database</h3>
        {readiness && <span className={`font-label text-label px-sm py-xs rounded-full ${styles[readiness.status]}`}>{labels[readiness.status]}</span>}
      </div>
      {error ? (
        <p role="alert" className="font-body text-body-sm text-on-danger-muted">Readiness could not be loaded: {error}</p>
      ) : !readiness ? (
        <p className="font-body text-body-sm text-foreground-muted">Loading readiness…</p>
      ) : (
        <>
          {readiness.profile && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-xl gap-y-xs font-body text-body-sm">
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
          <div className="flex flex-wrap gap-sm">
          {canCheck && (
            <button type="button" className={button.secondary} disabled={checking} onClick={check}>
              {checking ? 'Checking…' : 'Run the Oracle check'}
            </button>
          )}
          {shared && mayChange && !editing && !checking && (
            <button type="button" className={button.secondary} onClick={() => setEditing(true)}>{readiness.profile ? 'Change the schema' : 'Add the schema'}</button>
          )}
          {!shared && <button type="button" className={button.secondary} onClick={onOpenSettings}>Open Oracle settings</button>}
          </div>
          {!shared && <p className={note}>The Oracle server is the same for every workspace. Describe it once in Settings, then add this workspace’s schema here.</p>}
          {editing && <DatabaseForm workspaceId={workspaceId} current={readiness.profile} onSaved={(r) => { setReadiness(r); setCheckError(null); setEditing(false); }} onClose={() => setEditing(false)} />}
        </>
      )}
    </section>
  );
}

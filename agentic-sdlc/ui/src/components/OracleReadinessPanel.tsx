import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { OracleProfile, OracleReadiness } from '../types.ts';
import type { Role } from '../types.ts';
import { button, card, field } from './ui.ts';

const labels = { NOT_CONFIGURED: 'Not configured', READY: 'Ready', BLOCKED: 'Blocked' };
const styles = {
  NOT_CONFIGURED: 'bg-surface-sunken text-foreground-muted border border-border',
  READY: 'bg-success-muted text-on-success-muted',
  BLOCKED: 'bg-danger-muted text-on-danger-muted',
};

const fields = [
  { key: 'profile_id', label: 'Name', hint: 'What you call this database, for example links-test' },
  { key: 'oracle_version', label: 'Oracle version', hint: '' },
  { key: 'service_name', label: 'Service name', hint: '' },
  { key: 'schema_ref', label: 'Schema', hint: '' },
  { key: 'credential_ref', label: 'Where the password is kept', hint: 'A pointer such as os-keychain:links-test or vault:links/test. Never the password itself' },
] as const;

function DatabaseForm({ workspaceId, current, onSaved, onClose }: { workspaceId: string; current: OracleReadiness['profile']; onSaved: (r: OracleReadiness) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<OracleProfile>({
    schema_version: 1, profile_id: current?.profile_id ?? '', oracle_version: current?.oracle_version ?? '19c', service_name: current?.service_name ?? '',
    environment: (current?.environment as OracleProfile['environment'] | undefined) ?? 'test', schema_ref: current?.schema_ref ?? '', credential_ref: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form aria-label="Oracle database" className="flex flex-col gap-md" onSubmit={(e) => {
      e.preventDefault();
      setBusy(true);
      setError(null);
      api.linkOracleProfile(workspaceId, draft).then(onSaved, (reason: Error) => { setError(reason.message); setBusy(false); });
    }}>
      {fields.map(({ key, label, hint }) => (
        <label key={key} className="flex flex-col gap-xs font-label text-label text-foreground">{label}
          <input className={field} required value={draft[key]} disabled={busy} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
          {hint && <span className="font-body text-body-sm text-foreground-muted">{hint}</span>}
        </label>
      ))}
      <label className="flex flex-col gap-xs font-label text-label text-foreground">Environment
        <select className={field} value={draft.environment} disabled={busy} onChange={(e) => setDraft({ ...draft, environment: e.target.value as OracleProfile['environment'] })}>
          <option value="dev">Development</option>
          <option value="test">Test</option>
          <option value="staging">Staging</option>
        </select>
      </label>
      {error && <p role="alert" className="font-body text-body-sm text-on-danger-muted">The database was not saved: {error}</p>}
      <div className="flex flex-wrap gap-sm">
        <button type="submit" className={button.primary} disabled={busy}>Save database</button>
        <button type="button" className={button.secondary} disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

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
  const [editing, setEditing] = useState(false);
  const mayChange = role === 'owner' || role === 'operator';
  const canCheck = mayChange && !editing && readiness?.profile != null;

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
          {mayChange && !editing && !checking && (
            <button type="button" className={`${button.secondary} self-start`} onClick={() => setEditing(true)}>{readiness.profile ? 'Change the database' : 'Add the database'}</button>
          )}
          {editing && <DatabaseForm workspaceId={workspaceId} current={readiness.profile} onSaved={(r) => { setReadiness(r); setCheckError(null); setEditing(false); }} onClose={() => setEditing(false)} />}
        </>
      )}
    </section>
  );
}

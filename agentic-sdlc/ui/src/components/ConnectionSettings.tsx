import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api.ts';
import type { Connections, GitLabCheck, SharedOracle } from '../types.ts';
import { Select } from './Select.tsx';
import { button, field, note } from './ui.ts';

interface Props { connections: Connections; isOwner: boolean; onSaved: (c: Connections) => void }
const label = 'flex flex-col gap-xs font-label text-label text-foreground';

function useSaving(onSaved: (c: Connections) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = (patch: Parameters<typeof api.setConnections>[0]) => {
    setBusy(true);
    setError(null);
    api.setConnections(patch).then(onSaved, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  return { busy, error, save };
}

export function GitLabSettings({ connections, isOwner, onSaved }: Props) {
  const stored = connections.gitlab;
  const [url, setUrl] = useState(stored?.base_url ?? connections.suggested.gitlab_url ?? '');
  const [parent, setParent] = useState(stored?.parent_group ?? '');
  const [check, setCheck] = useState<GitLabCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const { busy, error, save } = useSaving((c) => { onSaved(c); setUrl(c.gitlab?.base_url ?? ''); setParent(c.gitlab?.parent_group ?? ''); });
  const dirty = url.trim() !== (stored?.base_url ?? '') || parent.trim() !== (stored?.parent_group ?? '');
  const edit = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => { set(e.target.value); setCheck(null); };
  return (
    <form className="flex flex-col gap-lg max-w-[720px]" aria-label="GitLab" onSubmit={(e) => { e.preventDefault(); save({ gitlab: { base_url: url.trim(), parent_group: parent.trim() } }); }}>
      <p className="font-body text-body text-foreground-muted">Every workspace uses this server and creates its projects under this group. Workspaces that already have projects keep them.</p>
      <label className={label}>GitLab URL
        <input className={field} required placeholder="For example https://gitlab.example.com" value={url} disabled={!isOwner || busy} onChange={edit(setUrl)} />
      </label>
      <label className={label}>Parent group
        <input className={field} required placeholder="For example my-org/products" value={parent} disabled={!isOwner || busy} onChange={edit(setParent)} />
        <span className={note}>It has to exist already. Each workspace gets its own group inside it.</span>
      </label>
      <p className={note}>The access token stays in this computer’s credential store and is never entered here. Store it with <span className="font-mono text-foreground">node scripts/gitlab-token.mjs</span>.</p>
      {error && <p role="alert" className="font-body text-body-sm text-on-danger-muted">The change was not saved: {error}</p>}
      <div className="flex flex-wrap gap-sm">
        {isOwner && <button type="submit" className={button.primary} disabled={!dirty || busy}>Save GitLab settings</button>}
        {isOwner && <button type="button" className={button.secondary} disabled={!stored || dirty || checking} onClick={() => {
          setChecking(true);
          setCheckError(null);
          api.checkGitLab().then(setCheck, (e: Error) => setCheckError(e.message)).finally(() => setChecking(false));
        }}>{checking ? 'Checking GitLab…' : 'Check the connection'}</button>}
      </div>
      {checkError && <p role="alert" className="font-body text-body-sm text-on-danger-muted">The check could not be run: {checkError}</p>}
      {check && (
        <ul aria-label="Connection check" className="divide-y divide-border border-y border-border">
          {check.steps.map((s) => (
            <li key={s.name} className="flex items-start gap-md py-sm">
              {s.ok ? <Check size={18} className="text-on-success-muted shrink-0" aria-hidden="true" /> : <X size={18} className="text-on-danger-muted shrink-0" aria-hidden="true" />}
              <span className="min-w-0"><span className="block font-label text-label text-foreground">{s.name}<span className="sr-only">: {s.ok ? 'passed' : 'failed'}</span></span><span className={`block ${note} break-words`}>{s.detail}</span></span>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}

const environments = [{ value: 'dev', label: 'Development' }, { value: 'test', label: 'Test' }, { value: 'staging', label: 'Staging' }];

export function OracleSettings({ connections, isOwner, onSaved }: Props) {
  const stored = connections.oracle;
  const [draft, setDraft] = useState<SharedOracle>(stored ?? connections.suggested.oracle ?? { oracle_version: '19c', service_name: '', environment: 'test' });
  const { busy, error, save } = useSaving(onSaved);
  const n = connections.workspaces_with_database;
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored);
  return (
    <form className="flex flex-col gap-lg max-w-[720px]" aria-label="Oracle server" onSubmit={(e) => { e.preventDefault(); save({ oracle: draft }); }}>
      <p className="font-body text-body text-foreground-muted">The database server every workspace uses. Each workspace adds its own schema and credential on its page.</p>
      <label className={label}>Service name
        <input className={field} required placeholder="For example FREEPDB1" value={draft.service_name} disabled={!isOwner || busy} onChange={(e) => setDraft({ ...draft, service_name: e.target.value })} />
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-lg">
        <label className={label}>Oracle version
          <input className={field} required value={draft.oracle_version} disabled={!isOwner || busy} onChange={(e) => setDraft({ ...draft, oracle_version: e.target.value })} />
        </label>
        <div className="flex flex-col gap-xs">
          <label htmlFor="oracle-environment" className="font-label text-label text-foreground">Environment</label>
          <Select id="oracle-environment" value={draft.environment} disabled={!isOwner || busy} options={environments} onChange={(v) => setDraft({ ...draft, environment: v as SharedOracle['environment'] })} />
        </div>
      </div>
      {n > 0 && dirty && <p className="bg-warning-muted text-on-warning-muted rounded-md p-md font-body text-body-sm">{n === 1 ? '1 workspace uses' : `${n} workspaces use`} this database. After a change, its Oracle check has to be run again.</p>}
      {error && <p role="alert" className="font-body text-body-sm text-on-danger-muted">The change was not saved: {error}</p>}
      {isOwner && <div><button type="submit" className={button.primary} disabled={!dirty || busy}>Save Oracle settings</button></div>}
    </form>
  );
}

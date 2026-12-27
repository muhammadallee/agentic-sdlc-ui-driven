import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { ExistingTable, Iteration, OracleReadiness, Role, SharedUse, TablesView } from '../types.ts';
import { useConnections } from '../useConnections.ts';
import { FormError } from './FormError.tsx';
import { OracleReadinessPanel } from './OracleReadinessPanel.tsx';
import { button, card, note, sunken } from './ui.ts';

const answers: [SharedUse, string][] = [['yes', 'Yes'], ['no', 'No'], ['unknown', 'I don’t know']];

function Table({ table }: { table: ExistingTable }) {
  const keys = [
    ...(table.primary_key.length > 0 ? [`Primary key: ${table.primary_key.join(', ')}`] : []),
    ...table.unique.map((k) => `Unique: ${k.columns.join(', ')}`),
    ...table.foreign_keys.map((k) => `${k.columns.join(', ')} refers to ${k.references}`),
  ];
  return (
    <details className={sunken}>
      <summary className="font-label text-label text-foreground cursor-pointer break-all"><span className="font-mono">{table.name}</span> <span className="text-foreground-muted">{table.columns.length} {table.columns.length === 1 ? 'column' : 'columns'}</span></summary>
      <ul className="mt-sm flex flex-col gap-xs">
        {table.columns.map((c) => <li key={c.name} className="font-mono text-mono text-foreground break-all">{c.name} <span className="text-foreground-muted">{c.type}{c.nullable ? '' : ', required'}</span></li>)}
      </ul>
      {keys.length > 0 && <ul className={`mt-sm flex flex-col gap-xs ${note} break-words`}>{keys.map((k) => <li key={k}>{k}</li>)}</ul>}
    </details>
  );
}

/** Asks who else uses the schema, reads its structure, and shows it. What approving leads to is up to the page around it. */
function Tables({ iteration, may, view, ready, onRead }: { iteration: Iteration; may: boolean; view: TablesView | null; ready: boolean; onRead: (view: TablesView) => void }) {
  const [shared, setShared] = useState<SharedUse | null>(view?.shared ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = () => {
    if (!shared) return setError('Say first whether another system uses this schema.');
    setBusy(true);
    setError(null);
    api.readTables(iteration.id, shared).then(({ tables }) => { if (tables) onRead(tables); }, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const count = view?.structure.tables.length ?? 0;
  return (
    <>
      <fieldset className="flex flex-col gap-sm" disabled={!may || busy}>
        <legend className="font-label text-label text-foreground mb-xs">Does another system use this schema?</legend>
        <div className="flex flex-wrap gap-lg">
          {answers.map(([value, label]) => (
            <label key={value} className="flex items-center gap-sm font-body text-body-sm text-foreground">
              <input type="radio" name="shared-schema" checked={shared === value} onChange={() => { setShared(value); setError(null); }} />{label}
            </label>
          ))}
        </div>
      </fieldset>
      <FormError>{error}</FormError>
      <div className="flex flex-wrap items-center gap-md">
        <button type="button" className={button.secondary} disabled={!may || busy || !ready} onClick={read}>{busy ? 'Reading the tables…' : view ? 'Read the tables again' : 'Read the tables'}</button>
        <p className={`${note} flex-1 basis-64`}>{ready ? 'Reads the names of tables and columns, their types and the keys. It reads no rows and changes nothing.' : 'Connect the schema first.'}</p>
      </div>
      {view && (
        <div className="flex flex-col gap-sm">
          <h3 className="font-h3 text-h3 text-foreground">{view.structure.schema}: {count} {count === 1 ? 'table' : 'tables'}</h3>
          <p className={note}>Read {new Date(view.read_at).toLocaleString()}. How these tables are created and changed: {view.migrations ?? 'unknown'}</p>
          {count === 0 && <p className="font-body text-body-sm text-foreground">No table can be seen. Check the name of the schema, and that the user who signs in may read its tables.</p>}
          <div className="flex flex-col gap-xs max-h-96 overflow-y-auto" tabIndex={0} role="group" aria-label="Existing tables">
            {view.structure.tables.map((t) => <Table key={t.name} table={t} />)}
          </div>
        </div>
      )}
    </>
  );
}

function useTables(iterationId: string) {
  const [view, setView] = useState<TablesView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    api.tables(iterationId).then(({ tables }) => { if (current) setView(tables); }, (e: Error) => { if (current) setError(e.message); }).finally(() => { if (current) setLoaded(true); });
    return () => { current = false; };
  }, [iterationId]);
  return { view, setView, loaded, error };
}
const mayApprove = (role: Role) => role === 'owner' || role === 'approver';
const mayRead = (role: Role) => role !== 'viewer';

/** Before the design: work on data that exists already starts from its tables as they are. */
export function ExistingTablesPanel({ iteration, workspaceName, role, act, onOpenSettings }: { iteration: Iteration; workspaceName: string; role: Role; act: (fn: () => Promise<unknown>) => void; onOpenSettings: (section: 'gitlab' | 'oracle') => void }) {
  const { view, setView, loaded, error } = useTables(iteration.id);
  const { connections } = useConnections();
  const [readiness, setReadiness] = useState<OracleReadiness | null>(null);
  return (
    <section aria-labelledby="existing-tables" className={`${card} flex flex-col gap-md`}>
      <div>
        <h2 id="existing-tables" className="font-h2 text-h2 text-foreground">Look at the existing tables</h2>
        <p className={note}>This work uses data that exists already. The design starts from these tables, so they are read and approved first.</p>
      </div>
      <FormError>{error && `What was read before could not be loaded: ${error}`}</FormError>
      {connections && <OracleReadinessPanel key={view?.read_at ?? 'unread'} workspaceId={iteration.workspace_id} name={workspaceName} role={role} shared={connections.oracle} onOpenSettings={() => onOpenSettings('oracle')} onReadiness={setReadiness} />}
      {loaded && <Tables iteration={iteration} may={mayRead(role)} view={view} ready={Boolean(readiness?.profile)} onRead={setView} />}
      {view && (
        <div className="flex flex-wrap items-center justify-between gap-md pt-md border-t border-border">
          <p className={`${note} flex-1 basis-64`}>Approving changes nothing in the database. A later change to one of these tables is approved separately, by name.</p>
          <button type="button" className={button.accent} disabled={!mayApprove(role) || view.structure.tables.length === 0} onClick={() => act(() => api.approveTables(iteration.id, view.fingerprint, false, iteration.revision))}>Approve these tables</button>
        </div>
      )}
    </section>
  );
}

/** Before the build: the tables are no longer the ones that were approved. */
export function ChangedTables({ iteration, role, act, onDone }: { iteration: Iteration; role: Role; act: (fn: () => Promise<unknown>) => void; onDone: () => void }) {
  const [view, setView] = useState<TablesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shared] = useState(iteration.tables?.shared ?? 'unknown');
  useEffect(() => {
    let current = true;
    api.readTables(iteration.id, shared).then(({ tables }) => { if (current) setView(tables); }, (e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [iteration.id, shared]);
  const approve = (redesign: boolean) => {
    if (!view) return;
    act(async () => {
      const result = await api.approveTables(iteration.id, view.fingerprint, redesign, iteration.revision);
      onDone();
      return result;
    });
  };
  return (
    <div className="flex flex-col gap-md">
      <FormError>{error}</FormError>
      {!view && !error && <p role="status" className={note}>Reading the tables…</p>}
      {view && (
        <>
          <p className="font-body text-body-sm text-foreground">{view.differences.length > 0 ? 'Since you approved the tables, this changed:' : 'The tables are as you approved them.'}</p>
          {view.differences.length > 0 && (
            <>
              <ul className={`${sunken} list-disc pl-xl flex flex-col gap-xs font-body text-body-sm text-foreground break-words max-h-80 overflow-y-auto`} tabIndex={0} aria-label="What changed">{view.differences.map((d) => <li key={d}>{d}</li>)}</ul>
              <p className={note}>The design was made for the tables as they were. If it still fits, approve them as they are now. If not, have it made again: its approval and that of the plan are withdrawn, and the agents’ work on them costs money again.</p>
              <div className="flex flex-wrap gap-sm">
                <button type="button" className={button.primary} disabled={!mayApprove(role)} onClick={() => approve(false)}>Approve the tables as they are now</button>
                <button type="button" className={button.secondary} disabled={!mayApprove(role)} onClick={() => approve(true)}>Approve them and design again</button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** At the gate: each table that was there before and would change, approved by its name. */
export function TableApprovals({ iteration, approved, canDecide, onChange }: { iteration: Iteration; approved: string[]; canDecide: boolean; onChange: (tables: string[]) => void }) {
  const changes = iteration.table_changes?.changes ?? [];
  const names = [...new Set(changes.map((c) => c.table))];
  const shared = iteration.tables?.shared;
  return (
    <fieldset className={`${sunken} flex flex-col gap-md`} disabled={!canDecide}>
      <legend className="font-label text-label text-foreground">Changes to existing tables</legend>
      {shared !== 'no' && <p className="font-body text-body-sm text-foreground">{shared === 'yes' ? 'Another system uses this schema.' : 'It is not known whether another system uses this schema.'} Ask its owner before you approve a change.</p>}
      {names.map((name) => (
        <label key={name} className="flex items-start gap-sm">
          <input type="checkbox" className="mt-xs" aria-label={`Approve the change to ${name}`} checked={approved.includes(name)} onChange={(e) => onChange(e.target.checked ? [...approved, name] : approved.filter((t) => t !== name))} />
          <span className="flex flex-col min-w-0">
            <span className="font-mono text-mono text-foreground break-all">{name}</span>
            {changes.filter((c) => c.table === name).map((c) => <span key={c.change} className={`${note} break-words`}>{c.change} {c.why}</span>)}
          </span>
        </label>
      ))}
      <p id="tables-first" className={note}>Approve each of them by name. The change is written and tested here, and never run against the real database.</p>
    </fieldset>
  );
}

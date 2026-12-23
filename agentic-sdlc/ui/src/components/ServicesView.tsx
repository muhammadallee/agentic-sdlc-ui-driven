import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.ts';
import { operationsOf, type Field, type Operation } from '../openapi.ts';
import type { Iteration, Role, Service, ServiceDetail } from '../types.ts';
import { FilePicker } from './FilePicker.tsx';
import { Modal } from './Modal.tsx';
import { button, card, field, note, page, sunken } from './ui.ts';

const changes = { created: 'Created', extended: 'Extended', linked: 'Added from existing source', edited: 'Corrected' };
const sources = { code: 'read from the merged code', design: 'from the approved design', person: 'entered by a person' };
const isWeb = (address: string) => /^https?:\/\//i.test(address);

function Address({ value }: { value: string }) {
  return isWeb(value) ? <a className="text-primary underline break-all" href={value} target="_blank" rel="noreferrer">{value}</a> : <span className="font-mono break-all">{value}</span>;
}

function Fields({ fields }: { fields: Field[] }) {
  const explained = fields.some((f) => f.about);
  return (
    <div className="overflow-x-auto">
      <table className="w-full font-body text-body-sm">
        <thead><tr className="text-left text-foreground-muted font-label text-label"><th className="py-xs pr-md font-medium">Field</th><th className="py-xs pr-md font-medium">Type</th><th className="py-xs pr-md font-medium">Needed</th>{explained && <th className="py-xs font-medium">Meaning</th>}</tr></thead>
        <tbody>
          {fields.map((f, i) => (
            <tr key={i} className="border-t border-border align-top">
              <td className="py-xs pr-md font-mono text-foreground" style={{ paddingLeft: f.depth * 16 }}>{f.name}</td><td className="py-xs pr-md text-foreground-muted break-words">{f.type}</td><td className="py-xs pr-md text-foreground-muted">{f.required ? 'Yes' : 'No'}</td>{explained && <td className="py-xs text-foreground break-words">{f.about}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Endpoint({ operation: o }: { operation: Operation }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-full flex items-start gap-md py-md text-left cursor-pointer -outline-offset-2 hover:bg-surface-sunken">
        <span className="font-mono text-mono font-bold text-foreground w-16 shrink-0 mt-px">{o.method}</span>
        <span className="flex-1 min-w-0"><span className="block font-mono text-mono text-foreground break-all">{o.path}</span>{o.summary && <span className="block font-body text-body-sm text-foreground-muted break-words">{o.summary}</span>}</span>
        <span className="material-symbols-outlined text-[18px] text-foreground-muted shrink-0" aria-hidden="true">{open ? 'expand_less' : 'expand_more'}</span>
      </button>
      {open && (
        <div className="pb-lg flex flex-col gap-md">
          {o.about && <p className="font-body text-body-sm text-foreground whitespace-pre-wrap break-words max-w-[80ch]">{o.about}</p>}
          <p className="font-body text-body-sm text-foreground"><span className="text-foreground-muted">Who may call it:</span> {o.security}</p>
          {o.parameters.length > 0 && <div><h4 className="font-label text-label text-foreground mb-xs">Parameters</h4><Fields fields={o.parameters} /></div>}
          {o.payloads.map((p, i) => (
            <div key={i} className={sunken}>
              <h4 className="font-label text-label text-foreground">{p.title}{p.media && <span className="text-foreground-muted">, {p.media}</span>}</h4>
              {p.about && <p className={`${note} break-words`}>{p.about}</p>}
              {p.fields.length > 0 && <div className="mt-sm"><Fields fields={p.fields} /></div>}
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

function EditDialog({ service, onClose, onSaved }: { service: ServiceDetail; onClose: () => void; onSaved: (s: ServiceDetail) => void }) {
  const start = { name: service.name, description: service.description, security: service.security, repository: service.repository_url ?? '', project: service.gitlab_project_url ?? '', urls: service.urls.map((u) => `${u.name} ${u.url}`).join('\n') };
  const [draft, setDraft] = useState(start);
  const [contract, setContract] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof start) => (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value });
  const dirty = contract !== null || JSON.stringify(draft) !== JSON.stringify(start);
  function submit() {
    if (!draft.name.trim() || !draft.description.trim()) return setError('A name and a description are both needed.');
    const urls = [];
    for (const line of draft.urls.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const [, name, url] = /^(.*\S)\s+(\S+)$/.exec(line) ?? [];
      if (!name || !url) return setError(`"${line}" needs a name and an address, such as: Test https://test.example.com`);
      urls.push({ name, url });
    }
    setBusy(true);
    setError(null);
    // Only what was changed is sent: an address that follows from the workspace keeps following it.
    api.editService(service.id, {
      expected_revision: service.revision,
      ...(draft.name !== start.name ? { name: draft.name.trim() } : {}), ...(draft.description !== start.description ? { description: draft.description.trim() } : {}), ...(draft.security !== start.security ? { security: draft.security.trim() } : {}),
      ...(draft.repository !== start.repository ? { repository_url: draft.repository.trim() || null } : {}), ...(draft.project !== start.project ? { gitlab_project_url: draft.project.trim() || null } : {}),
      ...(draft.urls !== start.urls ? { urls } : {}), ...(contract ? { contract: contract.text } : {}),
    }).then(onSaved, (e: Error) => { setError(e.message); setBusy(false); });
  }
  const label = 'flex flex-col gap-xs font-label text-label text-foreground';
  return (
    <Modal eyebrow={service.id} title={`Edit ${service.name}`} size="medium" dirty={dirty} error={error} onClose={onClose} footer={<>
      <button type="button" className={button.secondary} onClick={onClose}>Cancel</button>
      <button type="button" className={button.primary} disabled={busy || !dirty} onClick={submit}>Save changes</button>
    </>}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-lg items-start">
        <div className="flex flex-col gap-md min-w-0">
          <label className={label}>Name<input className={field} value={draft.name} maxLength={80} onChange={set('name')} /></label>
          <label className={label}>What it is for<textarea className={field} rows={5} maxLength={1500} value={draft.description} onChange={set('description')} /></label>
          <label className={label}>How callers sign in and what they may do<textarea className={field} rows={4} maxLength={1500} value={draft.security} onChange={set('security')} /></label>
        </div>
        <div className="flex flex-col gap-md min-w-0">
          <label className={label}>Git repository<input className={`${field} font-mono`} value={draft.repository} onChange={set('repository')} /></label>
          <label className={label}>GitLab project<input className={`${field} font-mono`} value={draft.project} onChange={set('project')} /></label>
          <label className={label}>Where it runs, one per line<textarea className={`${field} font-mono`} rows={3} value={draft.urls} placeholder="Test https://test.example.com/orders" onChange={set('urls')} /></label>
          <FilePicker label="API contract" hint={contract ? `${contract.name} will become the next version.` : 'An OpenAPI 3 document, as JSON or YAML. It becomes the next version.'} accept=".json,.yaml,.yml" onFile={(file) => void file.text().then((text) => setContract({ name: file.name, text }))} />
        </div>
      </div>
    </Modal>
  );
}

function Detail({ service: s, role, iterations, onOpenIteration, onEdit }: { service: ServiceDetail; role: Role; iterations: Iteration[]; onOpenIteration: (id: string) => void; onEdit: () => void }) {
  const operations = useMemo(() => operationsOf(s.contract), [s.contract]);
  const row = 'grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)] gap-x-md py-sm font-body text-body-sm';
  const [latest] = s.versions;
  return (
    <article aria-label={s.name} className="flex flex-col gap-lg min-w-0">
      <section className={`${card} flex flex-col gap-md`}>
        <div className="flex flex-wrap items-start justify-between gap-md">
          <div className="min-w-0">
            <h2 className="font-h1 text-h1 text-foreground break-words">{s.name}</h2>
            <p className={note}>Workspace {s.workspace_name}{s.simulated && ', from a practice run'}</p>
          </div>
          <button type="button" className={button.secondary} disabled={role !== 'owner' && role !== 'operator'} onClick={onEdit}>Edit</button>
        </div>
        <p className="font-body text-body text-foreground whitespace-pre-wrap break-words max-w-[80ch]">{s.description}</p>
        {s.capabilities.length > 0 && <ul aria-label="What it can do" className="list-disc pl-lg font-body text-body-sm text-foreground">{s.capabilities.map((c) => <li key={c} className="break-words">{c}</li>)}</ul>}
        <dl className="divide-y divide-border border-t border-border">
          <div className={row}><dt className="text-foreground-muted">Git repository</dt><dd>{s.repository_url ? <Address value={s.repository_url} /> : 'Not known yet'}{s.directory && <span className="text-foreground-muted"> in <span className="font-mono">{s.directory}</span></span>}</dd></div>
          <div className={row}><dt className="text-foreground-muted">GitLab project</dt><dd>{s.gitlab_project_url ? <Address value={s.gitlab_project_url} /> : 'Not known yet'}</dd></div>
          <div className={row}><dt className="text-foreground-muted">Where it runs</dt><dd className="flex flex-col gap-xs">{s.urls.map((u) => <span key={`${u.name} ${u.url}`}>{u.name}: <Address value={u.url} /></span>)}{s.servers.map((url) => <span key={url} className="break-all">{url} <span className="text-foreground-muted">(from the contract)</span></span>)}{s.urls.length + s.servers.length === 0 && 'Not entered yet'}</dd></div>
          <div className={row}><dt className="text-foreground-muted">Security</dt><dd className="flex flex-col gap-xs break-words">{s.security_schemes.map((x) => <span key={x}>{x}</span>)}{s.security}{s.security_schemes.length === 0 && !s.security && 'Not described yet'}</dd></div>
        </dl>
      </section>
      <section aria-labelledby="contract-heading" className={`${card} flex flex-col gap-md`}>
        <div className="flex flex-wrap items-center justify-between gap-md">
          <div>
            <h3 id="contract-heading" className="font-h2 text-h2 text-foreground">API contract</h3>
            {latest && <p className={note}>Version {latest.version}, {sources[latest.source]} on {new Date(latest.created_at).toLocaleDateString()}</p>}
          </div>
          {latest && <a className={button.secondary} href={api.contractUrl(s.id, latest.version)} download>Download OpenAPI</a>}
        </div>
        {!latest ? <p className={note}>There is no contract yet. It comes with the next iteration that changes this service, or you add an OpenAPI file with Edit.</p>
          : operations.length === 0 ? <p className={note}>The contract has no HTTP endpoints.</p>
            : <ul aria-label="Endpoints" className="divide-y divide-border border-y border-border">{operations.map((o) => <Endpoint key={o.key} operation={o} />)}</ul>}
        {s.versions.length > 1 && (
          <p className="font-body text-body-sm text-foreground-muted">Earlier versions: {s.versions.slice(1).map((v, i) => <span key={v.version}>{i > 0 && ', '}<a className="text-primary underline" href={api.contractUrl(s.id, v.version)} download aria-label={`Download version ${v.version}`}>{v.version}</a></span>)}</p>
        )}
      </section>
      <section aria-labelledby="history-heading" className={`${card} flex flex-col gap-md`}>
        <h3 id="history-heading" className="font-h2 text-h2 text-foreground">History</h3>
        <ul className="divide-y divide-border">
          {[...s.history].reverse().map((h, i) => (
            <li key={i} className="py-sm flex flex-wrap items-baseline justify-between gap-x-md font-body text-body-sm text-foreground">
              <span className="min-w-0 break-words">{changes[h.change]}{h.iteration_id ? <> by {iterations.some((x) => x.id === h.iteration_id) ? <button type="button" className="text-primary underline cursor-pointer" onClick={() => onOpenIteration(h.iteration_id ?? '')}>{h.iteration_id}</button> : h.iteration_id}, {h.title}</> : h.change === 'edited' && ` by ${h.title}`}</span>
              <time className="font-label text-label text-foreground-muted" dateTime={h.at}>{new Date(h.at).toLocaleString()}</time>
            </li>
          ))}
        </ul>
      </section>
    </article>
  );
}

/** Every service that was built or pointed at. `changed` moves on when the catalogue did, so the page follows the work. */
export function ServicesView({ role, changed, iterations, onOpenIteration }: { role: Role; changed: number; iterations: Iteration[]; onOpenIteration: (id: string) => void }) {
  const [services, setServices] = useState<Service[] | null>(null);
  const [detail, setDetail] = useState<ServiceDetail | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    let current = true;
    api.services().then((s) => { if (current) { setServices(s); setFailure(null); } }, (e: Error) => { if (current) setFailure(e.message); });
    return () => { current = false; };
  }, [changed, tries]);
  const wanted = search.trim().toLowerCase();
  const shown = (services ?? []).filter((s) => [s.name, s.description, s.workspace_name, ...s.capabilities, ...s.endpoints.map((e) => `${e.method} ${e.path} ${e.summary}`)].join('\n').toLowerCase().includes(wanted));
  const id = (shown.find((s) => s.id === selected) ?? shown[0])?.id;
  useEffect(() => {
    if (!id) return;
    let current = true;
    api.service(id).then((s) => { if (current) { setDetail(s); setFailure(null); } }, (e: Error) => { if (current) setFailure(e.message); });
    return () => { current = false; };
  }, [id, changed, tries]);

  return (
    <div className={page}>
      <header>
        <h1 className="font-display text-display text-foreground">Services</h1>
        <p className="font-body text-body text-foreground-muted mt-xs">Every service of every workspace, with its API contract. The architect looks here before each new iteration.</p>
      </header>
      {failure && (
        <div className="flex flex-wrap items-center gap-md">
          <p role="alert" className="font-body text-body-sm text-on-danger-muted">The catalogue could not be loaded: {failure}</p>
          <button type="button" className={button.secondary} onClick={() => setTries(tries + 1)}>Try again</button>
        </div>
      )}
      {!services ? !failure && <p className={note}>Loading the services…</p> : services.length === 0 ? (
        <div className={card}><p className="font-body text-body text-foreground">There are no services yet.</p><p className={`${note} mt-xs`}>One is added when an iteration with a backend is merged, and when you point a workspace to an existing backend.</p></div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] min-[1700px]:grid-cols-[360px_minmax(0,1fr)] gap-xl items-start">
          <div className="flex flex-col gap-md min-w-0">
            <label className="flex flex-col gap-xs font-label text-label text-foreground">Find a service or an endpoint<input type="search" className={field} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
            <nav aria-label="Services" className="bg-surface border border-border rounded-lg overflow-hidden">
              {shown.length === 0 ? <p className={`${note} p-lg`}>Nothing matches.</p> : (
                <ul className="divide-y divide-border max-h-[280px] lg:max-h-[70vh] overflow-y-auto">
                  {shown.map((s) => (
                    <li key={s.id}>
                      <button type="button" aria-current={s.id === id || undefined} onClick={() => setSelected(s.id)} className={`w-full text-left px-lg py-md cursor-pointer -outline-offset-2 ${s.id === id ? 'bg-primary-muted' : 'hover:bg-surface-sunken'}`}>
                        <span className="block font-h3 text-h3 text-foreground break-words">{s.name}</span>
                        <span className="block font-label text-label text-foreground-muted break-words">{s.workspace_name}, {s.endpoints.length} {s.endpoints.length === 1 ? 'endpoint' : 'endpoints'}{s.simulated && ', practice run'}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </nav>
          </div>
          {detail && detail.id === id ? <Detail key={detail.id} service={detail} role={role} iterations={iterations} onOpenIteration={onOpenIteration} onEdit={() => setEditing(true)} /> : id && !failure && <p className={note}>Loading the service…</p>}
        </div>
      )}
      {editing && detail && <EditDialog service={detail} onClose={() => setEditing(false)} onSaved={(s) => { setDetail(s); setEditing(false); setTries(tries + 1); }} />}
    </div>
  );
}

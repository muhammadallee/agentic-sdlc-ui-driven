import { useEffect, useState } from 'react';
import { api, createSubmissionKeys } from '../api.ts';
import type { Builds, Preferences, Role, Service, SettingBounds, Workspace } from '../types.ts';
import { FilePicker } from './FilePicker.tsx';
import { LimitsFields, differences, parseDraft, toDraft, type Draft } from './LimitsFields.tsx';
import { Modal } from './Modal.tsx';
import { Select } from './Select.tsx';
import { SourcePanel } from './SourcePanel.tsx';
import { button, field, note } from './ui.ts';

const flows = [
  { id: 'feature', label: 'Feature', hint: 'New or changed behaviour, through all five reviews.' },
  { id: 'defect_fix', label: 'Fix', hint: 'Something is broken. At the first review you can leave out stages the fix does not touch.' },
];
/** A product that has no workspace yet. It gets one together with its first iteration. */
const NEW = 'new';
/** Existing code that no service in the list stands for. */
const CODE = 'code';

const modes = [
  { id: 'simulated', label: 'Simulated', hint: 'Walk through the reviews with example artifacts and a small piece of working code. Nothing is called and nothing costs anything.' },
  { id: 'live', label: 'Live', hint: 'Claude writes the artifacts and the code, in the GitLab projects of this workspace. This costs money.' },
] as const;
const parts: { value: '' | Builds; label: string; hint?: string }[] = [
  { value: '', label: 'Decide from the requirements', hint: 'Nothing is built or asked about for a part that is not needed.' },
  { value: 'both', label: 'A backend and a user interface' }, { value: 'backend', label: 'A backend only' }, { value: 'frontend', label: 'A user interface only' },
];

function Cards({ name, legend, columns, options, value, onChange }: { name: string; legend: string; columns: string; options: readonly { id: string; label: string; hint: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <fieldset>
      <legend className="font-label text-label text-foreground mb-sm">{legend}</legend>
      <div className={`grid grid-cols-1 ${columns} gap-sm`}>
        {options.map((o) => (
          <label key={o.id} className={`flex items-start gap-sm rounded-md p-md cursor-pointer border ${value === o.id ? 'bg-primary-muted border-primary' : 'bg-surface-sunken border-border hover:border-border-strong'}`}>
            <input type="radio" name={name} className="mt-xs" checked={value === o.id} onChange={() => onChange(o.id)} />
            <span className="flex flex-col">
              <span className="font-label text-label text-foreground">{o.label}</span>
              <span className="font-body text-body-sm text-foreground-muted">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function NewIterationWizard({ role, workspaces, initialWorkspace, onCreated, onClose }: { role: Role; workspaces: Workspace[]; initialWorkspace?: string; onCreated: (iterationId: string) => void; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [workspaceId, setWorkspaceId] = useState(initialWorkspace || (workspaces.at(-1)?.id ?? NEW));
  const [productName, setProductName] = useState('');
  /** Made from here already: because its code was chosen, or because creating the iteration failed after it. */
  const [made, setMade] = useState<Workspace | null>(null);
  const [builds, setBuilds] = useState<'' | Builds>('');
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [flow, setFlow] = useState('feature');
  /** The service it is about, `CODE`, or empty to have the architect advise. */
  const [place, setPlace] = useState('');
  const [services, setServices] = useState<Service[]>([]);
  const [title, setTitle] = useState('');
  const [requirements, setRequirements] = useState('');
  const [defect, setDefect] = useState({ id: '', reproduction: '', expected: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [liveAvailable, setLiveAvailable] = useState(false);
  const [mode, setMode] = useState<'simulated' | 'live'>('simulated');
  const [defaults, setDefaults] = useState<{ values: Preferences; bounds: SettingBounds } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [keyFor] = useState(createSubmissionKeys);

  useEffect(() => {
    let current = true;
    // If this cannot be read, the choice is simply not offered.
    api.services().then((s) => { if (current) setServices(s); }, () => undefined);
    api.capabilities().then((c) => { if (current) setLiveAvailable(c.live); }, () => undefined);
    Promise.all([api.preferences(), api.settings()]).then(([values, settings]) => {
      if (!current) return;
      setDefaults({ values, bounds: settings.bounds });
      setDraft(toDraft(values));
    }, () => undefined);
    return () => { current = false; };
  }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function workspace(): Promise<string> {
    if (workspaceId !== NEW) return workspaceId;
    const name = productName.trim();
    const created = await api.createWorkspace(name, keyFor({ workspace: name }));
    setMade(created);
    setWorkspaceId(created.id);
    return created.id;
  }
  const unnamed = () => {
    if (workspaceId !== NEW) return false;
    const name = productName.trim().toLowerCase();
    const taken = workspaces.find((w) => w.name.trim().toLowerCase() === name);
    if (name && !taken) return false;
    setError(taken ? `There is a product called ${taken.name} already. Choose it from the list, or give this one another name.` : 'Give the new product a name.');
    return true;
  };

  function next() {
    if (step === 0) {
      if (unnamed()) return;
      if (workspaceId === NEW && place === CODE) return setError('Create the workspace first, so that its code can be chosen.');
      setError(null);
      return setStep(1);
    }
    const incomplete = (message: string) => { setLimitsOpen(false); setError(message); };
    if (!title.trim() || !requirements.trim()) return incomplete('A title and the requirements are both needed.');
    const isDefect = flow === 'defect_fix';
    if (isDefect && !(defect.id.trim() && defect.reproduction.trim() && defect.expected.trim())) return incomplete('A fix needs the defect ID, how to reproduce it and what should happen instead.');
    let limits: Partial<Preferences> | undefined;
    if (defaults && draft) {
      const parsed = parseDraft(draft, defaults.bounds);
      if (!parsed.ok) { setLimitsOpen(true); return setError(parsed.error); }
      const changed = differences(parsed.values, defaults.values);
      if (Object.keys(changed).length > 0) limits = changed;
    }
    void run(async () => {
      const workspace_id = await workspace();
      // Source that was chosen here is in the catalogue by now.
      const linked = place === CODE && builds !== 'frontend' ? (await api.services()).find((s) => s.workspace_id === workspace_id && s.history[0]?.change === 'linked') : undefined;
      const service_id = place === CODE ? linked?.id : place;
      const input = { workspace_id, title: title.trim(), flow: place === CODE && !isDefect ? 'brownfield' : flow, ...(service_id ? { service_id } : {}), requirements: requirements.trim(), ...(mode === 'live' ? { mode } : {}), ...(builds ? { builds } : {}), ...(isDefect ? { defect } : {}), ...(limits ? { limits } : {}) };
      onCreated((await api.createIteration(input, keyFor(input))).iteration_id);
    });
  }

  // A live run is not told about the services of practice runs.
  const offered = builds === 'frontend' ? [] : services.filter((s) => mode !== 'live' || !s.simulated);
  const choosePlace = (next: string) => {
    setPlace(next);
    // The work happens where the code of the service is.
    const home = services.find((s) => s.id === next)?.workspace_id;
    if (home) setWorkspaceId(home);
  };
  const places = [
    { value: '', label: builds === 'frontend' ? 'It is new' : flow === 'defect_fix' ? 'Not sure' : 'Let the architect advise', ...(builds === 'frontend' ? {} : { hint: 'You decide. If the request is not clear enough, that waits until the requirements are approved.' }) },
    ...offered.map((s) => ({ value: s.id, label: `${s.name} (${s.workspace_name})` })),
    { value: CODE, label: 'Existing code that is not listed', hint: 'Point to the folder of a clone from GitLab. It is read before anything is planned.' },
  ];
  const changedLimits = Boolean(defaults && draft && JSON.stringify(draft) !== JSON.stringify(toDraft(defaults.values)));
  const dirty = [productName, title, requirements, defect.id, defect.reproduction, defect.expected].some((t) => t.trim() !== '') || changedLimits;
  const footer = (
    <>
      <button type="button" className={button.secondary} onClick={step === 0 ? onClose : () => { setError(null); if (limitsOpen) setLimitsOpen(false); else setStep(0); }}>
        {step === 0 ? 'Cancel' : 'Back'}
      </button>
      <button type="button" className={button.primary} disabled={busy} onClick={next}>
        {step === 0 ? 'Continue' : 'Create iteration'}
      </button>
    </>
  );

  return (
    <Modal eyebrow={`Step ${step + 1} of 2`} title="New iteration" size="medium" dirty={dirty} onClose={onClose} error={error} footer={footer}>
      {step === 0 ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-lg">
            <div className="flex flex-col gap-xs">
              <label htmlFor="iteration-workspace" className="font-label text-label text-foreground">Product</label>
              <Select id="iteration-workspace" value={workspaceId} onChange={(id) => { setWorkspaceId(id); if (place !== CODE) setPlace(''); }} options={[...workspaces, ...(made && !workspaces.some((w) => w.id === made.id) ? [made] : [])].map((w) => ({ value: w.id, label: w.name })).concat({ value: NEW, label: 'A new product' })} />
            </div>
            <div className="flex flex-col gap-xs">
              <label htmlFor="iteration-builds" className="font-label text-label text-foreground">What it needs</label>
              <Select id="iteration-builds" value={builds} onChange={(v) => { setBuilds(v as typeof builds); if (v === 'frontend' && place !== CODE) setPlace(''); }} options={parts} />
            </div>
          </div>
          {workspaceId === NEW && (
            <label className="flex flex-col gap-xs font-label text-label text-foreground">Name of the new product
              <input className={field} value={productName} disabled={busy} onChange={(e) => { setProductName(e.target.value); setError(null); }} placeholder="Such as Expense claims" />
              <span className={note}>It gets a workspace of its own on this computer. Nothing is created in GitLab now.</span>
            </label>
          )}
          <Cards name="flow" legend="What kind of work is it?" columns="md:grid-cols-2" options={flows} value={flow} onChange={setFlow} />
          <div className="flex flex-col gap-xs">
            <label htmlFor="iteration-place" className="font-label text-label text-foreground">{builds === 'frontend' ? 'Does it change existing code?' : flow === 'defect_fix' ? 'Which service has the defect?' : 'Service it is about, if you know it'}</label>
            <Select id="iteration-place" value={place} onChange={choosePlace} options={places} />
          </div>
          {place === CODE && (
            <section aria-labelledby="wizard-source" className="flex flex-col gap-md">
              <div>
                <h3 id="wizard-source" className="font-h3 text-h3 text-foreground">Existing source</h3>
                <p className={note}>The code is only read. {liveAvailable && 'A live run needs the source. The GitLab project for the artifacts, and its parent group, are set on the workspace page.'}</p>
              </div>
              {workspaceId === NEW
                ? <div><button type="button" className={button.secondary} disabled={busy} onClick={() => { if (!unnamed()) void run(async () => { await workspace(); }); }}>Create the workspace and choose its code</button></div>
                : <SourcePanel key={workspaceId} workspaceId={workspaceId} role={role} />}
            </section>
          )}
          {liveAvailable && <Cards name="mode" legend="How it runs" columns="md:grid-cols-2" options={modes} value={mode} onChange={(id) => { setMode(id as typeof mode); if (id === 'live' && services.find((s) => s.id === place)?.simulated) setPlace(''); }} />}
        </>
      ) : limitsOpen && defaults && draft ? (
        <section aria-labelledby="iteration-limits" className="flex flex-col gap-lg">
          <div>
            <h3 id="iteration-limits" className="font-h3 text-h3 text-foreground">Limits for this iteration</h3>
            <p className={note}>These are the defaults from Settings. What you change here holds for this iteration only.</p>
          </div>
          <LimitsFields wide draft={draft} bounds={defaults.bounds} onChange={setDraft} disabled={busy} id="iteration" />
          <div className="flex flex-wrap gap-sm">
            <button type="button" className={button.secondary} onClick={() => setLimitsOpen(false)}>Back to the requirements</button>
            <button type="button" className={button.secondary} onClick={() => { setDraft(toDraft(defaults.values)); setLimitsOpen(false); }}>Use the defaults</button>
          </div>
        </section>
      ) : (
        <div className={`grid grid-cols-1 ${flow === 'defect_fix' ? 'md:grid-cols-2' : ''} gap-lg items-start`}>
          <div className="flex flex-col gap-md min-w-0">
            <label className="flex flex-col gap-xs font-label text-label text-foreground">
              Title
              <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="flex flex-col gap-xs font-label text-label text-foreground">
              Requirements
              <textarea className={field} rows={9} value={requirements} onChange={(e) => setRequirements(e.target.value)} placeholder="Paste or type the requirements" />
            </label>
            <FilePicker label="Requirements file" hint="Or load them from a text or Markdown file. You can also drop it here." accept=".md,.txt,text/plain,text/markdown" onFile={(file) => void file.text().then(setRequirements)} />
            {defaults && draft && (
              <div><button type="button" className="font-label text-label text-primary underline cursor-pointer" onClick={() => setLimitsOpen(true)}>Change the limits for this iteration</button></div>
            )}
          </div>
          <div className="flex flex-col gap-md min-w-0 empty:hidden">
            {flow === 'defect_fix' && (
              <>
                <label className="flex flex-col gap-xs font-label text-label text-foreground">
                  Defect ID
                  <input className={field} value={defect.id} onChange={(e) => setDefect({ ...defect, id: e.target.value })} placeholder="The ticket or issue number" />
                </label>
                <label className="flex flex-col gap-xs font-label text-label text-foreground">
                  How to reproduce it
                  <textarea className={field} rows={5} value={defect.reproduction} onChange={(e) => setDefect({ ...defect, reproduction: e.target.value })} />
                </label>
                <label className="flex flex-col gap-xs font-label text-label text-foreground">
                  What should happen instead
                  <textarea className={field} rows={4} value={defect.expected} onChange={(e) => setDefect({ ...defect, expected: e.target.value })} />
                </label>
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

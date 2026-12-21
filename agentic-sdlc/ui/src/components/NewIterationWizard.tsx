import { useEffect, useState } from 'react';
import { api, createSubmissionKeys } from '../api.ts';
import type { Preferences, SettingBounds, Workspace } from '../types.ts';
import { LimitsFields, differences, parseDraft, toDraft, type Draft } from './LimitsFields.tsx';
import { Modal } from './Modal.tsx';
import { button, field, sunken } from './ui.ts';

const flows = [
  { id: 'feature', label: 'Feature', hint: 'New behaviour, through all five gates.' },
  { id: 'defect_fix', label: 'Defect fix', hint: 'Something is broken. At the first gate you can leave out stages the defect does not touch.' },
  { id: 'brownfield', label: 'Brownfield', hint: 'A change to an existing system. It is read first, and you approve what was found before any planning.' },
];

const modes = [
  { id: 'simulated', label: 'Simulated', hint: 'Walk through the gates with placeholder documents. Nothing is called and nothing costs anything.' },
  { id: 'live', label: 'Live', hint: 'Claude writes the documents and the code, in the repositories configured for this workspace. This costs money.' },
] as const;

export function NewIterationWizard({ workspaces, onCreated, onClose }: { workspaces: Workspace[]; onCreated: (iterationId: string) => void; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [workspaceId, setWorkspaceId] = useState(workspaces[0]?.id ?? '');
  const [newName, setNewName] = useState('');
  const [projects, setProjects] = useState<string[]>([]);
  const [flow, setFlow] = useState('feature');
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
  const creating = workspaceId === '';

  useEffect(() => {
    let current = true;
    // If this cannot be read, the choice is simply not offered.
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

  function next() {
    if (step === 0) {
      if (creating && !newName.trim()) return setError('Name the product workspace.');
      return void run(async () => {
        setProjects(creating ? (await api.preview(newName)).projects : []);
        setStep(1);
      });
    }
    if (!title.trim() || !requirements.trim()) return setError('A title and the requirements are both needed.');
    const isDefect = flow === 'defect_fix';
    if (isDefect && !(defect.id.trim() && defect.reproduction.trim() && defect.expected.trim())) return setError('A defect fix needs the defect ID, how to reproduce it and what should happen instead.');
    let limits: Partial<Preferences> | undefined;
    if (defaults && draft) {
      const parsed = parseDraft(draft, defaults.bounds);
      if (!parsed.ok) return setError(parsed.error);
      const changed = differences(parsed.values, defaults.values);
      if (Object.keys(changed).length > 0) limits = changed;
    }
    void run(async () => {
      let id = workspaceId;
      if (creating) {
        id = (await api.createWorkspace(newName.trim(), keyFor({ name: newName.trim() }))).id;
        // If the next call fails, a retry must not create a second workspace.
        setWorkspaceId(id);
      }
      const input = { workspace_id: id, title: title.trim(), flow, requirements: requirements.trim(), ...(mode === 'live' ? { mode } : {}), ...(isDefect ? { defect } : {}), ...(limits ? { limits } : {}) };
      onCreated((await api.createIteration(input, keyFor(input))).iteration_id);
    });
  }

  async function upload(file: File | undefined) {
    if (file) setRequirements(await file.text());
  }

  const footer = (
    <>
      <button type="button" className={button.secondary} onClick={step === 0 ? onClose : () => { setError(null); setStep(0); }}>
        {step === 0 ? 'Cancel' : 'Back'}
      </button>
      <button type="button" className={button.primary} disabled={busy} onClick={next}>
        {step === 0 ? 'Continue' : 'Create iteration'}
      </button>
    </>
  );

  return (
    <Modal eyebrow={`Step ${step + 1} of 2`} title="New iteration" onClose={onClose} footer={footer}>
      {step === 0 ? (
        <>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">
            Product workspace
            <select className={field} value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)}>
              {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              <option value="">Create a new workspace</option>
            </select>
          </label>
          {creating && (
            <label className="flex flex-col gap-xs font-label text-label text-foreground">
              Workspace name
              <input className={field} value={newName} onChange={(e) => setNewName(e.target.value)} />
            </label>
          )}
          <fieldset className="flex flex-col gap-sm">
            <legend className="font-label text-label text-foreground mb-xs">Flow</legend>
            {flows.map((f) => (
              <label key={f.id} className={`flex items-start gap-sm rounded-md p-md cursor-pointer border ${flow === f.id ? 'bg-primary-muted border-primary' : 'bg-surface-sunken border-border hover:border-border-strong'}`}>
                <input type="radio" name="flow" className="mt-xs" checked={flow === f.id} onChange={() => setFlow(f.id)} />
                <span className="flex flex-col">
                  <span className="font-label text-label text-foreground">{f.label}</span>
                  <span className="font-body text-body-sm text-foreground-muted">{f.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </>
      ) : (
        <>
          {projects.length > 0 && (
            <div className={`${sunken} flex flex-col gap-xs`}>
              <span className="font-label text-label text-foreground-muted">GitLab projects this workspace will get (preview only, nothing is created yet)</span>
              <ul className="font-mono text-mono text-foreground">{projects.map((p) => <li key={p}>{p}</li>)}</ul>
            </div>
          )}
          <label className="flex flex-col gap-xs font-label text-label text-foreground">
            Title
            <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">
            Requirements
            <textarea className={field} rows={6} value={requirements} onChange={(e) => setRequirements(e.target.value)} placeholder="Paste or type the requirements" />
          </label>
          {flow === 'defect_fix' && (
            <>
              <label className="flex flex-col gap-xs font-label text-label text-foreground">
                Defect ID
                <input className={field} value={defect.id} onChange={(e) => setDefect({ ...defect, id: e.target.value })} placeholder="The ticket or issue number" />
              </label>
              <label className="flex flex-col gap-xs font-label text-label text-foreground">
                How to reproduce it
                <textarea className={field} rows={3} value={defect.reproduction} onChange={(e) => setDefect({ ...defect, reproduction: e.target.value })} />
              </label>
              <label className="flex flex-col gap-xs font-label text-label text-foreground">
                What should happen instead
                <textarea className={field} rows={2} value={defect.expected} onChange={(e) => setDefect({ ...defect, expected: e.target.value })} />
              </label>
            </>
          )}
          <label className="flex flex-col gap-xs font-label text-label text-foreground">
            Or load them from a text or Markdown file
            <input type="file" accept=".md,.txt,text/plain,text/markdown" className="font-body text-body-sm" onChange={(e) => void upload(e.target.files?.[0])} />
          </label>
          {defaults && draft && (
            <details className={`${sunken} flex flex-col gap-sm`}>
              <summary className="font-label text-label text-foreground cursor-pointer">Limits for this iteration (the global defaults, unless you change them)</summary>
              <div className="flex flex-col gap-sm mt-sm">
                <LimitsFields draft={draft} bounds={defaults.bounds} onChange={setDraft} disabled={busy} id="iteration" />
                <button type="button" className={`${button.secondary} self-start`} onClick={() => setDraft(toDraft(defaults.values))}>Use the defaults</button>
              </div>
            </details>
          )}
          {liveAvailable && (
            <fieldset className="flex flex-col gap-sm">
              <legend className="font-label text-label text-foreground mb-xs">How it runs</legend>
              {modes.map((m) => (
                <label key={m.id} className={`flex items-start gap-sm rounded-md p-md cursor-pointer border ${mode === m.id ? 'bg-primary-muted border-primary' : 'bg-surface-sunken border-border hover:border-border-strong'}`}>
                  <input type="radio" name="mode" className="mt-xs" checked={mode === m.id} onChange={() => setMode(m.id)} />
                  <span className="flex flex-col">
                    <span className="font-label text-label text-foreground">{m.label}</span>
                    <span className="font-body text-body-sm text-foreground-muted">{m.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      {error && <p role="alert" className="font-label text-label text-on-danger-muted">{error}</p>}
    </Modal>
  );
}

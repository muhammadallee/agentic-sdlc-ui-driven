import { useEffect, useState } from 'react';
import { api, createSubmissionKeys } from '../api.ts';
import type { Builds, Preferences, Role, SettingBounds, Workspace } from '../types.ts';
import { FilePicker } from './FilePicker.tsx';
import { LimitsFields, differences, parseDraft, toDraft, type Draft } from './LimitsFields.tsx';
import { Modal } from './Modal.tsx';
import { Select } from './Select.tsx';
import { SourcePanel } from './SourcePanel.tsx';
import { button, field, note } from './ui.ts';

const flows = [
  { id: 'feature', label: 'Feature', hint: 'New behaviour, through all five gates.' },
  { id: 'defect_fix', label: 'Fix', hint: 'Something is broken. At the first gate you can leave out stages the fix does not touch.' },
  { id: 'brownfield', label: 'Brownfield', hint: 'A change to an existing system. It is read first, and you approve what was found before any planning.' },
];

const modes = [
  { id: 'simulated', label: 'Simulated', hint: 'Walk through the gates with example artifacts and a small piece of working code. Nothing is called and nothing costs anything.' },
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
  const [workspaceId, setWorkspaceId] = useState(initialWorkspace ?? workspaces.at(-1)?.id ?? '');
  const [builds, setBuilds] = useState<'' | Builds>('');
  const [limitsOpen, setLimitsOpen] = useState(false);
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
    if (step === 0) return setStep(1);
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
      const input = { workspace_id: workspaceId, title: title.trim(), flow, requirements: requirements.trim(), ...(mode === 'live' ? { mode } : {}), ...(builds ? { builds } : {}), ...(isDefect ? { defect } : {}), ...(limits ? { limits } : {}) };
      onCreated((await api.createIteration(input, keyFor(input))).iteration_id);
    });
  }

  const changedLimits = Boolean(defaults && draft && JSON.stringify(draft) !== JSON.stringify(toDraft(defaults.values)));
  const dirty = [title, requirements, defect.id, defect.reproduction, defect.expected].some((t) => t.trim() !== '') || changedLimits;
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
              <label htmlFor="iteration-workspace" className="font-label text-label text-foreground">Product workspace</label>
              <Select id="iteration-workspace" value={workspaceId} onChange={setWorkspaceId} options={workspaces.map((w) => ({ value: w.id, label: w.name }))} />
            </div>
            <div className="flex flex-col gap-xs">
              <label htmlFor="iteration-builds" className="font-label text-label text-foreground">What it needs</label>
              <Select id="iteration-builds" value={builds} onChange={(v) => setBuilds(v as typeof builds)} options={parts} />
            </div>
          </div>
          <Cards name="flow" legend="What kind of work is it?" columns="md:grid-cols-3" options={flows} value={flow} onChange={setFlow} />
          {flow === 'brownfield' && (
            <section aria-labelledby="wizard-source" className="flex flex-col gap-md">
              <div>
                <h3 id="wizard-source" className="font-h3 text-h3 text-foreground">Existing source</h3>
                <p className={note}>The architect says whether the change fits the existing service or needs a new one, and you decide. {liveAvailable && 'A live run needs the source. The GitLab project for the artifacts, and its parent group, are set on the workspace page.'}</p>
              </div>
              <SourcePanel key={workspaceId} workspaceId={workspaceId} role={role} />
            </section>
          )}
          {liveAvailable && <Cards name="mode" legend="How it runs" columns="md:grid-cols-2" options={modes} value={mode} onChange={(id) => setMode(id as typeof mode)} />}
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

/** What holds for the whole service. What belongs to one product is on its workspace page. */
import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { Actor, Policy, Preferences, Settings } from '../types.ts';
import { useConnections } from '../useConnections.ts';
import { GitLabSettings, OracleSettings } from './ConnectionSettings.tsx';
import { LimitsFields, differences, parseDraft, toDraft, type Draft } from './LimitsFields.tsx';
import { button, note, page } from './ui.ts';

export type SettingsSection = 'gitlab' | 'oracle' | 'defaults' | 'gates' | 'guidelines' | 'tools' | 'you';
const sections: { id: SettingsSection; label: string; icon: string }[] = [
  { id: 'gitlab', label: 'GitLab', icon: 'merge' },
  { id: 'oracle', label: 'Oracle database', icon: 'database' },
  { id: 'defaults', label: 'Iteration defaults', icon: 'tune' },
  { id: 'gates', label: 'Gates', icon: 'verified_user' },
  { id: 'guidelines', label: 'Guidelines', icon: 'menu_book' },
  { id: 'tools', label: 'Pinned tools', icon: 'construction' },
  { id: 'you', label: 'About you', icon: 'person' },
];

function Defaults({ isOwner, settings }: { isOwner: boolean; settings: Settings }) {
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let current = true;
    api.preferences().then((p) => { if (current) { setPreferences(p); setDraft(toDraft(p)); } }, (e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, []);
  function save() {
    if (!preferences || !draft) return;
    const parsed = parseDraft(draft, settings.bounds);
    if (!parsed.ok) return setError(parsed.error);
    setError(null);
    setSaving(true);
    api.setPreferences(differences(parsed.values, preferences)).then(
      (saved) => { setPreferences(saved); setDraft(toDraft(saved)); },
      (e: Error) => setError(e.message),
    ).finally(() => setSaving(false));
  }
  const alert = error && <p role="alert" className="font-body text-body-sm text-on-danger-muted">{preferences ? 'The change was not saved' : 'The defaults could not be loaded'}: {error}</p>;
  if (!preferences || !draft) return alert || <p className={note}>Loading…</p>;
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(preferences));
  return (
    <div className="flex flex-col gap-lg max-w-[720px]">
      <p className="font-body text-body text-foreground-muted">Each new iteration starts with these and can choose others when it is created. Iterations that already started keep what they had. The ceilings come from <span className="font-mono">policy.yaml</span>.</p>
      <LimitsFields draft={draft} bounds={settings.bounds} onChange={setDraft} disabled={!isOwner || saving} id="defaults" />
      {!isOwner && <p className={note}>Only an owner can change these.</p>}
      {alert}
      {isOwner && <button type="button" className={`${button.primary} self-start`} disabled={!dirty || saving} onClick={save}>Save defaults</button>}
    </div>
  );
}

function Table({ rows }: { rows: [string, string][] }) {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {rows.map(([name, value]) => (
        <li key={name} className="flex flex-wrap justify-between gap-x-lg py-sm font-mono text-mono"><span className="text-foreground break-all">{name}</span><span className="text-foreground-muted break-all">{value}</span></li>
      ))}
    </ul>
  );
}

export function SettingsView({ actor, policy, section, onSection }: { actor: Actor; policy: Policy; section: SettingsSection; onSection: (s: SettingsSection) => void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { connections, setConnections, error: connectionError } = useConnections();
  const isOwner = actor.role === 'owner';
  useEffect(() => {
    let current = true;
    api.settings().then((s) => { if (current) setSettings(s); }, (e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, []);
  const failure = section === 'gitlab' || section === 'oracle' ? connectionError : error;
  const shared = connections && { connections, isOwner, onSaved: setConnections };

  return (
    <div className={page}>
      <h1 className="font-display text-display text-foreground">Settings</h1>
      <div className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)] min-[1700px]:grid-cols-[280px_minmax(0,1fr)] gap-xl items-start">
        <nav aria-label="Settings sections" className="lg:sticky lg:top-[72px]">
          <ul className="flex flex-wrap lg:flex-col gap-xs">
            {sections.map((s) => (
              <li key={s.id}>
                <button type="button" aria-current={section === s.id || undefined} onClick={() => onSection(s.id)}
                  className={`w-full inline-flex items-center gap-sm px-md py-sm rounded-md font-label text-label text-left cursor-pointer border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${section === s.id ? 'bg-primary-muted text-on-primary-muted border-primary/30' : 'border-transparent text-foreground-muted hover:text-foreground hover:bg-surface-sunken'}`}>
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">{s.icon}</span>{s.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section aria-labelledby="section-heading" className="bg-surface border border-border rounded-lg p-lg md:p-xl flex flex-col gap-lg min-w-0">
          <h2 id="section-heading" className="font-h1 text-h1 text-foreground">{sections.find((s) => s.id === section)?.label}</h2>
          {failure && <p role="alert" className="font-body text-body-sm text-on-danger-muted">Settings could not be loaded: {failure}</p>}
          {(section === 'gitlab' || section === 'oracle') && !isOwner && <p className={note}>Only an owner can change these.</p>}
          {section === 'gitlab' && shared && <GitLabSettings {...shared} />}
          {section === 'oracle' && shared && <OracleSettings {...shared} />}
          {section === 'defaults' && settings && <Defaults isOwner={isOwner} settings={settings} />}
          {section === 'gates' && (
            <>
              <p className="font-body text-body text-foreground-muted">Where a person decides. The rules come from <span className="font-mono">policy.yaml</span>.</p>
              <ul className="divide-y divide-border border-y border-border">
                {Object.entries(policy.gates).map(([id, gate]) => (
                  <li key={id} className="py-md grid grid-cols-[3rem_1fr] gap-md font-body text-body text-foreground">
                    <span className="font-mono">{id}</span>
                    <span>{gate.title}<span className={`block ${note}`}>{gate.skippable ? 'Can be skipped with a rationale, the risk and a compensating control.' : gate.skip_forbidden_reason}</span></span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {section === 'guidelines' && settings && (
            <>
              <p className="font-body text-body text-foreground-muted">What the agents have to follow. Change them in <span className="font-mono">guidelines/</span> through a reviewed commit. Approvals given under an older version are asked for again.</p>
              <Table rows={settings.guidelines.map((g) => [g.path, g.sha256.slice(0, 12)])} />
            </>
          )}
          {section === 'tools' && settings && (
            <>
              <p className="font-body text-body text-foreground-muted">The exact versions in use, from <span className="font-mono">toolchain.lock.json</span>.</p>
              <Table rows={Object.entries(settings.toolchain)} />
            </>
          )}
          {section === 'you' && (
            <>
              <p className="font-body text-body text-foreground">Signed in as <span className="font-mono">{actor.id}</span> with the role <strong>{actor.role}</strong>. The role is set when the service starts (<span className="font-mono">--role</span>).</p>
              {settings && <p className={note}>{settings.live ? 'Live iterations are on: they call Claude and cost money.' : 'Live iterations are off. Start the service with --live to allow them.'}</p>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

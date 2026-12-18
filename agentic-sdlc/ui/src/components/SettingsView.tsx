/** What governs this service right now. Read-only: each item says where it is changed. */
import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { Actor, Policy, Preferences, Settings } from '../types.ts';
import { card, sunken } from './ui.ts';

export function SettingsView({ actor, policy }: { actor: Actor; policy: Policy }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  function change(patch: Partial<Preferences>) {
    setSaveError(null);
    const before = preferences;
    // Shown at once; put back if the service says no.
    setPreferences((now) => (now ? { ...now, ...patch } : now));
    api.setPreferences(patch).then(setPreferences, (e: Error) => { setPreferences(before); setSaveError(e.message); });
  }
  useEffect(() => {
    let current = true;
    api.preferences().then((p) => { if (current) setPreferences(p); }, () => undefined);
    api.settings().then((s) => { if (current) setSettings(s); }, (e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, []);

  const heading = 'font-h3 text-h3 text-foreground';
  const note = 'font-body text-body-sm text-foreground-muted';
  return (
    <div className="max-w-[1100px] mx-auto w-full p-lg md:p-xl flex flex-col gap-lg">
      <h1 className="font-h1 text-h1 text-foreground">Settings</h1>
      {error && <p role="alert" className="font-body text-body-sm text-on-danger-muted">Settings could not be loaded: {error}</p>}
      {!settings ? !error && <p className={note}>Loading…</p> : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg items-start">
          <div className="flex flex-col gap-lg min-w-0">
            <section className={`${card} flex flex-col gap-sm`}>
              <h2 className={heading}>You</h2>
              <p className="font-body text-body-sm text-foreground">Signed in as <span className="font-mono">{actor.id}</span> with the role <strong>{actor.role}</strong>. The role is set when the service starts (<span className="font-mono">--role</span>).</p>
              <p className={note}>{settings.live ? 'Live iterations are on: they call Claude and cost money.' : 'Live iterations are off. Start the service with --live to allow them.'}</p>
            </section>
            {preferences && (
              <section className={`${card} flex flex-col gap-sm`}>
                <h2 className={heading}>Review</h2>
                <label className="flex items-start gap-sm">
                  <input type="checkbox" className="mt-xs" checked={preferences.require_documents_viewed} disabled={actor.role !== 'owner'}
                    onChange={(e) => change({ require_documents_viewed: e.target.checked })} />
                  <span className="flex flex-col">
                    <span className="font-label text-label text-foreground">Read every document of a gate before approving it</span>
                    <span className={note}>Approve stays off until each document the gate covers has been shown. Showing it counts, and a document that changed has to be shown again. Requesting a fix is never held back. The service enforces it, so it applies to the command line too.</span>
                  </span>
                </label>
                {actor.role !== 'owner' && <p className={note}>Only an owner can change this.</p>}
                {saveError && <p role="alert" className="font-body text-body-sm text-on-danger-muted">The change was not saved: {saveError}</p>}
              </section>
            )}
            <section className={`${card} flex flex-col gap-sm`}>
              <h2 className={heading}>Limits</h2>
              <dl className="grid grid-cols-[1fr_auto] gap-x-md gap-y-xs font-body text-body-sm text-foreground">
                <dt>Spending per iteration, before a person is asked</dt><dd className="font-mono tabular-nums text-right">${settings.iteration_budget_usd.toFixed(2)}</dd>
                <dt>Unattended implementation passes</dt><dd className="font-mono tabular-nums text-right">{policy.limits.max_implementation_passes}</dd>
                <dt>Attempts at a phase that fails</dt><dd className="font-mono tabular-nums text-right">{policy.limits.max_job_attempts}</dd>
              </dl>
              <p className={note}>Spending is set with <span className="font-mono">--iteration-budget</span>. The other two are in <span className="font-mono">policy.yaml</span>.</p>
            </section>
            <section className={`${card} flex flex-col gap-sm`}>
              <h2 className={heading}>Gates</h2>
              <ul className="flex flex-col gap-sm">
                {Object.entries(policy.gates).map(([id, gate]) => (
                  <li key={id} className={`${sunken} font-body text-body-sm text-foreground`}>
                    <span className="font-mono">{id}</span> {gate.title}
                    <span className="block text-foreground-muted">{gate.skippable ? 'Can be skipped with a rationale, the risk and a compensating control.' : gate.skip_forbidden_reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <div className="flex flex-col gap-lg min-w-0">
            <section className={`${card} flex flex-col gap-sm`}>
              <h2 className={heading}>Guidelines in force</h2>
              <p className={note}>Change them in <span className="font-mono">guidelines/</span> through a reviewed commit. Approvals given under an older version are asked for again.</p>
              <ul className="flex flex-col gap-xs">
                {settings.guidelines.map((g) => (
                  <li key={g.path} className="flex flex-wrap justify-between gap-x-md font-mono text-mono">
                    <span className="text-foreground break-all">{g.path}</span>
                    <span className="text-foreground-muted">{g.sha256.slice(0, 12)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section className={`${card} flex flex-col gap-sm`}>
              <h2 className={heading}>Pinned tools</h2>
              <p className={note}>From <span className="font-mono">toolchain.lock.json</span>.</p>
              <ul className="flex flex-col gap-xs">
                {Object.entries(settings.toolchain).map(([name, version]) => (
                  <li key={name} className="flex flex-wrap justify-between gap-x-md font-mono text-mono">
                    <span className="text-foreground">{name}</span>
                    <span className="text-foreground-muted break-all">{version}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

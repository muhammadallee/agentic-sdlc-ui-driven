import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, connectSession } from './api.ts';
import { ClarifyDialog } from './components/ClarifyDialog.tsx';
import { GateDialog } from './components/GateDialog.tsx';
import { GitLabPanel } from './components/GitLabPanel.tsx';
import { IterationView } from './components/IterationView.tsx';
import { NewIterationWizard } from './components/NewIterationWizard.tsx';
import { OracleReadinessPanel } from './components/OracleReadinessPanel.tsx';
import { PhaseTimeline } from './components/PhaseTimeline.tsx';
import { ReleaseCenter } from './components/ReleaseCenter.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { StatusPill } from './components/StatusPill.tsx';
import { TopBar, type View } from './components/TopBar.tsx';
import { WorkQueueSidebar } from './components/WorkQueueSidebar.tsx';
import { button, card, sunken } from './components/ui.ts';
import { useLiveData, type LiveData } from './useLiveData.ts';
import type { Actor, GateId } from './types.ts';

type SessionState =
  | { kind: 'loading' }
  | { kind: 'signed_out' }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; actor: Actor };

// One exchange per page load, even if React runs the effect twice: a launch token works once.
let sessionPromise: Promise<Actor | null> | null = null;

function Message({ title, body }: { title: string; body: string }) {
  return (
    <main className="min-h-screen flex items-center justify-center p-lg">
      <div className={`${card} max-w-[420px] flex flex-col gap-sm`}>
        <h1 className="font-h2 text-h2 text-foreground">{title}</h1>
        <p className="font-body text-body text-foreground-muted">{body}</p>
      </div>
    </main>
  );
}

export function App() {
  const [session, setSession] = useState<SessionState>({ kind: 'loading' });
  useEffect(() => {
    sessionPromise ??= connectSession();
    sessionPromise.then(
      (actor) => setSession(actor ? { kind: 'ready', actor } : { kind: 'signed_out' }),
      (e: Error) => setSession({ kind: 'failed', message: e.message }),
    );
  }, []);
  useEffect(() => {
    // A new launch link opened in this tab only changes the fragment; reload so it is exchanged.
    const onHash = () => { if (window.location.hash.startsWith('#token=')) window.location.reload(); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const onSessionLost = useCallback(() => setSession({ kind: 'signed_out' }), []);

  switch (session.kind) {
    case 'loading': return <Message title="Mission Control" body="Connecting…" />;
    case 'signed_out': return <Message title="You are not signed in" body="Open Mission Control using the link printed when the service starts. Each link works once, and a restart of the service ends existing sessions." />;
    case 'failed': return <Message title="Mission Control could not connect" body={session.message} />;
    case 'ready': return <Console actor={session.actor} onSessionLost={onSessionLost} />;
  }
}

function ImportHandoff({ onImport }: { onImport: (file: File) => void }) {
  return (
    <section className={`${card} flex flex-col gap-sm`}>
      <h2 className="font-h3 text-h3 text-foreground">Continue work from another computer</h2>
      <p className="font-body text-body-sm text-foreground-muted">The file records which gates were approved, and importing it accepts those approvals. Only import a file you exported yourself or got from someone you trust.</p>
      <label className="flex flex-col gap-xs font-label text-label text-foreground">
        Import a handoff file
        <input type="file" accept="application/json,.json" className="font-body text-body-sm" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onImport(file);
        }} />
      </label>
    </section>
  );
}

function Home({ data, role, onOpen, onNew, onImport, canCreate }: { data: LiveData; role: Actor['role']; onOpen: (id: string) => void; onNew: () => void; onImport: (file: File) => void; canCreate: boolean }) {
  const pending = data.iterations.filter((i) => ['WAITING_GATE', 'WAITING_CLARIFICATION', 'REAPPROVAL_REQUIRED'].includes(i.state));
  return (
    <div className="max-w-[1100px] mx-auto w-full p-xl flex flex-col gap-lg">
      <div className="flex flex-wrap items-center justify-between gap-md">
        <h1 className="font-h1 text-h1 text-foreground">Workspaces</h1>
        <button type="button" className={button.primary} disabled={!canCreate} onClick={onNew}>Start a new iteration</button>
      </div>
      {data.workspaces.length === 0 ? (
        <div className={card}><p className="font-body text-body text-foreground-muted">No product workspaces yet. Start a new iteration to create the first one.</p></div>
      ) : (
        <>
          <section className={`${card} flex flex-col gap-md`}>
            <h2 className="font-h3 text-h3 text-foreground">Waiting for you</h2>
            {pending.length === 0 ? (
              <p className="font-body text-body-sm text-foreground-muted">Nothing needs a decision right now.</p>
            ) : (
              <ul className="flex flex-col gap-sm">
                {pending.map((i) => (
                  <li key={i.id} className={`${sunken} flex flex-wrap items-center justify-between gap-sm`}>
                    <span className="font-body text-body-sm text-foreground"><span className="font-mono">{i.id}</span> {i.title}</span>
                    <span className="flex items-center gap-sm">
                      <StatusPill state={i.state} />
                      <button type="button" className={button.secondary} onClick={() => onOpen(i.id)}>Open</button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg">
            {data.workspaces.map((w) => (
              <div key={w.id} className="flex flex-col gap-sm">
                <h2 className="font-h3 text-h3 text-foreground">{w.name}</h2>
                <p className="font-label text-label text-foreground-muted">Iterations: {data.iterations.filter((i) => i.workspace_id === w.id).length}</p>
                <OracleReadinessPanel workspaceId={w.id} role={role} />
                <GitLabPanel workspace={w} role={role} />
              </div>
            ))}
          </div>
        </>
      )}
      {role === 'owner' && <ImportHandoff onImport={onImport} />}
    </div>
  );
}

// A dialog is bound to the iteration (and gate) it was opened for. What is on screen behind it may change.
type DialogState =
  | { kind: 'gate'; iterationId: string; gateId: GateId }
  | { kind: 'question'; iterationId: string; id: string }
  | { kind: 'new' }
  | null;

function Console({ actor, onSessionLost }: { actor: Actor; onSessionLost: () => void }) {
  const { data, events, connected, failure, refresh } = useLiveData(onSessionLost);
  const [view, setView] = useState<View>('home');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const act = useCallback((fn: () => Promise<unknown>) => {
    setNotice(null);
    fn().then(
      () => { setDialog(null); void refresh(); },
      (e: unknown) => {
        if (e instanceof ApiError && e.status === 401) return onSessionLost();
        // Close the dialog so the explanation is not hidden behind it.
        if (e instanceof ApiError) setDialog(null);
        if (e instanceof ApiError && e.status === 409) {
          setNotice(`Nothing was changed: ${e.message}. The latest version is shown below. Review it and try again.`);
        } else {
          setNotice(e instanceof Error ? e.message : String(e));
        }
        void refresh();
      },
    );
  }, [refresh, onSessionLost]);

  if (!data) return <Message title="Mission Control" body={failure ? `The service did not respond: ${failure}. Retrying…` : 'Loading…'} />;

  const iteration = data.iterations.find((i) => i.id === selectedId) ?? data.iterations.at(-1) ?? null;
  const canCreate = actor.role === 'owner' || actor.role === 'operator';
  const open = (id: string) => {
    setSelectedId(id);
    setDialog(null);
    if (view === 'home' || view === 'releases' || view === 'settings') setView('live-flow');
  };
  const dialogIteration = dialog && dialog.kind !== 'new' ? data.iterations.find((i) => i.id === dialog.iterationId) : undefined;
  const question = dialog?.kind === 'question' ? dialogIteration?.questions?.items.find((q) => q.id === dialog.id) : undefined;
  const importFile = (file: File) => act(async () => {
    let bundle: unknown;
    try {
      bundle = JSON.parse(await file.text());
    } catch {
      throw new Error(`${file.name} is not a handoff file.`);
    }
    const { iteration_id } = await api.importHandoff(bundle);
    await refresh();
    setSelectedId(iteration_id);
    setView('live-flow');
  });
  const changeView = (next: View) => {
    // Once an iteration is on screen it stays there, even if a newer one arrives.
    if ((next === 'live-flow' || next === 'details' || next === 'work') && iteration) setSelectedId(iteration.id);
    setView(next);
  };

  return (
    <div className="min-h-screen flex flex-col">
      <TopBar actor={actor} view={view} onView={changeView} connected={connected} simulated={view !== 'releases' && view !== 'settings' && iteration?.mode !== 'live'} />
      <div className="flex-1 flex flex-col md:flex-row">
        <WorkQueueSidebar iterations={data.iterations} selectedId={view === 'home' || view === 'releases' || view === 'settings' ? null : (iteration?.id ?? null)} onSelect={open} onNew={() => setDialog({ kind: 'new' })} canCreate={canCreate} />
        <main className="flex-1 min-w-0">
          {(notice || failure) && (
            <div role="alert" className="m-lg bg-warning-muted text-on-warning-muted rounded-md p-md font-body text-body-sm flex items-start justify-between gap-md">
              <span>{notice ?? `The latest state could not be loaded: ${failure}`}</span>
              {notice && <button type="button" className="font-label text-label underline cursor-pointer" onClick={() => setNotice(null)}>Dismiss</button>}
            </div>
          )}
          {view === 'releases' ? (
            <ReleaseCenter workspaces={data.workspaces} role={actor.role} />
          ) : view === 'settings' ? (
            <SettingsView actor={actor} policy={data.policy} />
          ) : view === 'home' || !iteration ? (
            <Home data={data} role={actor.role} onOpen={open} onNew={() => setDialog({ kind: 'new' })} onImport={importFile} canCreate={canCreate} />
          ) : (
            <>
              <PhaseTimeline iteration={iteration} />
              <IterationView key={iteration.id} view={view} iteration={iteration} policy={data.policy} events={events} role={actor.role} act={act}
                onReviewGate={() => { if (iteration.gate) setDialog({ kind: 'gate', iterationId: iteration.id, gateId: iteration.gate.id }); }}
                onAnswerQuestion={(id) => setDialog({ kind: 'question', iterationId: iteration.id, id })} />
            </>
          )}
        </main>
      </div>
      {dialog?.kind === 'new' && (
        <NewIterationWizard workspaces={data.workspaces} onClose={() => setDialog(null)}
          onCreated={(id) => { setSelectedId(id); setView('live-flow'); setDialog(null); void refresh(); }} />
      )}
      {dialog?.kind === 'gate' && dialogIteration && (
        <GateDialog iteration={dialogIteration} policy={data.policy} role={actor.role} onClose={() => setDialog(null)}
          onDecide={(decision, revision) => act(() => api.decide(dialog.iterationId, dialog.gateId, decision, revision))} />
      )}
      {question && dialogIteration && (
        <ClarifyDialog key={question.id} iteration={dialogIteration} question={question} role={actor.role} onClose={() => setDialog(null)}
          onAnswer={(answer, revision) => act(() => api.answer(dialogIteration.id, question.id, answer, revision))}
          onDefer={(reason, revision) => act(() => api.defer(dialogIteration.id, question.id, reason, revision))} />
      )}
    </div>
  );
}

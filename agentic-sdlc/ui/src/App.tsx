import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, connectSession } from './api.ts';
import { CancelDialog, ImportDialog } from './components/PackageDialogs.tsx';
import { ClarifyDialog } from './components/ClarifyDialog.tsx';
import { GateDialog } from './components/GateDialog.tsx';
import { IterationView } from './components/IterationView.tsx';
import { NewIterationWizard } from './components/NewIterationWizard.tsx';
import { NewWorkspaceDialog } from './components/NewWorkspaceDialog.tsx';
import { PhaseTimeline } from './components/PhaseTimeline.tsx';
import { ReleaseCenter } from './components/ReleaseCenter.tsx';
import { ServicesView } from './components/ServicesView.tsx';
import { SettingsView, type SettingsSection } from './components/SettingsView.tsx';
import { Splash } from './components/Splash.tsx';
import { TopBar, isIterationTab, type View } from './components/TopBar.tsx';
import { WorkQueueSidebar } from './components/WorkQueueSidebar.tsx';
import { WorkspacesView } from './components/WorkspacesView.tsx';
import { card } from './components/ui.ts';
import { save } from './download.ts';
import { askedQuestions, needsPerson, decisionKey } from './flow.ts';
import { useNotices } from './useNotices.ts';
import { useLiveData, type LiveData } from './useLiveData.ts';
import type { Actor, GateId, Iteration } from './types.ts';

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
  const splashDone = useSplashDone();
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
    case 'loading': return <Splash status="Connecting…" />;
    case 'signed_out': return <Message title="You are not signed in" body="Open Agentic SDLC with the link printed when the service starts. Each link works once, and a restart of the service ends existing sessions." />;
    case 'failed': return <Message title="Agentic SDLC could not connect" body={session.message} />;
    case 'ready': return <Session actor={session.actor} splashDone={splashDone} onSessionLost={onSessionLost} />;
  }
}

/** The splash stays long enough for the signal to run through the flow once. Someone who asked for less motion does not wait for it. */
const SPLASH_MS = 2200;
function useSplashDone(): boolean {
  const [done, setDone] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const timer = window.setTimeout(() => setDone(true), SPLASH_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return done;
}

// A dialog is bound to the iteration (and gate) it was opened for. What is on screen behind it may change.
type DialogState =
  | { kind: 'gate'; iterationId: string; gateId: GateId; start: 'review' | 'fix' }
  | { kind: 'question'; iterationId: string; id: string }
  | { kind: 'iteration'; workspaceId?: string }
  | { kind: 'workspace' }
  | { kind: 'import' }
  | { kind: 'cancel'; iterationId: string }
  | null;

/** What an iteration asks of a person right now that has a dialog, with a key that changes for every new request. */
function request(iteration: Iteration | null): { key: string; dialog: NonNullable<DialogState> } | null {
  if (!iteration || iteration.handed_off_at) return null;
  if (iteration.state === 'WAITING_GATE' && iteration.gate) {
    return { key: decisionKey(iteration) ?? '', dialog: { kind: 'gate', iterationId: iteration.id, gateId: iteration.gate.id, start: 'review' } };
  }
  const question = askedQuestions(iteration).find((q) => !q.answer);
  return question ? { key: decisionKey(iteration) ?? '', dialog: { kind: 'question', iterationId: iteration.id, id: question.id } } : null;
}

function Session({ actor, splashDone, onSessionLost }: { actor: Actor; splashDone: boolean; onSessionLost: () => void }) {
  const live = useLiveData(onSessionLost);
  if (!live.data || !splashDone) return <Splash status={live.failure ? `The service did not respond: ${live.failure}. Retrying…` : 'Loading your work…'} />;
  return <Console actor={actor} {...live} data={live.data} onSessionLost={onSessionLost} />;
}

type ConsoleProps = Omit<ReturnType<typeof useLiveData>, 'data'> & { data: LiveData; actor: Actor; onSessionLost: () => void };

function Console({ actor, data, events, failure, refresh, onSessionLost }: ConsoleProps) {
  // Open on what waits for a person, or else on the newest work. After that the page stays where the person put it.
  const [selectedId, setSelectedId] = useState<string | null>(() => (data.iterations.filter((i) => needsPerson(i) && !i.handed_off_at).at(-1) ?? data.iterations.at(-1))?.id ?? null);
  const [view, setView] = useState<View>(selectedId ? 'live-flow' : 'workspaces');
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [section, setSection] = useState<SettingsSection>('gitlab');
  const [dialog, setDialog] = useState<DialogState>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const act = useCallback((fn: () => Promise<unknown>) => {
    setNotice(null);
    return fn().then(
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

  const iteration = data.iterations.find((i) => i.id === selectedId) ?? data.iterations.at(-1) ?? null;
  const canCreate = actor.role === 'owner' || actor.role === 'operator';
  const onIteration = isIterationTab(view) && iteration !== null;

  // Whatever starts waiting for this person opens by itself, once. Closing it leaves the button on the page.
  const offered = useRef(new Set<string>());
  const asked = onIteration ? request(iteration) : null;
  const mayAnswer = asked?.dialog.kind === 'gate' ? actor.role === 'owner' || actor.role === 'approver' : actor.role !== 'viewer';
  useEffect(() => {
    if (!asked || !mayAnswer || dialog || notice || offered.current.has(asked.key)) return;
    offered.current.add(asked.key);
    setDialog(asked.dialog);
  }, [asked?.key, mayAnswer, dialog, notice]);

  const open = (id: string) => {
    setSelectedId(id);
    setDialog(null);
    if (!isIterationTab(view)) setView('live-flow');
  };
  useNotices(data.iterations, actor.role, (id) => {
    const wanted = data.iterations.find((i) => i.id === id);
    const key = wanted && decisionKey(wanted);
    // Its dialog opens again, also if it was closed before.
    if (key) offered.current.delete(key);
    setDialog(null);
    setNotice(null);
    setSelectedId(id);
    setView('live-flow');
  });
  const dialogIteration = dialog && 'iterationId' in dialog ? data.iterations.find((i) => i.id === dialog.iterationId) : undefined;
  const question = dialog?.kind === 'question' ? dialogIteration && askedQuestions(dialogIteration).find((q) => q.id === dialog.id) : undefined;
  const importFile = (file: File) => act(async () => {
    // A package is a zip. An older version handed iterations over as JSON, and those files still work.
    let bundle: unknown;
    if (/\.json$/i.test(file.name)) {
      try {
        bundle = JSON.parse(await file.text());
      } catch {
        throw new Error(`${file.name} cannot be read. Choose the zip that Export package saved.`);
      }
    }
    const { iteration_id } = bundle === undefined ? await api.importPackage(file) : await api.importHandoff(bundle);
    await refresh();
    setSelectedId(iteration_id);
    setView('live-flow');
  });
  const cancel = (id: string, exportFirst: boolean) => act(async () => {
    // If the export fails, nothing is canceled.
    if (exportFirst) {
      const { name, content } = await api.downloadPackage(id);
      save(name, content);
    }
    // Asked again: running work may have moved on while the package was made.
    await api.control(id, 'cancel', (await api.iteration(id)).revision);
  });
  const startImport = () => setDialog({ kind: 'import' });
  const changeView = (next: View) => {
    // Once an iteration is on screen it stays there, even if a newer one arrives.
    if (isIterationTab(next) && iteration) setSelectedId(iteration.id);
    setView(next);
    window.scrollTo(0, 0);
  };
  const openSettings = (next: SettingsSection) => { setSection(next); changeView('settings'); };

  return (
    <div className="group/app min-h-screen flex flex-col animate-page-enter">
      <TopBar actor={actor} view={view} onView={changeView} hasIterations={data.iterations.length > 0} />
      <div className="flex-1 flex flex-col md:flex-row">
        {onIteration && <WorkQueueSidebar key={view === 'live-flow' ? 'flow' : 'pages'} folded={view === 'live-flow'} onImport={actor.role === 'owner' ? startImport : undefined} iterations={data.iterations} workspaces={data.workspaces} selectedId={iteration.id} onSelect={open} onNew={() => setDialog({ kind: 'iteration', workspaceId: iteration.workspace_id })} canCreate={canCreate} />}
        <main className="flex-1 min-w-0">
          {onIteration ? (
            <>
              {view !== 'live-flow' && <PhaseTimeline iteration={iteration} />}
              <IterationView key={iteration.id} view={view} onView={changeView} onCancel={() => setDialog({ kind: 'cancel', iterationId: iteration.id })} iteration={iteration} iterations={data.iterations} workspaceName={data.workspaces.find((w) => w.id === iteration.workspace_id)?.name} policy={data.policy} events={events} role={actor.role} act={act}
                onReviewGate={(start = 'review') => { if (iteration.gate) setDialog({ kind: 'gate', iterationId: iteration.id, gateId: iteration.gate.id, start }); }}
                onAnswerQuestion={(id) => setDialog({ kind: 'question', iterationId: iteration.id, id })} onOpenSettings={openSettings} />
            </>
          ) : view === 'releases' ? (
            <ReleaseCenter workspaces={data.workspaces} role={actor.role} />
          ) : view === 'services' ? (
            <ServicesView role={actor.role} changed={events.filter((e) => e.type.startsWith('catalogue.')).at(-1)?.id ?? 0} iterations={data.iterations} onOpenIteration={open} />
          ) : view === 'settings' ? (
            <SettingsView actor={actor} policy={data.policy} section={section} onSection={setSection} />
          ) : (
            <WorkspacesView workspaces={data.workspaces} iterations={data.iterations} selectedId={workspaceId} role={actor.role} canCreate={canCreate} onSelect={setWorkspaceId}
              onNewWorkspace={() => setDialog({ kind: 'workspace' })} onNewIteration={(id) => setDialog({ kind: 'iteration', workspaceId: id })} onOpenIteration={open} onOpenSettings={openSettings} onImport={startImport} />
          )}
        </main>
      </div>
      {(notice || failure) && (
        // Above everything, dialogs included, and in view wherever the page is scrolled to.
        <div role="alert" className="fixed top-[68px] inset-x-lg z-[70] mx-auto max-w-[720px] bg-danger-muted text-on-danger-muted border border-danger/40 rounded-lg shadow-lg px-lg py-md font-body text-body flex items-start gap-md">
          <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">error</span>
          <span className="flex-1 min-w-0 break-words max-h-[70vh] overflow-y-auto py-xs -my-xs">{notice ?? `The latest state could not be loaded: ${failure}`}</span>
          {notice && <button type="button" className="font-label text-label underline cursor-pointer shrink-0 py-0.5" onClick={() => setNotice(null)}>Dismiss</button>}
        </div>
      )}
      {dialog?.kind === 'import' && <ImportDialog onClose={() => setDialog(null)} onImport={importFile} />}
      {dialog?.kind === 'cancel' && dialogIteration && <CancelDialog iteration={dialogIteration} onClose={() => setDialog(null)} onConfirm={(exportFirst) => cancel(dialogIteration.id, exportFirst)} />}
      {dialog?.kind === 'workspace' && (
        <NewWorkspaceDialog onClose={() => setDialog(null)} onCreated={(w) => { setWorkspaceId(w.id); setView('workspaces'); setDialog(null); void refresh(); }} />
      )}
      {dialog?.kind === 'iteration' && (
        <NewIterationWizard role={actor.role} workspaces={data.workspaces} initialWorkspace={dialog.workspaceId} onClose={() => setDialog(null)}
          onCreated={(id) => { void refresh().then(() => { setSelectedId(id); setView('live-flow'); setDialog(null); }); }} />
      )}
      {dialog?.kind === 'gate' && dialogIteration && (
        <GateDialog key={`${dialog.iterationId} ${dialog.gateId}`} iteration={dialogIteration} policy={data.policy} role={actor.role} iterations={data.iterations} start={dialog.start} onClose={() => setDialog(null)}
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

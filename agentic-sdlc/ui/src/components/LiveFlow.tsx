import { Check, ChevronLeft, ChevronRight, Minus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { between, buildFlow, duration, isMoving, needsPerson, type Edge, type Stage, type StageState } from '../flow.ts';
import type { EngineEvent, Iteration, IterationWork } from '../types.ts';
import { button, card, note, phaseLabels } from './ui.ts';

const LINE: Record<StageState, string> = { done: '#16A34A', skipped: '#16A34A', active: '#2563EB', gate: '#7C3AED', failed: '#DC2626', pending: '#CBD5E1' };
const NODE: Record<StageState, string> = {
  done: 'w-12 h-12 bg-surface border-2 border-success text-on-success-muted shadow-sm hover:bg-success-muted',
  skipped: 'w-12 h-12 bg-surface-sunken border-2 border-dashed border-border-strong text-foreground-muted',
  active: 'w-14 h-14 bg-primary text-on-primary shadow-md',
  gate: 'w-14 h-14 bg-accent text-on-accent shadow-md',
  failed: 'w-14 h-14 bg-danger text-on-danger shadow-md',
  pending: 'w-12 h-12 bg-surface border-2 border-border-strong text-foreground-muted hover:border-foreground-muted',
};
const LABEL: Record<StageState, string> = {
  done: 'mt-xs text-foreground bg-surface', skipped: 'mt-xs text-foreground-muted bg-surface-sunken', active: 'mt-sm text-on-primary-muted bg-primary-muted',
  gate: 'mt-sm text-on-accent-muted bg-accent-muted', failed: 'mt-sm text-on-danger-muted bg-danger-muted', pending: 'mt-xs text-foreground-muted bg-surface-sunken',
};
const TILE: Record<StageState, string> = {
  done: 'bg-success-muted text-on-success-muted border border-success/30', skipped: 'bg-surface text-foreground-muted border border-border', active: 'bg-primary text-on-primary',
  gate: 'bg-accent text-on-accent', failed: 'bg-danger text-on-danger', pending: 'bg-surface text-foreground-muted border border-border',
};
const LEGEND: [string, string, string][] = [
  ['Done', 'bg-success', 'text-on-success-muted'], ['Active', 'bg-primary', 'text-on-primary-muted'], ['Needs you', 'bg-accent', 'text-on-accent-muted'], ['Stopped', 'bg-danger', 'text-on-danger-muted'], ['Pending', 'bg-border-strong', 'text-foreground-muted'],
];

/** A badge inside a sentence: "G1 waiting". */
const spoken = (badge: string) => badge.toLowerCase().replace(/^g(?=\d)/, 'G');

/** Which nodes light up together when the path is traced. */
const traceSteps = (stages: Stage[]): string[][] => {
  const steps: string[][] = [];
  for (const s of stages) {
    if (s.zone === 'Implement' && steps.at(-1)?.some((id) => ['backend', 'frontend'].includes(id))) steps.at(-1)?.push(s.id);
    else steps.push([s.id]);
  }
  return steps;
};

/** In the 1200 by 360 canvas. Ends stop at the edge of the round nodes. */
function path(from: Stage, to: Stage): string {
  const [x1, y1, x2, y2] = [from.left * 12 + 27, from.top * 3.6, to.left * 12 - 33, to.top * 3.6];
  if (Math.abs(y1 - y2) < 1) return `M ${x1} ${y1} L ${x2} ${y2}`;
  const bend = x1 + (x2 - x1) * 0.58;
  return `M ${x1} ${y1} C ${bend} ${y1}, ${bend} ${y2}, ${x2} ${y2}`;
}

function motion(stage: Stage, moving: boolean): string {
  if (!moving) return '';
  if (stage.state === 'active') return stage.icon === 'all_inclusive' ? 'animate-spin-slow' : ['biotech', 'draw'].includes(stage.icon) ? 'animate-active-tilt' : 'animate-active-bob';
  return stage.id === 'release' ? 'flow-rocket' : 'flow-icon';
}

function Node({ stage, moving, selected, traced, onSelect }: { stage: Stage; moving: boolean; selected: boolean; traced: boolean; onSelect: () => void }) {
  const { state } = stage;
  const tip = stage.top < 40 ? 'top-full left-1/2 -translate-x-1/2 mt-8' : stage.left < 12 ? 'bottom-full left-0 mb-3' : stage.left > 85 ? 'bottom-full right-0 mb-3' : 'bottom-full left-1/2 -translate-x-1/2 mb-3';
  const large = ['active', 'gate', 'failed'].includes(state);
  return (
    <div className={`group absolute -translate-x-1/2 -translate-y-1/2 hover:z-30 focus-within:z-30 ${large || selected || traced ? 'z-20' : 'z-10'}`} style={{ left: `${stage.left}%`, top: `${stage.top}%` }}>
      {traced && <span className="absolute -inset-2 rounded-full border-2 border-primary animate-pulse-ring pointer-events-none" aria-hidden="true" />}
      <button type="button" aria-label={`${stage.title}: ${spoken(stage.badge)}`} aria-pressed={selected} onClick={onSelect}
        className={`flow-node-btn relative rounded-full flex items-center justify-center transition-all duration-150 cursor-pointer hover:scale-110 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary ${NODE[state]} ${moving && state === 'active' ? 'animate-blue-pulse' : state === 'gate' ? 'animate-soft-pulse' : ''} ${traced ? 'ring-4 ring-primary/45 scale-110' : selected ? 'ring-4 ring-primary/25 scale-105' : ''}`}>
        {state === 'active' && (
          <svg viewBox="0 0 64 64" className={`absolute -inset-1.5 w-[68px] h-[68px] pointer-events-none ${moving ? 'animate-spin-slow' : ''}`} aria-hidden="true">
            <circle cx="32" cy="32" r="29" fill="none" stroke="#2563EB" strokeWidth="2.5" strokeDasharray="115 65" strokeLinecap="round" />
          </svg>
        )}
        <span className={`material-symbols-outlined ${motion(stage, moving)} ${large ? 'text-[24px]' : 'text-[21px]'}`} aria-hidden="true">{stage.icon}</span>
        {(state === 'done' || state === 'skipped') && (
          <span className={`absolute -top-1 -right-1 w-5 h-5 rounded-full text-surface flex items-center justify-center border-2 border-surface ${state === 'done' ? 'bg-success' : 'bg-foreground-subtle'}`}>
            {state === 'done' ? <Check size={11} strokeWidth={3} aria-hidden="true" /> : <Minus size={11} strokeWidth={3} aria-hidden="true" />}
          </span>
        )}
        {state === 'failed' && <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-surface text-on-danger-muted flex items-center justify-center border-2 border-danger"><X size={11} strokeWidth={3} aria-hidden="true" /></span>}
      </button>
      <span className={`absolute top-full left-1/2 -translate-x-1/2 font-label text-label px-xs rounded-sm whitespace-nowrap border border-border/60 ${traced ? 'mt-sm text-on-primary bg-primary' : LABEL[state]}`} aria-hidden="true">{stage.label}</span>
      <div className={`pointer-events-none invisible group-hover:visible group-focus-within:visible absolute ${tip} w-60 bg-foreground text-surface rounded-lg p-md shadow-lg`} aria-hidden="true">
        <div className="flex items-start justify-between gap-sm mb-xs">
          <span className="font-h3 text-h3">{stage.title}</span>
          <span className="font-label text-label px-sm py-0.5 rounded-full whitespace-nowrap bg-surface text-foreground">{stage.badge}</span>
        </div>
        <p className="font-body text-body-sm line-clamp-4 break-words">{stage.description}</p>
      </div>
    </div>
  );
}

function Graph({ stages, edges, moving, selected, traced, onSelect }: { stages: Stage[]; edges: Edge[]; moving: boolean; selected: string; traced: ReadonlySet<string>; onSelect: (stage: Stage) => void }) {
  const at = (id: string) => stages.find((s) => s.id === id);
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-surface-sunken" role="group" aria-label="Delivery flow">
      <div className="relative min-w-[960px] h-[400px] min-[1700px]:h-[460px]">
        <div className="absolute inset-0 pointer-events-none grid grid-cols-12" aria-hidden="true">
          {([['col-span-6', 'left-4', 'ZONE 1 · FOUNDATION'], ['col-span-2 bg-surface/55', 'inset-x-0 text-center', 'ZONE 2 · IMPLEMENT'], ['col-span-4', 'right-4', 'ZONE 3 · VERIFY & RELEASE']] as const).map(([span, place, name], i) => (
            <div key={name} className={`${span} relative ${i < 2 ? 'border-r border-dashed border-border-strong/70' : ''}`}>
              <span className={`absolute top-3 ${place} font-mono text-[11px] text-foreground-muted`}>{name}</span>
            </div>
          ))}
        </div>
        <svg viewBox="0 0 1200 360" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
          <defs>
            {[...new Set(Object.values(LINE))].map((colour) => (
              <marker key={colour} id={`arrow-${colour.slice(1)}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill={colour} />
              </marker>
            ))}
          </defs>
          {edges.map((edge) => {
            const [from, to] = [at(edge.from), at(edge.to)];
            if (!from || !to) return null;
            const lit = traced.has(edge.to);
            const colour = lit ? LINE.active : LINE[edge.state];
            const id = `edge-${edge.from}-${edge.to}`;
            const running = lit || (moving && edge.state === 'active');
            return (
              <g key={id}>
                <path id={id} d={path(from, to)} fill="none" stroke={colour} strokeWidth={edge.state === 'pending' && !lit ? 2.5 : 3} markerEnd={`url(#arrow-${colour.slice(1)})`} />
                {running && (
                  <circle r="4" fill={colour} className="motion-reduce:hidden">
                    <animateMotion dur={lit ? '0.6s' : '1.5s'} repeatCount="indefinite"><mpath href={`#${id}`} /></animateMotion>
                  </circle>
                )}
              </g>
            );
          })}
        </svg>
        {stages.map((s) => <Node key={s.id} stage={s} moving={moving} selected={selected === s.id} traced={traced.has(s.id)} onSelect={() => onSelect(s)} />)}
      </div>
    </div>
  );
}

/** Real durations and costs from the journal. A bar is that phase's share of the longest one. */
function Telemetry({ work }: { work: IterationWork | null }) {
  const rows = new Map<string, { ms: number; tries: number; cost: number; active: boolean }>();
  const row = (phase: string) => {
    const found = rows.get(phase) ?? { ms: 0, tries: 0, cost: 0, active: false };
    rows.set(phase, found);
    return found;
  };
  for (const a of work?.attempts ?? []) {
    const r = row(a.phase);
    r.ms += between(a.started_at, a.ended_at) ?? 0;
    r.tries += 1;
  }
  for (const run of work?.runs ?? []) {
    const r = row(run.phase);
    r.cost += run.cost_usd;
    if (run.status === 'running') {
      r.active = true;
      r.ms += between(run.started_at, new Date().toISOString()) ?? 0;
    }
  }
  const longest = Math.max(1, ...[...rows.values()].map((r) => r.ms));
  const total = [...rows.values()].reduce((sum, r) => sum + r.ms, 0);
  return (
    <section aria-labelledby="telemetry-heading" className="bg-surface-sunken border border-border rounded-lg p-lg flex flex-col gap-md">
      <div className="flex items-center justify-between gap-sm">
        <h2 id="telemetry-heading" className="font-h3 text-h3 text-foreground">Execution telemetry</h2>
        {rows.size > 0 && <span className="font-mono text-mono text-foreground-muted tabular-nums">{duration(total)} of work</span>}
      </div>
      {rows.size === 0 ? <p className={note}>Times and costs appear here once a phase has run.</p> : (
        <ul className="flex flex-col gap-sm">
          {[...rows].map(([phase, r]) => (
            <li key={phase} className="flex flex-col gap-xs">
              <span className="flex items-baseline justify-between gap-sm">
                <span className="font-label text-label text-foreground">{phaseLabels[phase] ?? phase}{r.tries > 1 && <span className="text-foreground-muted">, {r.tries} attempts</span>}</span>
                <span className="font-mono text-mono text-foreground-muted tabular-nums">{duration(r.ms)}{r.cost > 0 && ` · $${r.cost.toFixed(2)}`}</span>
              </span>
              <span className="relative h-2 w-full rounded-full bg-surface border border-border overflow-hidden" aria-hidden="true">
                <span className={`block h-full rounded-full ${r.active ? 'bg-primary' : 'bg-success'}`} style={{ width: `${Math.max(2, (r.ms / longest) * 100)}%` }} />
                {r.active && <span className="absolute inset-y-0 w-16 bg-gradient-to-r from-transparent via-white/50 to-transparent animate-signal-sweep" />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Events({ events }: { events: EngineEvent[] }) {
  return (
    <section aria-labelledby="events-heading" className={card}>
      <h2 id="events-heading" className="font-h3 text-h3 text-foreground mb-md">Events</h2>
      {events.length === 0 ? <p className={note}>No events yet.</p> : (
        <ol className="flex flex-col max-h-[320px] overflow-y-auto divide-y divide-border" tabIndex={0} aria-label="Event log">
          {[...events].reverse().map((e) => (
            <li key={e.id} className="grid grid-cols-[auto_1fr] sm:grid-cols-[6.5rem_1fr_auto] items-baseline gap-x-md py-xs font-mono text-mono">
              <time className="text-foreground-muted tabular-nums" dateTime={e.occurred_at}>{new Date(e.occurred_at).toLocaleTimeString()}</time>
              <span className="text-foreground break-words">{e.type}{typeof e.data.phase === 'string' && <span className="text-foreground-muted"> {phaseLabels[e.data.phase] ?? e.data.phase}</span>}</span>
              <span className="hidden sm:inline text-foreground-muted">by {e.actor.id}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function LiveFlow({ iteration, work, events, onReviewGate, onAnswer }: { iteration: Iteration; work: IterationWork | null; events: EngineEvent[]; onReviewGate: () => void; onAnswer: () => void }) {
  const { stages, edges, completed } = buildFlow(iteration, work);
  const moving = isMoving(iteration);
  /** Null follows the work. */
  const [picked, setPicked] = useState<string | null>(null);
  const [tracing, setTracing] = useState<number | null>(null);
  const steps = traceSteps(stages);
  useEffect(() => {
    if (tracing === null) return;
    const timer = window.setTimeout(() => setTracing(tracing + 1 < steps.length ? tracing + 1 : null), 700);
    return () => window.clearTimeout(timer);
  }, [tracing, steps.length]);

  const current = stages.find((s) => ['gate', 'failed', 'active'].includes(s.state)) ?? stages.filter((s) => s.state === 'done').at(-1);
  const index = Math.max(0, stages.findIndex((s) => s.id === (picked ?? current?.id)));
  const stage = stages[index];
  if (!stage) return null;
  const act = (s: Stage) => { if (s.opens === 'review') onReviewGate(); else if (s.opens === 'question') onAnswer(); };
  const step = (by: number) => setPicked(stages[(index + by + stages.length) % stages.length]?.id ?? null);

  return (
    <>
      <section aria-labelledby="flow-heading" className="bg-surface border border-border rounded-lg p-lg md:p-xl flex flex-col gap-md">
        <div className="flex flex-wrap items-center justify-between gap-md">
          <div className="flex flex-wrap items-center gap-md">
            <h2 id="flow-heading" className="font-h2 text-h2 text-foreground">Live delivery flow</h2>
            <span className="font-mono text-mono text-foreground-muted tabular-nums">{completed} of {stages.length} stages complete</span>
          </div>
          <div className="flex flex-wrap items-center gap-sm">
            <ul className="flex flex-wrap items-center gap-x-md gap-y-xs bg-surface-sunken border border-border rounded-md px-md py-xs" aria-label="What the colours mean">
              {LEGEND.map(([name, dot, text]) => <li key={name} className={`inline-flex items-center gap-xs font-label text-label ${text}`}><span className={`w-2 h-2 rounded-full ${dot}`} aria-hidden="true" />{name}</li>)}
            </ul>
            <button type="button" className={button.secondary} aria-pressed={tracing !== null} onClick={() => setTracing(tracing === null ? 0 : null)}>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">{tracing === null ? 'play_circle' : 'stop_circle'}</span>
              {tracing === null ? 'Trace the path' : 'Stop tracing'}
            </button>
          </div>
        </div>
        <Graph stages={stages} edges={edges} moving={moving} selected={stage.id} traced={new Set(tracing === null ? [] : steps[tracing])} onSelect={(s) => { setPicked(s.id); act(s); }} />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-start">
          <section aria-label="Selected stage" className="lg:col-span-7 bg-surface-sunken border border-border rounded-lg p-lg flex flex-col gap-md">
            <div className="flex items-start justify-between gap-md">
              <div className="flex items-start gap-md min-w-0">
                <span className={`inline-flex items-center justify-center w-10 h-10 rounded-lg shrink-0 ${TILE[stage.state]}`}><span className="material-symbols-outlined text-[20px]" aria-hidden="true">{stage.icon}</span></span>
                <div className="min-w-0">
                  <p className="font-label text-label text-foreground-muted">{stage.zone}{stage.elapsed !== null && <>, took <span className="font-mono tabular-nums">{duration(stage.elapsed)}</span></>}</p>
                  <h3 className="font-h2 text-h2 text-foreground">{stage.title}</h3>
                </div>
              </div>
              <div className="flex gap-xs shrink-0">
                {([[-1, 'Previous stage', ChevronLeft], [1, 'Next stage', ChevronRight]] as const).map(([by, name, Icon]) => (
                  <button key={name} type="button" aria-label={name} onClick={() => step(by)} className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-surface border border-border hover:border-border-strong text-foreground-muted hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Icon size={16} aria-hidden="true" /></button>
                ))}
              </div>
            </div>
            <p className="font-body text-body text-foreground whitespace-pre-line break-words">{stage.description}</p>
            <div className="flex flex-wrap items-center justify-between gap-sm pt-md border-t border-border">
              <span className={note}>Stage {index + 1} of {stages.length}: {spoken(stage.badge)}</span>
              {stage.opens && <button type="button" className={button.accent} onClick={() => act(stage)}>{stage.opens === 'review' ? 'Open the review' : 'Answer the question'}</button>}
              {!stage.opens && picked && !needsPerson(iteration) && <button type="button" className={button.secondary} onClick={() => setPicked(null)}>Follow the work</button>}
            </div>
          </section>
          <div className="lg:col-span-5"><Telemetry work={work} /></div>
        </div>
      </section>
      <Events events={events.filter((e) => e.iteration_id === iteration.id)} />
    </>
  );
}

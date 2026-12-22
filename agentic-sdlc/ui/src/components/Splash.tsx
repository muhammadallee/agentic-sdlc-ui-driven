import { useState } from 'react';

const NODES = [[24, 60, 0], [84, 60, 1], [150, 22, 2], [150, 60, 2], [150, 98, 2], [216, 60, 3], [276, 60, 4]] as const;
const LINES = [['M 34 60 H 74', 0], ['M 94 60 C 120 60, 118 22, 140 22', 1], ['M 94 60 H 140', 1], ['M 94 60 C 120 60, 118 98, 140 98', 1], ['M 160 22 C 184 22, 182 60, 206 60', 2], ['M 160 60 H 206', 2], ['M 160 98 C 184 98, 182 60, 206 60', 2], ['M 226 60 H 266', 3]] as const;
/** The signal leaves the first node at SIGNAL and needs HOP for each step. A round takes 2 s, as in index.css. */
const SIGNAL = 450;
const HOP = 300;

/** When the first splash appeared. A second one, with other words, carries on where that one was. */
let started: number | null = null;

/** What is on screen while the service answers: the delivery flow draws itself, then work travels along it. */
export function Splash({ status }: { status: string }) {
  const [elapsed] = useState(() => performance.now() - (started ??= performance.now()));
  const at = (ms: number) => ({ animationDelay: `${Math.round(ms - elapsed)}ms` });
  const waiting = status.endsWith('…');
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-xl p-lg bg-background">
      <svg viewBox="0 0 300 120" className="w-[360px] max-w-full" aria-hidden="true">
        {LINES.map(([d, step]) => <path key={d} d={d} pathLength={1} className="splash-line" style={at(step * 110 + 60)} />)}
        {LINES.map(([d, step]) => <path key={d} d={d} pathLength={1} className="splash-signal" style={at(SIGNAL + step * HOP)} />)}
        {NODES.map(([x, y, step], i) => (
          <g key={i}>
            <circle cx={x} cy={y} r={10} className="splash-ring" style={at(SIGNAL + step * HOP)} />
            <circle cx={x} cy={y} r={10} className={i === NODES.length - 1 ? 'splash-node splash-node-last' : 'splash-node'} style={at(step * 110)} />
          </g>
        ))}
      </svg>
      <div className="flex flex-col items-center gap-xs text-center">
        <h1 className="font-display text-display text-foreground">Agentic SDLC</h1>
        <p role="status" className="font-body text-body text-foreground-muted">
          {waiting ? status.slice(0, -1) : status}
          {waiting && <span aria-hidden="true">{[0, 1, 2].map((i) => <span key={i} className="splash-dot" style={at(i * 160)}>.</span>)}</span>}
        </p>
      </div>
    </main>
  );
}

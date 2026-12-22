const NODES = [[24, 60, 0], [84, 60, 1], [150, 22, 2], [150, 60, 2], [150, 98, 2], [216, 60, 3], [276, 60, 4]] as const;
const LINES = ['M 34 60 H 74', 'M 94 60 C 120 60, 118 22, 140 22', 'M 94 60 H 140', 'M 94 60 C 120 60, 118 98, 140 98', 'M 160 22 C 184 22, 182 60, 206 60', 'M 160 60 H 206', 'M 160 98 C 184 98, 182 60, 206 60', 'M 226 60 H 266'];
const LINE_STEP = [0, 1, 1, 1, 2, 2, 2, 3];

/** What is on screen while the service answers: the delivery flow, lighting up from intake to release. */
export function Splash({ status }: { status: string }) {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-xl p-lg bg-background">
      <svg viewBox="0 0 300 120" className="w-[300px] max-w-full" aria-hidden="true">
        {LINES.map((d, i) => <path key={d} d={d} pathLength={1} className="splash-line" style={{ animationDelay: `${(LINE_STEP[i] ?? 0) * 170 + 90}ms` }} />)}
        {NODES.map(([x, y, step], i) => <circle key={i} cx={x} cy={y} r={10} className={i === NODES.length - 1 ? 'splash-node splash-node-last' : 'splash-node'} style={{ animationDelay: `${step * 170}ms` }} />)}
      </svg>
      <div className="flex flex-col items-center gap-xs text-center">
        <h1 className="font-display text-display text-foreground">Agentic SDLC</h1>
        <p role="status" className="font-body text-body text-foreground-muted">{status}</p>
      </div>
    </main>
  );
}

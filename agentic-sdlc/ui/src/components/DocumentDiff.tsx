import { diffLines } from '../diff.ts';

const rowStyle = { same: 'text-foreground-muted', added: 'bg-success-muted text-on-success-muted', removed: 'bg-danger-muted text-on-danger-muted' };
const sign = { same: ' ', added: '+', removed: '-' };

/** What changed between two versions of an artifact, line by line. */
export function DocumentDiff({ before, after }: { before: string; after: string }) {
  return (
    <div data-testid="diff" className="font-mono text-mono overflow-x-auto" tabIndex={0} role="group" aria-label="Changed lines">
      {diffLines(before, after).map((line, i) => (
        <div key={i} className={`flex gap-sm ${rowStyle[line.kind]}`}>
          <span aria-hidden="true" className="select-none w-[1ch]">{sign[line.kind]}</span>
          {line.kind !== 'same' && <span className="sr-only">{line.kind}:</span>}
          <span className="whitespace-pre-wrap break-words min-w-0">{line.text}</span>
        </div>
      ))}
    </div>
  );
}

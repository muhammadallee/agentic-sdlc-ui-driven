/**
 * AC-20: the acceptance matrix is machine-checked. A row that says Proven must cite a file that exists, the counts in the
 * summary must match the rows, and every criterion must appear exactly once. This cannot tell whether a test really proves a
 * criterion. It stops the table drifting from the repository.
 */
export const STATUSES = ['Proven', 'Real run', 'Stand-in', 'Partly', 'Blocked', 'Not built'] as const;
const CITES_FILE = new Set(['Proven', 'Real run', 'Stand-in']);
/** Folders the matrix abbreviates, relative to the repository root. */
const PREFIXES: Record<string, string> = { 'e/': 'engine/test/', 'u/': 'ui/e2e/' };
const MATRIX_DIR = 'docs/m6';
const EXTENSIONS = /\.(?:ts|tsx|mjs|cjs|js|json|md|txt|yaml|yml|png|docx|csv)$/;

export interface MatrixOptions {
  /** Whether a path, relative to the repository root, exists. */
  exists: (path: string) => boolean;
  /** How many criteria there are. */
  expected: number;
}

interface Row { n: number; status: string; evidence: string }

const strip = (cell: string) => cell.replaceAll('*', '').trim();

function normalise(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

/** Files named in an evidence cell: the first word of each code span, and the target of each relative link. */
function files(evidence: string): string[] {
  const found: string[] = [];
  for (const span of evidence.matchAll(/`([^`]+)`/g)) {
    const word = (span[1] ?? '').trim().split(/\s+/)[0] ?? '';
    const prefix = Object.keys(PREFIXES).find((p) => word.startsWith(p));
    const path = prefix ? `${PREFIXES[prefix] ?? ''}${word.slice(prefix.length)}` : word;
    if (EXTENSIONS.test(path)) found.push(normalise(path));
  }
  for (const link of evidence.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = (link[1] ?? '').split('#')[0] ?? '';
    if (target && !/^[a-z]+:/i.test(target) && EXTENSIONS.test(target)) found.push(normalise(`${MATRIX_DIR}/${target}`));
  }
  return found;
}

export function checkMatrix(markdown: string, options: MatrixOptions): string[] {
  const problems: string[] = [];
  const rows: Row[] = [];
  const stated = new Map<string, number>();
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const cells = line.slice(1, line.lastIndexOf('|')).split('|').map((c) => c.trim());
    if (cells.length === 3 && /^\d+$/.test(cells[2] ?? '') && (STATUSES as readonly string[]).includes(strip(cells[0] ?? ''))) {
      stated.set(strip(cells[0] ?? ''), Number(cells[2]));
    } else if (cells.length >= 4 && /^\d{2}$/.test(cells[0] ?? '')) {
      rows.push({ n: Number(cells[0]), status: strip(cells[2] ?? ''), evidence: cells.slice(3).join('|').trim() });
    }
  }

  const seen = new Map<number, number>();
  for (const row of rows) seen.set(row.n, (seen.get(row.n) ?? 0) + 1);
  for (let n = 1; n <= options.expected; n++) {
    const label = `AC-${String(n).padStart(2, '0')}`;
    if (!seen.has(n)) problems.push(`${label} has no row in the matrix.`);
    else if ((seen.get(n) ?? 0) > 1) problems.push(`${label} appears more than once in the matrix.`);
  }

  const counted = new Map<string, number>();
  for (const row of rows) {
    const label = `AC-${String(row.n).padStart(2, '0')}`;
    if (!(STATUSES as readonly string[]).includes(row.status)) {
      problems.push(`${label} has the status \`${row.status}\`, which is not one of ${STATUSES.join(', ')}.`);
      continue;
    }
    counted.set(row.status, (counted.get(row.status) ?? 0) + 1);
    if (CITES_FILE.has(row.status)) {
      const cited = files(row.evidence);
      if (cited.length === 0) problems.push(`${label} is ${row.status} but cites no file as evidence.`);
      for (const path of cited) if (!options.exists(path)) problems.push(`${label} cites ${path}, which does not exist.`);
    } else if (row.evidence.length === 0) {
      problems.push(`${label} is ${row.status} but does not say what is missing.`);
    }
  }
  for (const status of STATUSES) {
    const has = counted.get(status) ?? 0;
    const says = stated.get(status);
    if (says !== undefined && says !== has) problems.push(`The summary says ${status} is ${says}, but ${has} row${has === 1 ? '' : 's'} ${has === 1 ? 'has' : 'have'} that status.`);
  }
  return problems;
}

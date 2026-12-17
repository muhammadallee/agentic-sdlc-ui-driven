/**
 * CLAUDE.md and AGENTS.md for the application repositories (plan section 2.1).
 * They link to the canonical records in the orchestration project and do not repeat them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EngineError } from '../engine/errors.ts';

export type ContextInput = { product: string; orchestration: string } & (
  | { role: 'backend'; dbSourcePath: string }
  | { role: 'frontend' }
);
const FILES = ['CLAUDE.md', 'AGENTS.md'] as const;
type FileName = (typeof FILES)[number];

export function renderContextFiles(input: ContextInput): Record<FileName, string> {
  // Both values end up in files that agents read as instructions.
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,119}$/u.test(input.product)) throw new EngineError('invalid', 'the product name may contain letters, numbers, spaces, dots, dashes and underscores only');
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(input.orchestration)) throw new EngineError('invalid', 'the orchestration project must be a GitLab project path');
  const lines = [
    `This is the ${input.role} of ${input.product}.`,
    '',
    '## Where decisions live',
    '',
    `Requirements, specifications, plans and approvals are kept in the \`${input.orchestration}\` project. Read them there; do not copy them into this repository.`,
    '',
    '- Product requirements: `artifacts/product/requirements.md`',
    '- Architecture and ADRs: `artifacts/product/architecture/`, `artifacts/product/adr/`',
    '- Work for one iteration: `artifacts/iterations/<iteration-id>/`',
    '',
    '## Rules',
    '',
    '- Work on the `feature-agentic/<iteration-id>` branch. Never push to `main` or `master`.',
    '- Changes reach `main` through a merge request with a passing pipeline.',
    '- No credentials, tokens or personal data in code, tests, logs or commit messages.',
  ];
  if (input.role === 'backend') {
    const path = input.dbSourcePath;
    if (!/^[\w.-]+(\/[\w.-]+)*$/.test(path) || path.split('/').some((part) => part === '..' || part === '.')) throw new EngineError('invalid', `${JSON.stringify(path)} is not a repository-relative database path`);
    lines.push(
      '- Persistence is Oracle only, including in tests. Do not add another database.',
      `- All DDL, migrations and seed data are under \`${path}\`. Never edit a migration that has been released; add a new one.`,
    );
  } else {
    lines.push('- The browser talks to the backend through its versioned REST API only.');
  }
  const body = lines.join('\n') + '\n';
  return {
    'CLAUDE.md': `# ${input.product} ${input.role}: notes for Claude Code\n\n${body}`,
    'AGENTS.md': `# ${input.product} ${input.role}: notes for coding agents\n\n${body}`,
  };
}

export type ContextFilePlan =
  | { path: FileName; action: 'create'; proposed: string }
  | { path: FileName; action: 'unchanged' }
  | { path: FileName; action: 'propose'; current: string; proposed: string };

/** Compares what would be generated with what the repository has. Writes nothing. */
export function planContextFiles(repoDir: string, input: ContextInput): ContextFilePlan[] {
  const rendered = renderContextFiles(input);
  return FILES.map((path) => {
    const file = join(repoDir, path);
    const proposed = rendered[path];
    if (!existsSync(file)) return { path, action: 'create', proposed };
    const current = readFileSync(file, 'utf8');
    return current.replace(/\r\n/g, '\n') === proposed ? { path, action: 'unchanged' } : { path, action: 'propose', current, proposed };
  });
}

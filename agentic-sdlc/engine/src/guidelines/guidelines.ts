/**
 * Stage guidelines (plan section 1.4). Generation stages load `global/` and then their own folder.
 * Every loaded file is hashed, so a gate can record exactly which guidance a person approved under.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EngineError } from '../engine/errors.ts';
import type { IterationDoc, PhaseName } from '../engine/types.ts';

export const STAGES = [
  'requirements', 'spec', 'clarify', 'architecture', 'planning', 'implementation',
  'converge', 'capture-fix', 'security', 'brownfield', 'catalogue',
] as const;
export type Stage = (typeof STAGES)[number];

export interface Guideline {
  /** Relative to the guidelines folder, with forward slashes. */
  path: string;
  sha256: string;
  content: string;
}

const PHASE_STAGES: Record<PhaseName, readonly Stage[]> = {
  // Apart from the architecture stage: that one is approved at a gate, and this is not.
  service_fit: ['catalogue'],
  service_check: ['catalogue'],
  discovery: ['brownfield'],
  requirements: ['requirements'],
  specify: ['spec'],
  clarify_apply: ['clarify'],
  architecture_assess: ['architecture'],
  architecture_design: ['architecture'],
  planning: ['planning'],
  implementation: ['implementation'],
  verification: ['converge', 'security'],
  // Operational: governed by engine policy, not by a generation folder.
  merge: [],
};

export function stagesFor(phase: PhaseName, flow: IterationDoc['flow']): Stage[] {
  const stages = [...PHASE_STAGES[phase]];
  if (flow === 'brownfield' && stages.length > 0 && !stages.includes('brownfield')) stages.push('brownfield');
  return stages;
}

export function loadGuidelines(root: string, stages: readonly Stage[]): Guideline[] {
  const loaded: Guideline[] = [];
  for (const folder of ['global', ...stages]) {
    const dir = join(root, folder);
    if (!existsSync(dir)) throw new EngineError('invalid', `the guideline folder ${folder} is missing from ${root}`);
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (!entry.isFile()) throw new EngineError('invalid', `${folder}/${entry.name} is not a regular file; guideline folders hold Markdown files only`);
      if (!entry.name.endsWith('.md') || entry.name === 'README.md') continue;
      const content = readFileSync(join(dir, entry.name), 'utf8').replace(/\r\n/g, '\n');
      loaded.push({ path: `${folder}/${entry.name}`, sha256: createHash('sha256').update(content).digest('hex'), content });
    }
  }
  return loaded;
}

/** The files Spec Kit wrote for an iteration, as they are now. They are only read here: the coordinator writes them. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { ArtifactManifestEntry } from '../contracts/index.ts';
import { EngineError } from '../engine/errors.ts';
import { resolveInside } from '../platform/paths.ts';

export interface SpecKitFile {
  id: string;
  kind: string;
  /** Where it is inside the folder of the iteration, such as `design/data-model.md`. */
  file: string;
  /** Where it is inside the data folder, as a review names it. */
  path: string;
}

const Manifest = z.object({ entries: z.record(z.string(), ArtifactManifestEntry) });
const ORDER = ['spec', 'plan', 'tasks', 'checklist', 'research', 'data-model', 'contract', 'quickstart'];
const rank = (kind: string) => (ORDER.includes(kind) ? ORDER.indexOf(kind) : ORDER.length);

function entries(root: string, iterationId: string) {
  const manifest = join(root, 'artifacts', 'manifest.json');
  if (!existsSync(manifest)) return [];
  return Object.values(Manifest.parse(JSON.parse(readFileSync(manifest, 'utf8'))).entries)
    .filter((e) => e.owner === 'spec-kit' && e.scope.type === 'iteration' && e.scope.iteration_id === iterationId);
}

const pathOf = (workspaceId: string, canonical: string) => `projects/${workspaceId}/${canonical}`;
const rootOf = (dataDir: string, workspaceId: string) => resolveInside(join(dataDir, 'projects'), workspaceId);

export function specKitFiles(dataDir: string, workspaceId: string, iterationId: string): SpecKitFile[] {
  if (!existsSync(join(dataDir, 'projects'))) return [];
  const folder = `artifacts/iterations/${iterationId}/`;
  return entries(rootOf(dataDir, workspaceId), iterationId)
    .map((e) => ({ id: e.artifact_id, kind: e.kind, file: e.canonical_path.startsWith(folder) ? e.canonical_path.slice(folder.length) : e.canonical_path, path: pathOf(workspaceId, e.canonical_path) }))
    .sort((a, b) => rank(a.kind) - rank(b.kind) || a.file.localeCompare(b.file));
}

/** What the plan rests on and does not repeat. The specification, plan, tasks and checklist are in the artifacts of the stages. */
const BESIDE_THE_PLAN = ['research', 'data-model', 'contract', 'quickstart'];

/** The version of each file that belongs to the plan, by its path in the data folder. */
export function filesBesideThePlan(dataDir: string, workspaceId: string, iterationId: string): Record<string, string> {
  if (!existsSync(join(dataDir, 'projects'))) return {};
  return Object.fromEntries(entries(rootOf(dataDir, workspaceId), iterationId)
    .filter((e) => BESIDE_THE_PLAN.includes(e.kind)).map((e) => [pathOf(workspaceId, e.canonical_path), e.content_hash]));
}

/** Only what the listing names can be read, so the argument never becomes a path. */
export function readSpecKitFile(dataDir: string, workspaceId: string, iterationId: string, id: string): string {
  const root = existsSync(join(dataDir, 'projects')) ? rootOf(dataDir, workspaceId) : null;
  const entry = root ? entries(root, iterationId).find((e) => e.artifact_id === id) : undefined;
  const file = root && entry ? resolveInside(root, entry.canonical_path) : null;
  if (!file || !existsSync(file)) throw new EngineError('not_found', 'that Spec Kit file does not exist');
  return readFileSync(file, 'utf8');
}

/**
 * Runs one Spec Kit step in a throwaway directory (plan section 3.3).
 *
 * Inputs are copied from canonical artifacts, never linked. When the step ends, every change in the
 * directory is compared with what `artifact-map.yaml` allows for that step. Either all of it is
 * acceptable and goes to the coordinator, or none of it does. The directory is deleted either way.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import { z } from 'zod';
import type { Coordinator } from '../artifacts/coordinator.ts';
import { EngineError } from '../engine/errors.ts';

const exec = promisify(execFile);

const ArtifactMap = z.strictObject({
  schema_version: z.literal(1),
  feature_directory: z.string(),
  tool_state: z.array(z.string()),
  artifacts: z.record(z.string(), z.strictObject({ file: z.string(), id: z.string(), kind: z.string(), canonical: z.string() })),
  folders: z.record(z.string(), z.strictObject({ dir: z.string(), id: z.string(), kind: z.string(), canonical: z.string(), extensions: z.array(z.string()) })),
  steps: z.record(z.string(), z.strictObject({ reads: z.array(z.string()), writes: z.record(z.string(), z.enum(['required', 'optional', 'append', 'ticks'])), folders: z.array(z.string()).default([]) })),
});

export type StepName = 'specify' | 'clarify' | 'plan' | 'checklist' | 'tasks' | 'analyze' | 'converge';

const projectFile = (name: string): string => readFileSync(fileURLToPath(new URL(`../../../${name}`, import.meta.url)), 'utf8');
const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

export async function assertSpecKitVersion(readVersion: () => Promise<string>): Promise<void> {
  const pinned = (JSON.parse(projectFile('toolchain.lock.json')) as { verified_in_m0: Record<string, string> }).verified_in_m0['spec-kit'];
  if (!pinned) throw new EngineError('policy', 'toolchain.lock.json does not pin a Spec Kit version');
  const found = /\d+\.\d+\.\d+/.exec(await readVersion())?.[0];
  if (!found) throw new EngineError('policy', `could not read a Spec Kit version; ${pinned} is required`);
  if (found !== pinned) throw new EngineError('policy', `Spec Kit ${found} is installed, but this project is pinned to ${pinned}. Run scripts/setup-speckit.mjs`);
}

export function initSpecKit(bin: string): (dir: string) => Promise<void> {
  return async (dir) => {
    await exec(bin, ['init', '--here', '--force', '--integration', 'claude', '--script', process.platform === 'win32' ? 'ps' : 'sh', '--ignore-agent-tools'], {
      cwd: dir, timeout: 120_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
  };
}

/** Relative path (forward slashes) -> content hash, for every file under `root`. Refuses links. */
function snapshot(root: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (dir: string, prefix: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new EngineError('policy', `the tool workspace contains a link at ${rel}; output was rejected`);
      if (stat.isDirectory()) walk(path, rel);
      else files.set(rel, sha256(readFileSync(path)));
    }
  };
  walk(root, '');
  return files;
}

const withoutTicks = (text: string): string => text.replace(/^(\s*[-*] )\[[ xX]\]/gm, '$1[]');

export interface StepOptions {
  step: StepName;
  iterationId: string;
  baseCommit: string;
  coordinator: Coordinator;
  /** The orchestration project root that holds `artifacts/`. */
  root: string;
  stagingRoot: string;
  init: (dir: string) => Promise<void>;
  invoke: (context: { dir: string; featureDir: string }) => Promise<void>;
}

export async function runSpecKitStep(options: StepOptions): Promise<{ changed: string[] }> {
  if (!/^I-\d{4,}$/.test(options.iterationId)) throw new EngineError('invalid', `${options.iterationId} is not an iteration id`);
  const map = ArtifactMap.parse(parse(projectFile('artifact-map.yaml')));
  const fill = (template: string) => template.replaceAll('{iteration}', options.iterationId);
  const step = map.steps[options.step];
  if (!step) throw new EngineError('invalid', `artifact-map.yaml has no step ${options.step}`);
  const definition = (key: string) => {
    const found = map.artifacts[key];
    if (!found) throw new EngineError('invalid', `artifact-map.yaml has no artifact ${key}`);
    return { ...found, id: fill(found.id), canonical: fill(found.canonical) };
  };
  const folders = step.folders.map((key) => {
    const found = map.folders[key];
    if (!found) throw new EngineError('invalid', `artifact-map.yaml has no folder ${key}`);
    return { ...found, id: fill(found.id), canonical: fill(found.canonical) };
  });
  /** The artifact a file in one of this step's folders would be, or null if it is not such a file. */
  const inFolder = (path: string) => {
    for (const folder of folders) {
      const prefix = `${fill(map.feature_directory)}/${folder.dir}/`;
      const name = path.startsWith(prefix) ? path.slice(prefix.length) : '';
      if (/^[A-Za-z0-9][\w.-]*$/.test(name) && folder.extensions.includes(name.slice(name.lastIndexOf('.') + 1).toLowerCase())) return { id: `${folder.id}/${name}`, kind: folder.kind, canonical: `${folder.canonical}/${name}` };
    }
    return null;
  };
  const registered = new Map(options.coordinator.list().map((e) => [e.artifact_id, e]));
  for (const key of step.reads) {
    if (!registered.has(definition(key).id)) throw new EngineError('conflict', `${options.step} needs ${definition(key).id}, which does not exist yet`);
  }

  const featureDir = fill(map.feature_directory);
  mkdirSync(options.stagingRoot, { recursive: true });
  const dir = mkdtempSync(join(options.stagingRoot, `${options.iterationId}-${options.step}-`));
  try {
    await options.init(dir);
    mkdirSync(join(dir, featureDir), { recursive: true });
    const materialised = new Map<string, { hash: string; content: string }>();
    for (const key of new Set([...step.reads, ...Object.keys(step.writes)])) {
      const { id, file } = definition(key);
      const entry = registered.get(id);
      if (!entry) continue;
      const content = options.coordinator.read(id);
      if (sha256(content) !== entry.content_hash) throw new EngineError('conflict', `${entry.canonical_path} was changed outside the coordinator; reconcile it first`);
      const target = join(dir, featureDir, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
      materialised.set(key, { hash: entry.content_hash, content });
    }
    const materialisedFiles = new Map<string, string>();
    for (const entry of registered.values()) {
      for (const folder of folders) {
        if (!entry.canonical_path.startsWith(`${folder.canonical}/`)) continue;
        const path = `${featureDir}/${folder.dir}/${entry.canonical_path.slice(folder.canonical.length + 1)}`;
        if (inFolder(path)?.id !== entry.artifact_id) continue;
        const content = options.coordinator.read(entry.artifact_id);
        if (sha256(content) !== entry.content_hash) throw new EngineError('conflict', `${entry.canonical_path} was changed outside the coordinator; reconcile it first`);
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), content);
        materialisedFiles.set(entry.artifact_id, entry.content_hash);
      }
    }

    const before = snapshot(dir);
    await options.invoke({ dir, featureDir });
    const after = snapshot(dir);

    const changed = [...new Set([...before.keys(), ...after.keys()])].filter((p) => before.get(p) !== after.get(p)).sort();
    const writable = new Map(Object.keys(step.writes).map((key) => [`${featureDir}/${definition(key).file}`, key]));
    for (const path of changed) {
      if (!after.has(path)) throw new EngineError('policy', `the tool deleted ${path}; output was rejected`);
      if (!writable.has(path) && !inFolder(path) && !map.tool_state.includes(path)) throw new EngineError('policy', `the tool changed ${path}, which ${options.step} is not allowed to write; output was rejected`);
    }

    const outputs: { key: string; content: string }[] = [];
    for (const [path, key] of writable) {
      const mode = step.writes[key];
      if (!after.has(path)) {
        if (mode === 'required') throw new EngineError('policy', `${options.step} did not produce ${definition(key).file}`);
        continue;
      }
      if (!changed.includes(path)) continue;
      const content = readFileSync(join(dir, path), 'utf8');
      const original = materialised.get(key)?.content;
      if (mode === 'append' && (original === undefined || !content.startsWith(original))) throw new EngineError('policy', `${options.step} may only append to ${definition(key).file}`);
      if (mode === 'ticks' && (original === undefined || withoutTicks(content) !== withoutTicks(original))) throw new EngineError('policy', `${options.step} may only change checkboxes in ${definition(key).file}`);
      outputs.push({ key, content });
    }

    // The tool had a working directory of its own, so nothing under artifacts/ should have moved
    // except through the coordinator. Verify before accepting anything.
    for (const entry of options.coordinator.list()) {
      const path = join(options.root, entry.canonical_path);
      if (!existsSync(path) || sha256(readFileSync(path)) !== entry.content_hash) throw new EngineError('policy', `${entry.canonical_path} was changed outside the coordinator while ${options.step} was running; output was rejected`);
    }
    for (const [key, input] of materialised) {
      if (options.coordinator.get(definition(key).id).content_hash !== input.hash) throw new EngineError('conflict', `${definition(key).id} changed while ${options.step} was running; run the step again against the new version`);
    }

    for (const [id, hash] of materialisedFiles) {
      if (options.coordinator.get(id).content_hash !== hash) throw new EngineError('conflict', `${id} changed while ${options.step} was running; run the step again against the new version`);
    }
    for (const path of changed) {
      const artifact = inFolder(path);
      if (!artifact) continue;
      const content = readFileSync(join(dir, path), 'utf8');
      const hash = materialisedFiles.get(artifact.id);
      if (hash) await options.coordinator.replace(artifact.id, hash, content);
      else await options.coordinator.register({ artifact_id: artifact.id, kind: artifact.kind, canonical_path: artifact.canonical, owner: 'spec-kit', scope: { type: 'iteration', iteration_id: options.iterationId }, base_commit: options.baseCommit }, content);
    }

    for (const { key, content } of outputs) {
      const { id, kind, canonical } = definition(key);
      const input = materialised.get(key);
      if (input) await options.coordinator.replace(id, input.hash, content);
      else await options.coordinator.register({ artifact_id: id, kind, canonical_path: canonical, owner: 'spec-kit', scope: { type: 'iteration', iteration_id: options.iterationId }, base_commit: options.baseCommit }, content);
    }
    return { changed };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** Removes staging directories left behind by a process that died before its own cleanup. */
export function sweepStaging(stagingRoot: string, maxAgeMs: number): void {
  if (!existsSync(stagingRoot)) return;
  for (const name of readdirSync(stagingRoot)) {
    const path = join(stagingRoot, name);
    if (Date.now() - lstatSync(path).mtimeMs > maxAgeMs) rmSync(path, { recursive: true, force: true });
  }
}

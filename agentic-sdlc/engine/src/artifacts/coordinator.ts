/**
 * The only writer of canonical artifacts (plan section 3.2).
 *
 * Artifacts are Markdown with owned sections between `<!-- dc:section id -->` and `<!-- /dc:section -->`.
 * Patches carry the hash of the section they were written against, so two patches to different
 * sections can both land and a patch against an older version of the same section cannot.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { z } from 'zod';
import { ArtifactManifestEntry, PatchProposal } from '../contracts/index.ts';
import { EngineError } from '../engine/errors.ts';
import { writeFileAtomic } from '../platform/atomic-write.ts';
import { resolveInside } from '../platform/paths.ts';

type Entry = z.infer<typeof ArtifactManifestEntry>;
type Patch = z.infer<typeof PatchProposal>;
type NewEntry = Pick<Entry, 'artifact_id' | 'kind' | 'canonical_path' | 'owner' | 'scope' | 'base_commit'> & { dependencies?: string[] };

interface Manifest {
  entries: Record<string, Entry>;
  /** artifact id -> section id -> hash of the section as it was approved */
  approvals: Record<string, Record<string, string>>;
}
interface Pending {
  path: string;
  content_hash: string;
  manifest: Manifest;
}

export interface Coordinator {
  register(entry: NewEntry, content: string): Promise<Entry>;
  apply(patch: Patch): Promise<Entry>;
  /** Replaces a whole artifact, provided it still has the content the caller started from. */
  replace(artifactId: string, expectedContentHash: string, content: string): Promise<Entry>;
  approve(artifactId: string, sectionId: string): Promise<void>;
  approvals(artifactId: string): Record<string, 'valid' | 'stale'>;
  get(artifactId: string): Entry;
  list(): Entry[];
  read(artifactId: string): string;
}

/**
 * One write queue per workspace root, shared by every coordinator opened on it. Iterations of the same
 * workspace run at the same time and each opens its own coordinator, but there is only one manifest.
 */
const roots = new Map<string, { queue: Promise<unknown>; busy: boolean }>();

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
export const sectionHash = (body: string): string => sha256(body);

const OPEN = /^<!-- dc:section ([A-Za-z0-9][\w.-]*) -->$/;
const CLOSE = '<!-- /dc:section -->';

interface Section {
  id: string;
  /** Line indexes of the opening and closing markers. */
  open: number;
  close: number;
}

function parseSections(content: string): Section[] {
  const lines = content.split('\n');
  const sections: Section[] = [];
  let current: { id: string; open: number } | null = null;
  lines.forEach((line, i) => {
    const id = OPEN.exec(line)?.[1];
    if (id) {
      if (current) throw new EngineError('invalid', `section ${current.id} is not closed before ${id} starts`);
      if (sections.some((s) => s.id === id)) throw new EngineError('invalid', `duplicate section ${id}`);
      current = { id, open: i };
    } else if (line === CLOSE) {
      if (!current) throw new EngineError('invalid', `closing marker on line ${i + 1} has no opening marker`);
      sections.push({ ...current, close: i });
      current = null;
    }
  });
  if (current) throw new EngineError('invalid', `section ${(current as { id: string }).id} is not closed`);
  return sections;
}

const bodyOf = (lines: string[], s: Section): string => lines.slice(s.open + 1, s.close).join('\n');

function patchedBody(before: string, patch: Patch): string {
  switch (patch.operation) {
    case 'replace': return patch.content;
    case 'append': return before ? `${before}\n${patch.content}` : patch.content;
    case 'insert': return before ? `${patch.content}\n${before}` : patch.content;
    case 'delete': return '';
  }
}

export function openCoordinator(root: string, options: { hook?: (point: 'after_intent' | 'after_file') => void } = {}): Coordinator {
  const manifestPath = join(root, 'artifacts', 'manifest.json');
  const pendingPath = join(root, 'artifacts', '.pending.json');
  mkdirSync(join(root, 'artifacts'), { recursive: true });

  const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
  const key = resolve(root).toLowerCase();
  const shared = roots.get(key) ?? { queue: Promise.resolve(), busy: false };
  roots.set(key, shared);

  /** A commit that stopped after its file was written but before its manifest was. */
  function interrupted(): Pending | null {
    if (!existsSync(pendingPath)) return null;
    const pending = readJson<Pending>(pendingPath);
    const file = resolveInside(root, pending.path);
    return existsSync(file) && sha256(readFileSync(file)) === pending.content_hash ? pending : null;
  }
  function onDisk(): Manifest {
    // While a write is in flight its intent is not an interruption, and the manifest file is the truth.
    const pending = shared.busy ? null : interrupted();
    if (pending) return pending.manifest;
    return existsSync(manifestPath) ? readJson<Manifest>(manifestPath) : { entries: {}, approvals: {} };
  }
  async function recover(): Promise<void> {
    if (!existsSync(pendingPath)) return;
    const pending = interrupted();
    if (pending) await writeFileAtomic(manifestPath, JSON.stringify(pending.manifest, null, 2) + '\n');
    rmSync(pendingPath, { force: true });
  }

  let manifest: Manifest = onDisk();
  function serially<T>(fn: () => Promise<T>): Promise<T> {
    const run = async () => {
      shared.busy = true;
      try {
        await recover();
        manifest = onDisk();
        return await fn();
      } finally {
        shared.busy = false;
      }
    };
    const next = shared.queue.then(run, run);
    shared.queue = next.catch(() => undefined);
    return next;
  }
  // An intent whose file was never written is dropped at once; a finished one is completed in turn.
  if (!shared.busy && existsSync(pendingPath)) {
    if (interrupted()) void serially(() => Promise.resolve());
    else rmSync(pendingPath, { force: true });
  }

  async function commit(path: string, content: string, next: Manifest): Promise<void> {
    const file = resolveInside(root, path);
    const pending: Pending = { path, content_hash: sha256(content), manifest: next };
    await writeFileAtomic(pendingPath, JSON.stringify(pending));
    options.hook?.('after_intent');
    mkdirSync(dirname(file), { recursive: true });
    await writeFileAtomic(file, content);
    options.hook?.('after_file');
    await writeFileAtomic(manifestPath, JSON.stringify(next, null, 2) + '\n');
    rmSync(pendingPath, { force: true });
    manifest = next;
  }

  function entryOf(id: string, from: Manifest = onDisk()): Entry {
    const entry = from.entries[id];
    if (!entry) throw new EngineError('not_found', `artifact ${id} is not registered`);
    return entry;
  }
  function readVerified(entry: Entry): string {
    const content = readFileSync(resolveInside(root, entry.canonical_path), 'utf8');
    if (sha256(content) !== entry.content_hash) throw new EngineError('conflict', `${entry.canonical_path} was changed outside the coordinator; reconcile it before patching`);
    return content;
  }
  function findSection(id: string, content: string, sectionId: string): { lines: string[]; section: Section } {
    const section = parseSections(content).find((s) => s.id === sectionId);
    if (!section) throw new EngineError('not_found', `artifact ${id} has no section ${sectionId}`);
    return { lines: content.split('\n'), section };
  }

  return {
    register: (input, content) => serially(async () => {
      const sections = parseSections(content);
      const parsed = ArtifactManifestEntry.safeParse({
        schema_version: 1, ...input, dependencies: input.dependencies ?? [],
        section_ids: sections.map((s) => s.id), content_hash: sha256(content), approved_revision: null, status: 'DRAFT', lock: null,
      });
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      const entry = parsed.data;
      if (manifest.entries[entry.artifact_id]) throw new EngineError('conflict', `artifact ${entry.artifact_id} already exists`);
      const owner = Object.values(manifest.entries).find((e) => e.canonical_path.toLowerCase() === entry.canonical_path.toLowerCase());
      if (owner) throw new EngineError('conflict', `${entry.canonical_path} is already owned by ${owner.artifact_id}`);
      await commit(entry.canonical_path, content, { ...manifest, entries: { ...manifest.entries, [entry.artifact_id]: entry } });
      return entry;
    }),

    apply: (input) => serially(async () => {
      const patch = PatchProposal.parse(input);
      if (patch.content.split('\n').some((line) => OPEN.test(line) || line === CLOSE)) throw new EngineError('invalid', 'patch content must not contain section markers');
      const entry = entryOf(patch.artifact_id, manifest);
      const { lines, section } = findSection(patch.artifact_id, readVerified(entry), patch.section_id);
      const before = bodyOf(lines, section);
      if (sectionHash(before) !== patch.expected_section_hash) throw new EngineError('conflict', `patch ${patch.patch_id} is stale: section ${patch.section_id} has changed since it was prepared`);
      lines.splice(section.open + 1, section.close - section.open - 1, ...patchedBody(before, patch).split('\n'));
      const content = lines.join('\n');
      const next: Entry = { ...entry, content_hash: sha256(content) };
      await commit(entry.canonical_path, content, { ...manifest, entries: { ...manifest.entries, [entry.artifact_id]: next } });
      return next;
    }),

    replace: (artifactId, expectedContentHash, content) => serially(async () => {
      const entry = entryOf(artifactId, manifest);
      readVerified(entry);
      if (entry.content_hash !== expectedContentHash) throw new EngineError('conflict', `${artifactId} has changed since this replacement was prepared`);
      const next: Entry = { ...entry, content_hash: sha256(content), section_ids: parseSections(content).map((s) => s.id) };
      await commit(entry.canonical_path, content, { ...manifest, entries: { ...manifest.entries, [artifactId]: next } });
      return next;
    }),

    approve: (artifactId, sectionId) => serially(async () => {
      const entry = entryOf(artifactId, manifest);
      const { lines, section } = findSection(artifactId, readVerified(entry), sectionId);
      const next: Manifest = { ...manifest, approvals: { ...manifest.approvals, [artifactId]: { ...manifest.approvals[artifactId], [sectionId]: sectionHash(bodyOf(lines, section)) } } };
      await writeFileAtomic(manifestPath, JSON.stringify(next, null, 2) + '\n');
      manifest = next;
    }),

    approvals(artifactId) {
      const content = readFileSync(resolveInside(root, entryOf(artifactId).canonical_path), 'utf8');
      const lines = content.split('\n');
      const sections = parseSections(content);
      return Object.fromEntries(Object.entries(onDisk().approvals[artifactId] ?? {}).map(([id, hash]) => {
        const section = sections.find((s) => s.id === id);
        return [id, section && sectionHash(bodyOf(lines, section)) === hash ? 'valid' : 'stale'] as const;
      }));
    },

    get: (id) => entryOf(id),
    list: () => Object.values(onDisk().entries),
    read: (artifactId) => readFileSync(resolveInside(root, entryOf(artifactId).canonical_path), 'utf8'),
  };
}

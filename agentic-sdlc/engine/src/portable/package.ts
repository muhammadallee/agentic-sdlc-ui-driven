/**
 * What an iteration produced, as one zip a person can keep, share or unpack: the current documents, the code on the
 * iteration branch of each repository, a readable summary and a manifest with checksums.
 * It is a copy: exporting changes nothing here. `iteration.json` and `git/` hold the state and the commits, and make
 * that the package can be imported again.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { EngineError } from '../engine/errors.ts';
import type { IterationDoc, PhaseName } from '../engine/types.ts';
import { git, iterationBranch, repositoryPath, type RepositoryRole } from '../live/repositories.ts';
import type { SimulatedFile } from '../engine/simulation.ts';
import { unzip, zip, type ZipEntry } from '../platform/zip.ts';
import type { CodeBundles, HandoffBundle } from './handoff.ts';

/** Past this a person should clone the repository instead. */
export const MAX_PACKAGE_BYTES = 200 * 1024 * 1024;
/** What the state and the commits in a package may take together once they are unpacked. */
const MAX_IMPORT_BYTES = 512 * 1024 * 1024;
const STATE = 'iteration.json';
const bundlePath = (role: RepositoryRole) => `git/${role}.bundle`;
/** The zip format used here counts files in 16 bits. */
const MAX_PACKAGE_FILES = 60_000;

const ROLES: readonly RepositoryRole[] = ['backend', 'frontend'];
const tooLarge = (role: string) => new EngineError('policy', `The ${role} code is too large to put in one file. Clone the repository instead.`);

export interface PackageDocument {
  phase: PhaseName;
  generation: number;
  content: string;
}
interface PackagedRepository {
  role: RepositoryRole;
  branch: string;
  commit: string;
  files: ZipEntry[];
  /** Links, submodules and names that could unpack outside the folder. */
  left_out: string[];
}

function objects(gitDir: string, ids: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // The catalogue lines come on top of the contents that were measured before.
    const child = execFile('git', [`--git-dir=${gitDir}`, 'cat-file', '--batch'], { encoding: 'buffer', maxBuffer: MAX_PACKAGE_BYTES + ids.length * 100, windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
    child.stdin?.on('error', () => undefined); // Reported by the callback.
    child.stdin?.end(ids.map((id) => `${id}\n`).join(''));
  });
}

/** A tree written by hand can hold names that point elsewhere once they are unpacked. */
const staysInside = (path: string) => !/[\\:]/.test(path) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');

async function readRepository(gitDir: string, role: RepositoryRole, branch: string): Promise<PackagedRepository> {
  const commit = (await git(['rev-parse', '--verify', `refs/heads/${branch}^{commit}`], { gitDir })).trim();
  const listed = (await git(['ls-tree', '-r', '-z', '-l', '--full-tree', commit], { gitDir })).split('\0').filter(Boolean).map((line) => {
    const tab = line.indexOf('\t');
    const [mode = '', , id = '', size = '0'] = line.slice(0, tab).split(/\s+/);
    return { mode, id, size: Number(size) || 0, path: line.slice(tab + 1) };
  });
  const regular = listed.filter((f) => (f.mode === '100644' || f.mode === '100755') && staysInside(f.path));
  if (regular.length > MAX_PACKAGE_FILES || regular.reduce((sum, f) => sum + f.size, 0) > MAX_PACKAGE_BYTES) throw tooLarge(role);
  const raw = regular.length > 0 ? await objects(gitDir, regular.map((f) => f.id)) : Buffer.alloc(0);
  const files: ZipEntry[] = [];
  let at = 0;
  for (const file of regular) {
    const end = raw.indexOf(10, at);
    const [id, type, size] = raw.subarray(at, end).toString('utf8').split(' ');
    if (end < 0 || id !== file.id || type !== 'blob') throw new Error(`git did not return ${file.path}`);
    const data = raw.subarray(end + 1, end + 1 + Number(size));
    at = end + 1 + Number(size) + 1;
    files.push({ path: `code/${role}/${file.path}`, data, ...(file.mode === '100755' ? { executable: true } : {}) });
  }
  return { role, branch, commit, files, left_out: listed.filter((f) => !regular.includes(f)).map((f) => f.path) };
}

const GATE_WORDS = { APPROVED: 'approved', SKIPPED: 'skipped', NOT_APPLICABLE: 'not needed' };

function readme(doc: IterationDoc, workspace: string, documents: string[], repositories: PackagedRepository[], sample: SimulatedFile[]): string {
  const gates = Object.entries(doc.gates).map(([id, g]) => `- ${id}: ${GATE_WORDS[g.status]} by ${g.actor_id} on ${g.timestamp.slice(0, 10)}`);
  const code = repositories.map((r) => `- code/${r.role}: branch ${r.branch}, commit ${r.commit}${r.left_out.length > 0 ? `. Not included: ${r.left_out.join(', ')}` : ''}`);
  for (const role of ROLES) if (sample.some((f) => f.role === role)) code.push(`- code/${role}: a small working example with its tests and a GitLab pipeline`);
  return [
    `# ${doc.title}`, '',
    `Iteration ${doc.id} of ${workspace}. Status when this was exported: ${doc.state.replaceAll('_', ' ').toLowerCase()}.`,
    ...(doc.mode === 'live' ? [] : ['', 'This was a simulated run. The artifacts and the code are examples, and no agent was called.']), '',
    '## Requirements', '', doc.requirements, '',
    '## Artifacts', '', ...(documents.length > 0 ? documents.map((d) => `- ${d}`) : ['None yet.']), '',
    '## Code', '', ...(code.length > 0 ? code : ['No code on this computer for this iteration.']), '',
    '## Decisions', '', ...(gates.length > 0 ? gates : ['No gate has been decided yet.']), '',
    '## Going on with it', '',
    'Import this zip with Import package on the Workspaces page. It puts the iteration back as it was when this was exported.',
    'iteration.json holds its state and git/ its commits. Leave both as they are.', '',
    'manifest.json lists every file with its SHA-256 checksum.', '',
  ].join('\n');
}

export async function buildPackage(input: { dataDir: string; doc: IterationDoc; workspace: string; documents: PackageDocument[]; state: HandoffBundle; code: CodeBundles; sample?: SimulatedFile[] }): Promise<{ name: string; bytes: Uint8Array }> {
  const { dataDir, doc } = input;
  const repositories: PackagedRepository[] = [];
  // The same ones as in the state: a repository that was only read is not part of what the iteration made.
  for (const { role } of input.state.repositories) {
    const gitDir = repositoryPath(dataDir, doc.workspace_id, doc.id, role);
    if (existsSync(gitDir)) repositories.push(await readRepository(gitDir, role, iterationBranch(doc.id)));
  }
  const documents = input.documents.map((d, i) => ({
    path: `artifacts/${String(i + 1).padStart(2, '0')}-${d.phase.replaceAll('_', '-')}.md`, data: Buffer.from(d.content, 'utf8'),
  }));
  const content: ZipEntry[] = [
    { path: 'README.md', data: Buffer.from(readme(doc, input.workspace, documents.map((d) => d.path), repositories, input.sample ?? []), 'utf8') },
    ...documents,
    ...repositories.flatMap((r) => r.files),
    ...(input.sample ?? []).map((f) => ({ path: `code/${f.role}/${f.path}`, data: Buffer.from(f.content, 'utf8') })),
    { path: STATE, data: Buffer.from(JSON.stringify(input.state), 'utf8') },
    ...ROLES.flatMap((role) => { const data = input.code[role]; return data ? [{ path: bundlePath(role), data }] : []; }),
  ];
  const manifest = {
    schema_version: 1, iteration_id: doc.id, title: doc.title, workspace: input.workspace, state: doc.state, simulated: doc.mode !== 'live',
    repositories: repositories.map(({ role, branch, commit, left_out }) => ({ role, branch, commit, left_out })),
    files: content.map((e) => ({ path: e.path, sha256: createHash('sha256').update(e.data).digest('hex') })),
  };
  const slug = doc.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return { name: `${doc.id}${slug ? `-${slug}` : ''}.zip`, bytes: zip([...content, { path: 'manifest.json', data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8') }]) };
}

/** The state and the commits in a package. The state still has to be verified; the commits are checked against it. */
export function openPackage(bytes: Uint8Array): { state: unknown; code: CodeBundles } {
  // Someone who unpacked it and packed the folder again has one folder around everything.
  const inPackage = (path: string) => /^(?:[^/]+\/)?(iteration\.json|git\/(?:backend|frontend)\.bundle)$/.exec(path)?.[1];
  let files: Map<string, Buffer>;
  try {
    files = new Map([...unzip(bytes, (path) => inPackage(path) !== undefined, MAX_IMPORT_BYTES)].map(([path, data]) => [inPackage(path) ?? path, data]));
  } catch (e) {
    throw new EngineError('invalid', `This package cannot be read: ${e instanceof Error ? e.message : String(e)}.`);
  }
  const state = files.get(STATE);
  if (!state) throw new EngineError('invalid', 'This zip is not a package that can be imported. A package exported by an older version holds no state. Export it again.');
  const code: CodeBundles = {};
  for (const role of ROLES) {
    const data = files.get(bundlePath(role));
    if (data) code[role] = data;
  }
  try {
    return { state: JSON.parse(state.toString('utf8')) as unknown, code };
  } catch {
    throw new EngineError('invalid', 'The state in this package cannot be read. Export it again.');
  }
}

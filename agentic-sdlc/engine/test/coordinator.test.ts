import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCoordinator, sectionHash, type Coordinator } from '../src/artifacts/coordinator.ts';

const commit = 'a'.repeat(40);
let root: string;
let c: Coordinator;
const path = 'artifacts/product/requirements.md';
const doc = (auth: string, search: string) => `# Requirements

<!-- dc:section auth -->
${auth}
<!-- /dc:section -->

Text between sections is not owned by any patch.

<!-- dc:section search -->
${search}
<!-- /dc:section -->
`;
const entry = { artifact_id: 'requirements', kind: 'requirements', canonical_path: path, owner: 'requirements', scope: { type: 'product' as const }, base_commit: commit };
function patch(section: string, against: string, content: string, operation: 'replace' | 'append' | 'insert' | 'delete' = 'replace') {
  return { schema_version: 1 as const, patch_id: randomUUID(), iteration_id: 'I-0001', artifact_id: 'requirements', section_id: section, operation, expected_base_commit: commit, expected_section_hash: sectionHash(against), rationale: 'test', affected_ids: [], content };
}
const read = () => readFileSync(join(root, path), 'utf8');

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'agentic-coord-'));
  c = openCoordinator(root);
  await c.register(entry, doc('Sign in with SSO.', 'Search by tag.'));
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('registration', () => {
  it('records the sections and content hash in the manifest', () => {
    expect(c.get('requirements')).toMatchObject({ section_ids: ['auth', 'search'], status: 'DRAFT', content_hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
  it('rejects a second artifact with the same id', async () => {
    await expect(c.register({ ...entry, canonical_path: 'artifacts/product/other.md' }, 'x')).rejects.toThrow(/already exists/);
  });
  it('rejects a second artifact at the same path, ignoring case', async () => {
    await expect(c.register({ ...entry, artifact_id: 'reqs2', canonical_path: 'artifacts/product/Requirements.md' }, 'x')).rejects.toThrow(/already owned by requirements/);
  });
  it('rejects a path outside artifacts/', async () => {
    await expect(c.register({ ...entry, artifact_id: 'evil', canonical_path: 'artifacts/../policy.yaml' }, 'x')).rejects.toThrow();
  });
  it('rejects content that declares the same section twice', async () => {
    await expect(c.register({ ...entry, artifact_id: 'dup', canonical_path: 'artifacts/dup.md' }, '<!-- dc:section a -->\n1\n<!-- /dc:section -->\n<!-- dc:section a -->\n2\n<!-- /dc:section -->\n')).rejects.toThrow(/duplicate section a/);
  });
  it('rejects an unclosed section', async () => {
    await expect(c.register({ ...entry, artifact_id: 'open', canonical_path: 'artifacts/open.md' }, '<!-- dc:section a -->\nno end\n')).rejects.toThrow(/not closed/);
  });
});

describe('patches', () => {
  it('replaces one section and leaves every other byte alone', async () => {
    await c.apply(patch('auth', 'Sign in with SSO.', 'Sign in with SSO or a passkey.'));
    expect(read()).toBe(doc('Sign in with SSO or a passkey.', 'Search by tag.'));
  });
  it.each([
    ['append', 'Search by tag.\nSearch by title.', 'Search by title.'],
    ['insert', 'Search by title.\nSearch by tag.', 'Search by title.'],
    ['delete', '', ''],
  ] as const)('%s', async (operation, expected, content) => {
    await c.apply(patch('search', 'Search by tag.', content, operation));
    expect(read()).toBe(doc('Sign in with SSO.', expected));
  });
  it('rejects a patch written against an older version of the section', async () => {
    await c.apply(patch('auth', 'Sign in with SSO.', 'Passkeys.'));
    await expect(c.apply(patch('auth', 'Sign in with SSO.', 'Passwords.'))).rejects.toThrow(/stale/);
    expect(read()).toContain('Passkeys.');
  });
  it('two patches to different sections, prepared from the same snapshot, both land (AC-29)', async () => {
    const a = patch('auth', 'Sign in with SSO.', 'Passkeys.');
    const b = patch('search', 'Search by tag.', 'Full-text search.');
    await Promise.all([c.apply(a), c.apply(b)]);
    expect(read()).toBe(doc('Passkeys.', 'Full-text search.'));
  });
  it('of two patches to the same section applied at once, exactly one lands (AC-15)', async () => {
    const results = await Promise.allSettled([
      c.apply(patch('auth', 'Sign in with SSO.', 'Passkeys.')),
      c.apply(patch('auth', 'Sign in with SSO.', 'Passwords.')),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });
  it('rejects a patch that would smuggle in section markers', async () => {
    await expect(c.apply(patch('auth', 'Sign in with SSO.', 'x\n<!-- /dc:section -->\n<!-- dc:section search -->\nowned'))).rejects.toThrow(/markers/);
    expect(read()).toBe(doc('Sign in with SSO.', 'Search by tag.'));
  });
  it('rejects a patch for a section that does not exist', async () => {
    await expect(c.apply(patch('billing', '', 'x'))).rejects.toThrow(/no section billing/);
  });
  it('refuses to patch a file that was edited behind the coordinator', async () => {
    writeFileSync(join(root, path), doc('Edited by hand.', 'Search by tag.'));
    await expect(c.apply(patch('search', 'Search by tag.', 'x'))).rejects.toThrow(/changed outside the coordinator/);
  });
});

describe('approvals', () => {
  it('a change invalidates the approval of that section only (AC-29)', async () => {
    await c.approve('requirements', 'auth');
    await c.approve('requirements', 'search');
    await c.apply(patch('search', 'Search by tag.', 'Full-text search.'));
    expect(c.approvals('requirements')).toEqual({ auth: 'valid', search: 'stale' });
  });
});

describe('durability', () => {
  it('survives reopening', async () => {
    await c.apply(patch('auth', 'Sign in with SSO.', 'Passkeys.'));
    expect(openCoordinator(root).get('requirements')).toEqual(c.get('requirements'));
  });
  it.each(['after_intent', 'after_file'] as const)('a crash %s leaves the file and manifest agreeing after reopen (AC-27)', async (point) => {
    const crashing = openCoordinator(root, { hook: (p) => { if (p === point) throw new Error('power cut'); } });
    await expect(crashing.apply(patch('auth', 'Sign in with SSO.', 'Passkeys.'))).rejects.toThrow('power cut');
    const reopened = openCoordinator(root);
    const landed = point === 'after_file';
    expect(read()).toBe(doc(landed ? 'Passkeys.' : 'Sign in with SSO.', 'Search by tag.'));
    // The next patch works, which is only possible if the manifest matches the file.
    await reopened.apply(patch('search', 'Search by tag.', 'Full-text search.'));
  });
});

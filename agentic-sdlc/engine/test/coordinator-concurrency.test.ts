/** Several iterations of one workspace share a coordinator root (AC-29, plan 3.2). */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCoordinator, sectionHash } from '../src/artifacts/coordinator.ts';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agentic-coordinators-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const entry = (id: string) => ({ artifact_id: `SPEC-${id}`, kind: 'spec', canonical_path: `artifacts/specs/${id}.md`, owner: 'coordinator', scope: { type: 'iteration' as const, iteration_id: id }, base_commit: '0'.repeat(40) });
const sectioned = '<!-- dc:section a -->\none\n<!-- /dc:section -->\n<!-- dc:section b -->\ntwo\n<!-- /dc:section -->\n';

describe('two coordinators on one workspace', () => {
  it('one opened earlier does not erase what the other registered since', async () => {
    const first = openCoordinator(root);
    const second = openCoordinator(root);
    await first.register(entry('I-0001'), 'first\n');
    await second.register(entry('I-0002'), 'second\n');
    expect(openCoordinator(root).list().map((e) => e.artifact_id).sort()).toEqual(['SPEC-I-0001', 'SPEC-I-0002']);
  });
  it('registrations in flight at the same time all survive', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `I-${String(i + 1).padStart(4, '0')}`);
    await Promise.all(ids.map((id) => openCoordinator(root).register(entry(id), `${id}\n`)));
    expect(openCoordinator(root).list()).toHaveLength(12);
  });
  it('sees an artifact the other one registered', async () => {
    const first = openCoordinator(root);
    await openCoordinator(root).register(entry('I-0001'), 'hello\n');
    expect(first.read('SPEC-I-0001')).toBe('hello\n');
  });
  it('a path claimed through one cannot be claimed again through the other', async () => {
    const first = openCoordinator(root);
    const second = openCoordinator(root);
    await first.register(entry('I-0001'), 'first\n');
    await expect(second.register({ ...entry('I-0002'), canonical_path: 'artifacts/specs/I-0001.md' }, 'x\n')).rejects.toThrow(/already owned/);
  });
  it('two patches to different sections, sent through different instances, both land (AC-15)', async () => {
    await openCoordinator(root).register(entry('I-0001'), sectioned);
    const patch = (section: string, before: string, content: string) => openCoordinator(root).apply({
      schema_version: 1, patch_id: crypto.randomUUID(), iteration_id: 'I-0001', artifact_id: 'SPEC-I-0001', section_id: section, operation: 'replace',
      expected_base_commit: '0'.repeat(40), expected_section_hash: sectionHash(before), rationale: 'test', affected_ids: [], content,
    });
    await Promise.all([patch('a', 'one', 'uno'), patch('b', 'two', 'dos')]);
    expect(openCoordinator(root).read('SPEC-I-0001')).toContain('uno');
    expect(openCoordinator(root).read('SPEC-I-0001')).toContain('dos');
  });
  it('an approval recorded through one survives a write through the other', async () => {
    const first = openCoordinator(root);
    await first.register(entry('I-0001'), sectioned);
    const second = openCoordinator(root);
    await first.approve('SPEC-I-0001', 'a');
    await second.register(entry('I-0002'), 'second\n');
    expect(openCoordinator(root).approvals('SPEC-I-0001')).toEqual({ a: 'valid' });
  });
});

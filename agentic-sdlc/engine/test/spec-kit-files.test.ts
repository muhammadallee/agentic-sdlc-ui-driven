import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openCoordinator } from '../src/artifacts/coordinator.ts';
import { readSpecKitFile, specKitFiles } from '../src/speckit/files.ts';

let data: string;
beforeEach(async () => {
  data = mkdtempSync(join(tmpdir(), 'agentic-files-'));
  const root = join(data, 'projects', 'w1');
  mkdirSync(root, { recursive: true });
  const c = openCoordinator(root);
  const add = (iteration_id: string, artifact_id: string, kind: string, file: string, owner = 'spec-kit') =>
    c.register({ artifact_id, kind, canonical_path: `artifacts/iterations/${iteration_id}/${file}`, owner, scope: { type: 'iteration', iteration_id }, base_commit: '0'.repeat(40) }, `content of ${file}\n`);
  await add('I-0001', 'CONTRACT-I-0001/api.yaml', 'contract', 'design/contracts/api.yaml');
  await add('I-0001', 'DATAMODEL-I-0001', 'data-model', 'design/data-model.md');
  await add('I-0001', 'SPEC-I-0001', 'spec', 'spec.md');
  await add('I-0001', 'NOTE-I-0001', 'note', 'note.md', 'someone else');
  await add('I-0002', 'SPEC-I-0002', 'spec', 'spec.md');
});
afterEach(() => rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

it('lists what Spec Kit wrote for one iteration, in the order it is read', () => {
  expect(specKitFiles(data, 'w1', 'I-0001').map((f) => f.file)).toEqual(['spec.md', 'design/data-model.md', 'design/contracts/api.yaml']);
  expect(readSpecKitFile(data, 'w1', 'I-0001', 'CONTRACT-I-0001/api.yaml')).toBe('content of design/contracts/api.yaml\n');
});
it('is empty for work that never used Spec Kit', () => {
  expect(specKitFiles(data, 'w2', 'I-0001')).toEqual([]);
  expect(specKitFiles(join(data, 'nothing'), 'w1', 'I-0001')).toEqual([]);
});
it('reads only what it lists', () => {
  for (const id of ['SPEC-I-0002', 'NOTE-I-0001', '../../manifest.json', 'spec.md']) expect(() => readSpecKitFile(data, 'w1', 'I-0001', id)).toThrow(/does not exist/);
});

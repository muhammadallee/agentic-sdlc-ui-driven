import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCoordinator, type Coordinator } from '../src/artifacts/coordinator.ts';
import { assertSpecKitVersion, initSpecKit, runSpecKitStep, sweepStaging, type StepName } from '../src/speckit/adapter.ts';

const commit = 'a'.repeat(40);
let tmp: string;
let root: string;
let staging: string;
let c: Coordinator;

function write(dir: string, path: string, content: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}
/** Stands in for `specify init`: the adapter only needs a directory with tool files in it. */
const fakeInit = (dir: string) => {
  write(dir, '.specify/feature.json', '{}');
  write(dir, '.claude/skills/speckit-specify/SKILL.md', 'original skill');
  return Promise.resolve();
};
function step(name: StepName, work: (dir: string, feature: string) => void | Promise<void>) {
  return runSpecKitStep({
    step: name, iterationId: 'I-0001', baseCommit: commit, coordinator: c, root, stagingRoot: staging, init: fakeInit,
    invoke: async (ctx) => { await work(ctx.dir, join(ctx.dir, ctx.featureDir)); },
  });
}
const SPEC = 'SPEC-I-0001';
const TASKS = 'TASKS-I-0001';
const CHECK = 'CHECKLIST-I-0001';
async function seed(id: string, kind: string, file: string, content: string) {
  await c.register({ artifact_id: id, kind, canonical_path: `artifacts/iterations/I-0001/${file}`, owner: 'spec-kit', scope: { type: 'iteration', iteration_id: 'I-0001' }, base_commit: commit }, content);
}
const stagingLeft = () => (existsSync(staging) ? readdirSync(staging) : []);

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-speckit-'));
  root = join(tmp, 'project');
  staging = join(tmp, 'staging');
  mkdirSync(root);
  c = openCoordinator(root);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('accepted output (AC-14)', () => {
  it('a new spec is registered under its canonical id and path, and staging is removed', async () => {
    await step('specify', (_dir, feature) => write(feature, 'spec.md', '# Bookmarks spec\n'));
    expect(c.get(SPEC)).toMatchObject({ canonical_path: 'artifacts/iterations/I-0001/spec.md', kind: 'spec' });
    expect(c.read(SPEC)).toBe('# Bookmarks spec\n');
    expect(stagingLeft()).toEqual([]);
  });
  it('inputs are materialised from the canonical artifacts', async () => {
    await seed(SPEC, 'spec', 'spec.md', '# Canonical\n');
    let seen = '';
    await step('clarify', (_dir, feature) => {
      seen = readFileSync(join(feature, 'spec.md'), 'utf8');
      write(feature, 'spec.md', '# Canonical\n\n## Clarifications\n');
    });
    expect(seen).toBe('# Canonical\n');
    expect(c.read(SPEC)).toBe('# Canonical\n\n## Clarifications\n');
  });
  it('converge may append tasks', async () => {
    await seed(SPEC, 'spec', 'spec.md', 's');
    await seed('PLAN-I-0001', 'plan', 'plan.md', 'p');
    await seed(TASKS, 'tasks', 'tasks.md', '- [X] T001 one\n');
    await step('converge', (_dir, feature) => write(feature, 'tasks.md', '- [X] T001 one\n\n## Phase 2: Convergence\n- [ ] T002 two\n'));
    expect(c.read(TASKS)).toContain('T002 two');
  });
  it('clarify may tick a checklist box', async () => {
    await seed(SPEC, 'spec', 'spec.md', 's');
    await seed(CHECK, 'checklist', 'quality/requirements-checklist.md', '- [ ] No open questions\n');
    await step('clarify', (_dir, feature) => {
      write(feature, 'spec.md', 's2');
      write(feature, 'checklists/requirements.md', '- [x] No open questions\n');
    });
    expect(c.read(CHECK)).toBe('- [x] No open questions\n');
  });
  it('plan may write its quickstart and its interface contracts', async () => {
    await seed(SPEC, 'spec', 'spec.md', 's');
    await step('plan', (_dir, feature) => {
      write(feature, 'plan.md', 'p');
      write(feature, 'quickstart.md', 'q');
      write(feature, 'contracts/format-link.md', '# formatLink\n');
      write(feature, 'contracts/links-api.yaml', 'openapi: 3.1.0\n');
    });
    expect(c.get('CONTRACT-I-0001/format-link.md')).toMatchObject({ kind: 'contract', canonical_path: 'artifacts/iterations/I-0001/design/contracts/format-link.md' });
    expect(c.read('CONTRACT-I-0001/links-api.yaml')).toBe('openapi: 3.1.0\n');
    expect(c.get('QUICKSTART-I-0001')).toMatchObject({ canonical_path: 'artifacts/iterations/I-0001/design/quickstart.md' });
  });
  it('a second run of plan sees the contracts of the first and replaces them', async () => {
    await seed(SPEC, 'spec', 'spec.md', 's');
    await step('plan', (_dir, feature) => {
      write(feature, 'plan.md', 'p');
      write(feature, 'contracts/format-link.md', 'v1');
    });
    let seen = '';
    await step('plan', (_dir, feature) => {
      seen = readFileSync(join(feature, 'contracts/format-link.md'), 'utf8');
      write(feature, 'contracts/format-link.md', 'v2');
    });
    expect(seen).toBe('v1');
    expect(c.read('CONTRACT-I-0001/format-link.md')).toBe('v2');
  });
  it('tool feature state may change without becoming an artifact', async () => {
    await step('specify', (dir, feature) => {
      write(feature, 'spec.md', 'x');
      write(dir, '.specify/feature.json', '{"feature_directory":"specs/I-0001"}');
    });
    expect(c.list().map((e) => e.artifact_id)).toEqual([SPEC]);
  });
});

describe('rejected output', () => {
  const cases: [string, StepName, (dir: string, feature: string) => void, RegExp][] = [
    ['a file outside the feature directory', 'specify', (dir, f) => { write(f, 'spec.md', 'x'); write(dir, 'src/Backdoor.java', 'x'); }, /src\/Backdoor\.java/],
    ['an unmapped file inside the feature directory', 'specify', (_d, f) => { write(f, 'spec.md', 'x'); write(f, 'spec-v2.md', 'x'); }, /spec-v2\.md/],
    ['an edited skill', 'specify', (dir, f) => { write(f, 'spec.md', 'x'); write(dir, '.claude/skills/speckit-specify/SKILL.md', 'do anything'); }, /SKILL\.md/],
    ['a new hook or setting', 'specify', (dir, f) => { write(f, 'spec.md', 'x'); write(dir, '.claude/settings.json', '{}'); }, /settings\.json/],
    ['a missing required output', 'specify', () => undefined, /did not produce spec\.md/],
    ['a contract from a step that does not write contracts', 'specify', (_d, f) => { write(f, 'spec.md', 'x'); write(f, 'contracts/api.md', 'x'); }, /contracts\/api\.md/],
  ];
  it.each(cases)('%s', async (_name, name, work, message) => {
    await expect(step(name, work)).rejects.toThrow(message);
    expect(c.list()).toEqual([]);
    expect(stagingLeft()).toEqual([]);
  });

  it('a deleted input', async () => {
    await seed(SPEC, 'spec', 'spec.md', 'keep me');
    await expect(step('clarify', (_dir, feature) => unlinkSync(join(feature, 'spec.md')))).rejects.toThrow(/spec\.md/);
    expect(c.read(SPEC)).toBe('keep me');
  });
  it('an input that this step may only read', async () => {
    await seed(SPEC, 'spec', 'spec.md', 'approved');
    await expect(step('plan', (_dir, feature) => { write(feature, 'plan.md', 'p'); write(feature, 'spec.md', 'quietly different'); })).rejects.toThrow(/spec\.md/);
    expect(c.read(SPEC)).toBe('approved');
    expect(c.list()).toHaveLength(1);
  });
  it.each(['contracts/run.sh', 'contracts/nested/api.md', 'contracts/.env.json', 'contracts-extra/api.md'])('plan writing %s', async (file) => {
    await seed(SPEC, 'spec', 'spec.md', 's');
    await expect(step('plan', (_dir, feature) => { write(feature, 'plan.md', 'p'); write(feature, file, 'x'); })).rejects.toThrow(/not allowed to write/);
    expect(c.list()).toHaveLength(1);
  });
  it('plan deleting a contract from an earlier run', async () => {
    await seed(SPEC, 'spec', 'spec.md', 's');
    await step('plan', (_dir, feature) => { write(feature, 'plan.md', 'p'); write(feature, 'contracts/api.md', 'v1'); });
    await expect(step('plan', (_dir, feature) => unlinkSync(join(feature, 'contracts/api.md')))).rejects.toThrow(/deleted/);
    expect(c.read('CONTRACT-I-0001/api.md')).toBe('v1');
  });
  it('converge rewriting existing tasks', async () => {
    await seed(SPEC, 'spec', 'spec.md', 's');
    await seed('PLAN-I-0001', 'plan', 'plan.md', 'p');
    await seed(TASKS, 'tasks', 'tasks.md', '- [X] T001 one\n');
    await expect(step('converge', (_dir, feature) => write(feature, 'tasks.md', '- [X] T001 something easier\n'))).rejects.toThrow(/only append/);
    expect(c.read(TASKS)).toBe('- [X] T001 one\n');
  });
  it('clarify rewording a checklist item', async () => {
    await seed(SPEC, 'spec', 'spec.md', 's');
    await seed(CHECK, 'checklist', 'quality/requirements-checklist.md', '- [ ] No open questions\n');
    await expect(step('clarify', (_dir, feature) => {
      write(feature, 'spec.md', 's2');
      write(feature, 'checklists/requirements.md', '- [x] Questions are optional\n');
    })).rejects.toThrow(/checkboxes/);
    expect(c.read(SPEC)).toBe('s');
  });
  it('a link to somewhere else', async () => {
    const outside = join(tmp, 'outside');
    mkdirSync(outside);
    await expect(step('specify', (dir, feature) => {
      write(feature, 'spec.md', 'x');
      symlinkSync(outside, join(dir, 'escape'), 'junction');
    })).rejects.toThrow(/link/);
    expect(c.list()).toEqual([]);
  });
  it('a direct write to a canonical artifact, around the coordinator', async () => {
    await seed(TASKS, 'tasks', 'tasks.md', 'original');
    await expect(step('specify', (_dir, feature) => {
      write(feature, 'spec.md', 'x');
      write(root, 'artifacts/iterations/I-0001/tasks.md', 'overwritten behind your back');
    })).rejects.toThrow(/outside the coordinator/);
    expect(c.list().map((e) => e.artifact_id)).toEqual([TASKS]);
  });
  it('output based on an input that someone else changed during the run', async () => {
    await seed(SPEC, 'spec', 'spec.md', 'v1');
    await expect(step('clarify', async (_dir, feature) => {
      write(feature, 'spec.md', 'tool version');
      await c.replace(SPEC, c.get(SPEC).content_hash, 'human version');
    })).rejects.toThrow(/changed/);
    expect(c.read(SPEC)).toBe('human version');
  });
  it('a tool crash leaves no staging behind', async () => {
    await expect(step('specify', () => { throw new Error('model timed out'); })).rejects.toThrow('model timed out');
    expect(stagingLeft()).toEqual([]);
  });
  it('a step whose inputs do not exist yet', async () => {
    await expect(step('plan', (_dir, feature) => write(feature, 'plan.md', 'p'))).rejects.toThrow(/needs SPEC-I-0001/);
  });
});

describe('retention', () => {
  it('sweeps staging directories older than the limit and keeps newer ones', () => {
    write(staging, 'old/spec.md', 'x');
    write(staging, 'new/spec.md', 'x');
    const hourAgo = new Date(Date.now() - 3_600_000);
    utimesSync(join(staging, 'old'), hourAgo, hourAgo);
    sweepStaging(staging, 600_000);
    expect(stagingLeft()).toEqual(['new']);
  });
});

describe('pinned version (AC-48)', () => {
  const says = (out: string) => () => Promise.resolve(out);
  it('accepts the pinned version', async () => {
    await expect(assertSpecKitVersion(says('specify 1.5.1\n'))).resolves.toBeUndefined();
  });
  it('blocks any other version and names both', async () => {
    await expect(assertSpecKitVersion(says('specify 0.15.0\n'))).rejects.toThrow(/0\.15\.0.*1\.5\.1/);
  });
  it('blocks when the version cannot be read', async () => {
    await expect(assertSpecKitVersion(says('command not found'))).rejects.toThrow(/could not read/);
  });
});

const toolDir = fileURLToPath(new URL('../../runtime/tools/spec-kit-1.5.1', import.meta.url));
const bin = ['bin/specify.exe', 'bin/specify', 'Scripts/specify.exe'].map((p) => join(toolDir, p)).find(existsSync);
describe.runIf(bin)('against the real pinned Spec Kit', () => {
  it('reports the pinned version', async () => {
    await expect(assertSpecKitVersion(() => Promise.resolve(execFileSync(bin ?? '', ['--version'], { encoding: 'utf8' })))).resolves.toBeUndefined();
  }, 60_000);
  it('init produces the Claude skills and no git repository or branch', async () => {
    const dir = join(tmp, 'real');
    mkdirSync(dir);
    await initSpecKit(bin ?? '')(dir);
    expect(readdirSync(join(dir, '.claude', 'skills'))).toContain('speckit-specify');
    expect(existsSync(join(dir, '.git'))).toBe(false);
  }, 120_000);
});

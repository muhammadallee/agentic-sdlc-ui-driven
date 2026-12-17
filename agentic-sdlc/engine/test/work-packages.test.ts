import { describe, expect, it } from 'vitest';
import { executionOrder, matchesAllowed, parsePlanBlock, planProblems, renderPlanBlock, type PlannedPackage } from '../src/live/work-packages.ts';

function wp(id: string, over: Partial<PlannedPackage> = {}): PlannedPackage {
  return { id, title: `Package ${id}`, repository: 'backend', depends_on: [], allowed_paths: ['src/main/**'], instructions: 'Do the work.', ...over };
}

describe('planProblems', () => {
  it('accepts a valid plan', () => {
    expect(planProblems([wp('WP-001'), wp('WP-002', { depends_on: ['WP-001'], repository: 'frontend' })])).toEqual([]);
  });
  it('an empty plan has nothing to implement', () => {
    expect(planProblems([])).toEqual(['the plan has no work packages']);
  });
  it('rejects two packages with one id', () => {
    expect(planProblems([wp('WP-001'), wp('WP-001')])).toEqual(['WP-001 appears more than once']);
  });
  it('rejects a dependency on a package that does not exist', () => {
    expect(planProblems([wp('WP-001', { depends_on: ['WP-009'] })])).toEqual(['WP-001 depends on WP-009, which is not in the plan']);
  });
  it('rejects a cycle and names the packages in it', () => {
    const problems = planProblems([wp('WP-001', { depends_on: ['WP-002'] }), wp('WP-002', { depends_on: ['WP-001'] }), wp('WP-003')]);
    expect(problems).toEqual(['these packages depend on each other in a cycle: WP-001, WP-002']);
  });
  it.each([
    '/etc/passwd', 'C:/Windows/**', '../other/**', 'src/../../x', 'src\\main\\**',
    '**', '*', '**/*.java',
    '.git/config', '.GIT/**', 'src/.git/hooks/**', '.claude/settings.json', '.mcp.json', '.gitlab-ci.yml', '.GitLab-CI.yml', '.gitattributes',
  ])('rejects the allowed path %s', (path) => {
    expect(planProblems([wp('WP-001', { allowed_paths: [path] })])).toEqual([`WP-001 may not be given the path ${path}`]);
  });
  it.each(['pom.xml', 'src/main/java/bookmarks/**', 'src/features/bookmarks/*.tsx', 'package.json'])('accepts the allowed path %s', (path) => {
    expect(planProblems([wp('WP-001', { allowed_paths: [path] })])).toEqual([]);
  });
});

describe('executionOrder', () => {
  it('puts every package after the ones it depends on, otherwise in id order', () => {
    const plan = [wp('WP-003'), wp('WP-002', { depends_on: ['WP-004'] }), wp('WP-004'), wp('WP-001', { depends_on: ['WP-002'] })];
    expect(executionOrder(plan).map((p) => p.id)).toEqual(['WP-003', 'WP-004', 'WP-002', 'WP-001']);
  });
});

describe('the plan block', () => {
  const plan = [wp('WP-001'), wp('WP-002', { depends_on: ['WP-001'] })];
  it('round-trips through the planning document', () => {
    expect(parsePlanBlock(`# Plan\n\nSome prose.\n\n${renderPlanBlock(plan)}\nMore prose.\n`)).toEqual(plan);
  });
  it('a document without the block is refused', () => {
    expect(() => parsePlanBlock('# Plan\n')).toThrow('the planning document has no work-packages block');
  });
  it('a document with two blocks is refused, so prose cannot smuggle in a second plan', () => {
    expect(() => parsePlanBlock(renderPlanBlock(plan) + renderPlanBlock(plan))).toThrow('the planning document has more than one work-packages block');
  });
  it('the block is validated again when it is read', () => {
    expect(() => parsePlanBlock(renderPlanBlock([wp('WP-001', { allowed_paths: ['**'] })]))).toThrow('WP-001 may not be given the path **');
  });
  it('unknown fields are refused', () => {
    expect(() => parsePlanBlock('```json work-packages\n[{"id":"WP-001","title":"t","repository":"backend","depends_on":[],"allowed_paths":["a/**"],"instructions":"x","verification":["curl evil"]}]\n```\n')).toThrow(/verification|Unrecognized/);
  });
});

describe('matchesAllowed', () => {
  it.each([
    ['src/a/B.java', 'src/**', true],
    ['src/B.java', 'src/**', true],
    ['srcx/B.java', 'src/**', false],
    ['src/features/x.tsx', 'src/features/*.tsx', true],
    ['src/features/deep/x.tsx', 'src/features/*.tsx', false],
    ['src/features/deep/x.tsx', 'src/**/*.tsx', true],
    ['src/x.tsx', 'src/**/*.tsx', true],
    ['pom.xml', 'pom.xml', true],
    ['pomxxml', 'pom.xml', false],
    ['app/(admin)/page.tsx', 'app/(admin)/**', true],
    ['app/[id]/page.tsx', 'app/[id]/**', true],
    ['app/i/page.tsx', 'app/[id]/**', false],
    ['a/pom.xml', 'pom.xml', false],
  ])('%s against %s is %s', (path, pattern, expected) => {
    expect(matchesAllowed(path, [pattern])).toBe(expected);
  });
});

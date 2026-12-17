/** Which repositories a release touches, and under which version (plan sections 7.1 and 7.3). */
import { describe, expect, it } from 'vitest';
import { nextVersion, planScope, versionProblem, type ComponentFacts } from '../src/release/scope.ts';

const sha = (c: string) => c.repeat(40);

describe('the next version', () => {
  it.each([
    [[], '1.0.0.0'],
    [['1.0.0.0'], '1.0.0.1'],
    [['1.0.0.0', '1.0.0.1'], '1.0.0.2'],
    [['1.0.0.9', '1.0.0.10', '1.0.0.2'], '1.0.0.11'],
    [['1.2.3.4', '1.10.0.0'], '1.10.0.1'],
  ])('after %j is %s', (published, expected) => {
    expect(nextVersion(published)).toBe(expected);
  });
});

describe('a proposed version', () => {
  it.each(['1.0.0.0', '2.14.3.120', '0.0.0.1'])('%s is fine', (version) => {
    expect(versionProblem(version, [])).toBeNull();
  });
  it.each(['1.0.0', '1.0.0.0.0', 'v1.0.0.0', '1.0.0.-1', '1.0.0.01', '1.0.0.x', '', '1.0.0.0 '])('%j is not four numbers', (version) => {
    expect(versionProblem(version, [])).toMatch(/major\.minor\.hotfix\.build/);
  });
  it('one that was already used is refused', () => {
    expect(versionProblem('1.0.0.1', ['1.0.0.0', '1.0.0.1'])).toMatch(/already/);
  });
  it('one older than the last release is refused', () => {
    expect(versionProblem('1.0.0.5', ['1.0.1.0'])).toMatch(/newer than 1\.0\.1\.0/);
  });
});

describe('scope', () => {
  const component = (role: ComponentFacts['role'], over: Partial<ComponentFacts> = {}): ComponentFacts => ({
    role, baseline: sha('a'), candidate: sha('b'), treeChanged: true, commits: [sha('b')], ...over,
  });
  const unchanged = (role: ComponentFacts['role']) => component(role, { candidate: sha('a'), treeChanged: false, commits: [] });
  const approved = new Set([sha('b')]);
  const scope = (facts: ComponentFacts[], accepted: string[] = []) => planScope(facts, approved, new Set(accepted));

  it('all three changed: all three take part (AC-32)', () => {
    expect(scope([component('frontend'), component('backend'), component('orchestration')])).toEqual({
      changed: ['frontend', 'backend', 'orchestration'], unchanged: [], unapproved: [], problems: [],
    });
  });
  it('frontend and orchestration changed: the backend stays out (AC-33)', () => {
    expect(scope([component('frontend'), unchanged('backend'), component('orchestration')])).toMatchObject({ changed: ['frontend', 'orchestration'], unchanged: ['backend'] });
  });
  it('only the backend changed (AC-33)', () => {
    expect(scope([unchanged('frontend'), component('backend'), unchanged('orchestration')])).toMatchObject({ changed: ['backend'], unchanged: ['frontend', 'orchestration'] });
  });
  it('nothing changed: there is nothing to release (AC-34)', () => {
    expect(scope([unchanged('frontend'), unchanged('orchestration')]).problems).toEqual(['Nothing has changed since the last release, so there is nothing to release.']);
  });
  it('commits that leave the files exactly as they were do not make a repository changed', () => {
    const reverted = component('frontend', { treeChanged: false, commits: [sha('b')] });
    expect(scope([reverted, component('backend')])).toMatchObject({ changed: ['backend'], unchanged: ['frontend'] });
  });
  it('a commit that no selected iteration accounts for is named and blocks (AC-38)', () => {
    const result = scope([component('frontend', { commits: [sha('b'), sha('c')] })]);
    expect(result.unapproved).toEqual([{ role: 'frontend', sha: sha('c') }]);
    expect(result.problems).toEqual([`frontend contains commit ${sha('c').slice(0, 12)}, which is not part of any selected iteration.`]);
  });
  it('the approver can take such a commit into scope by naming its exact sha', () => {
    expect(scope([component('frontend', { commits: [sha('b'), sha('c')] })], [sha('c')]).problems).toEqual([]);
  });
  it('accepting one commit does not accept the next one', () => {
    expect(scope([component('frontend', { commits: [sha('c'), sha('d')] })], [sha('c')]).unapproved).toEqual([{ role: 'frontend', sha: sha('d') }]);
  });
  it('out-of-band commits are reported even where they cancel out', () => {
    const result = scope([component('frontend', { treeChanged: false, commits: [sha('c')] }), component('backend')]);
    expect(result.unapproved).toEqual([{ role: 'frontend', sha: sha('c') }]);
  });
});

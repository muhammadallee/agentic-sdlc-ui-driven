import { describe, expect, it } from 'vitest';
import { readJunit, requirementsIn } from '../src/results/junit.ts';
import { promisesProblem, renderPromises, requirementSha, type RequirementPromise } from '../src/results/promises.ts';
import { isCurrent, resultOf, type Evidence } from '../src/results/results.ts';

const promise: RequirementPromise = { id: 'REQ-001', text: 'A bookmark is kept.', broken_when: 'It is gone after a reload.' };
const second: RequirementPromise = { id: 'REQ-002', text: 'Tags are shown.', broken_when: 'No tag appears.' };
const document = '# Requirements\n\n### REQ-001: Keep\n\n### REQ-002: Tags (see REQ-001)';

describe('what each requirement promises', () => {
  it('accepts one promise for each requirement of the document', () => {
    expect(promisesProblem(document, [promise, second])).toBeNull();
  });
  it.each([
    ['one that is not in the document', [promise, second, { ...second, id: 'REQ-009' }], /REQ-009 is not in/],
    ['the same one twice', [promise, promise, second], /REQ-001 is listed twice/],
    ['a requirement that was left out', [promise], /REQ-002 is in the document without/],
  ])('refuses %s', (_, promises, problem) => {
    expect(promisesProblem(document, promises)).toMatch(problem);
  });
  it('is shown on one line each, and is another promise once a word changes', () => {
    expect(renderPromises([{ ...promise, broken_when: 'It is\ngone.' }])).toContain('- **REQ-001**: It is gone.');
    expect(requirementSha({ ...promise, text: 'A bookmark is lost.' })).not.toBe(requirementSha(promise));
  });
});

const suite = (cases: string) => `<?xml version="1.0"?>\n<testsuites name="all"><testsuite name="a">${cases}</testsuite></testsuites>`;

describe('a test report', () => {
  it('tells passed, failed and skipped tests apart', () => {
    expect(readJunit(suite(`
      <testcase name="REQ-001 a saved bookmark &gt; survives" classname="src/a.test.ts" time="0.1"/>
      <testcase name='REQ-002 tags' file="b.test.ts"><failure message="no &lt;li&gt;">text</failure></testcase>
      <testcase name="REQ-002 error"><error/></testcase>
      <testcase name="other"><skipped/></testcase>`))).toEqual([
      { name: 'REQ-001 a saved bookmark > survives', place: 'src/a.test.ts', outcome: 'passed', requirements: ['REQ-001'] },
      { name: 'REQ-002 tags', place: 'b.test.ts', outcome: 'failed', requirements: ['REQ-002'] },
      { name: 'REQ-002 error', place: '', outcome: 'failed', requirements: ['REQ-002'] },
      { name: 'other', place: '', outcome: 'skipped', requirements: [] },
    ]);
  });
  it('does not take what a test printed for a result', () => {
    const printed = '<testcase name="REQ-001 x"><system-out><![CDATA[<failure> </testcase>]]></system-out></testcase>';
    expect(readJunit(suite(printed))?.[0]?.outcome).toBe('passed');
  });
  it.each([
    ['is empty', ''], ['was cut off', suite('<testcase name="REQ-001 x"/>').slice(0, -20)], ['is another document', '<html></html>'],
    ['is not markup', 'Error: no tests'], ['closes in the wrong order', '<testsuite><testcase name="x"></testsuite></testcase>'],
  ])('says nothing when it %s', (_, xml) => {
    expect(readJunit(xml)).toBeNull();
  });
  it('finds the requirements in a name, also as Java has to write them', () => {
    expect(requirementsIn('REQ-001 and REQ-002, REQ-001 again')).toEqual(['REQ-001', 'REQ-002']);
    expect(requirementsIn('req_003_keepsBookmark')).toEqual(['REQ-003']);
    expect(requirementsIn('PREREQ-001')).toEqual([]);
  });
});

describe('the result of a requirement', () => {
  const test = (outcome: 'passed' | 'failed' | 'skipped', name = 'REQ-001 kept') => ({ name, place: 'a.test.ts', outcome, requirements: ['REQ-001'] });
  const evidence = (over: Partial<Evidence> = {}): Evidence => ({
    reports: [{ repository: 'frontend', tests: [test('passed')] }], approved: true, checks_sha: 'c', code: 'x',
    broken: new Map([['REQ-001', new Set(['REQ-001 kept'])]]), at: '2027-01-02T00:00:00.000Z', ...over,
  });
  const reports = (...tests: ReturnType<typeof test>[]): Evidence['reports'] => [{ repository: 'frontend', tests }];

  it('is shown when a test passed and noticed the broken code', () => {
    expect(resultOf(promise, evidence())).toMatchObject({ value: 'shown', set_by: 'engine', checks: [{ passed: true, failed_on_broken_code: true }] });
  });
  it.each<[string, Partial<Evidence>, 'failed' | 'unknown', RegExp]>([
    ['one of its tests failed', { reports: reports(test('passed'), test('failed', 'REQ-001 b')) }, 'failed', /1 of its 2 tests failed/],
    ['a test failed and another report is missing', { reports: [...reports(test('failed')), { repository: 'backend', tests: null }] }, 'failed', /failed/],
    ['no test names it', { reports: reports() }, 'unknown', /No test names it/],
    ['its tests were skipped', { reports: reports(test('skipped')) }, 'unknown', /skipped/],
    ['there is no report', { reports: [{ repository: 'frontend', tests: null }] }, 'unknown', /frontend has no test report/],
    ['the report of the other part is missing', { reports: [...reports(test('passed')), { repository: 'backend', tests: null }] }, 'unknown', /passed, but the backend/],
    ['the requirements were never approved', { approved: false }, 'unknown', /nobody approved/],
    ['it was not broken on purpose', { broken: new Map() }, 'unknown', /nobody tried/],
    ['its tests did not notice', { broken: new Map([['REQ-001', new Set<string>()]]) }, 'unknown', /still passed when it was broken/],
  ])('is not shown when %s', (_, over, value, reason) => {
    const result = resultOf(promise, evidence(over));
    expect(result.value).toBe(value);
    expect(result.reason).toMatch(reason);
  });
  it('becomes history when the sentence, a check or the code changes', () => {
    const result = resultOf(promise, evidence());
    expect(isCurrent(result, result.about)).toBe(true);
    for (const key of ['requirement_sha', 'checks_sha', 'code'] as const) expect(isCurrent(result, { ...result.about, [key]: 'other' })).toBe(false);
  });
});

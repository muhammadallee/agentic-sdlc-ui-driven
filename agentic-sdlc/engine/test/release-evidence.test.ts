/** Whether CI has proven a candidate commit (plan section 7.2). */
import { describe, expect, it } from 'vitest';
import { judgePipeline, type JobFact, type PipelineFact, type Requirement } from '../src/release/evidence.ts';

const sha = 'b'.repeat(40);
const requirement: Requirement = { role: 'frontend', sha, ref: 'main', source: 'push', jobs: ['test', 'security'] };
const pipeline = (over: Partial<PipelineFact> = {}): PipelineFact => ({ id: 10, sha, ref: 'main', source: 'push', status: 'success', ...over });
const job = (name: string, over: Partial<JobFact> = {}): JobFact => ({ id: name.length, name, status: 'success', allow_failure: false, ...over });
const green = [job('test'), job('security')];
const judge = (pipelines: PipelineFact[], jobs: JobFact[] = green) => judgePipeline(requirement, pipelines, () => Promise.resolve(jobs));

describe('a required pipeline', () => {
  it('is proven by a successful run of the right commit, ref and source with every mandatory job passed', async () => {
    expect(await judge([pipeline()])).toEqual({ status: 'passed', pipeline_id: 10, job_ids: [4, 8] });
  });

  it.each(['pending', 'running', 'created', 'waiting_for_resource', 'preparing', 'scheduled'])('is waited for while %s', async (status) => {
    expect(await judge([pipeline({ status })])).toMatchObject({ status: 'waiting' });
  });
  it('is waited for while it does not exist yet', async () => {
    expect(await judge([])).toMatchObject({ status: 'waiting', reason: expect.stringContaining('no push pipeline on main') });
  });

  it.each(['failed', 'canceled', 'skipped', 'manual', 'some_status_from_the_future'])('blocks when %s', async (status) => {
    expect(await judge([pipeline({ status })])).toMatchObject({ status: 'failed', reason: expect.stringContaining(status) });
  });

  it.each([
    ['another commit', { sha: 'c'.repeat(40) }],
    ['another ref', { ref: 'feature-agentic/i-0001' }],
    ['another source', { source: 'web' }],
  ])('is not proven by a green run of %s', async (_name, over) => {
    expect(await judge([pipeline(over)])).toMatchObject({ status: 'waiting' });
  });

  it('a failed one names the jobs that failed it', async () => {
    const jobs = [job('test'), job('security', { status: 'failed' }), job('lighthouse', { status: 'failed', allow_failure: true })];
    expect(await judge([pipeline({ status: 'failed' })], jobs)).toEqual({ status: 'failed', reason: `frontend: pipeline 10 for ${sha.slice(0, 12)} is failed (failing job: security).` });
  });
  it('a failed one is still a failure when its jobs cannot be read', async () => {
    const judged = await judgePipeline(requirement, [pipeline({ status: 'failed' })], () => Promise.reject(new Error('unreachable')));
    expect(judged).toEqual({ status: 'failed', reason: `frontend: pipeline 10 for ${sha.slice(0, 12)} is failed.` });
  });
  it('a newer failed run outranks an older green one', async () => {
    expect(await judge([pipeline({ id: 10 }), pipeline({ id: 11, status: 'failed' })])).toMatchObject({ status: 'failed' });
  });
  it('a newer running run means waiting, whatever the older one said', async () => {
    expect(await judge([pipeline({ id: 11, status: 'running' }), pipeline({ id: 10 })])).toMatchObject({ status: 'waiting' });
  });
});

describe('mandatory jobs inside a green pipeline', () => {
  it('a missing one blocks', async () => {
    expect(await judge([pipeline()], [job('test')])).toMatchObject({ status: 'failed', reason: expect.stringContaining('security') });
  });
  it.each(['failed', 'skipped', 'manual', 'canceled'])('one that is %s blocks', async (status) => {
    expect(await judge([pipeline()], [job('test'), job('security', { status })])).toMatchObject({ status: 'failed' });
  });
  it('one that may fail cannot stand in for a control, even when it happened to pass', async () => {
    expect(await judge([pipeline()], [job('test'), job('security', { allow_failure: true })])).toMatchObject({ status: 'failed', reason: expect.stringContaining('allowed to fail') });
  });
  it('a failed job that is not mandatory and is allowed to fail does not block', async () => {
    expect(await judge([pipeline()], [...green, job('lighthouse', { status: 'failed', allow_failure: true })])).toMatchObject({ status: 'passed' });
  });
  it('a retried job counts by its newest attempt', async () => {
    expect(await judge([pipeline()], [job('test', { id: 1, status: 'failed' }), job('test', { id: 2 }), job('security', { id: 3 })])).toEqual({ status: 'passed', pipeline_id: 10, job_ids: [2, 3] });
  });
  it('a requirement that names no jobs is refused: a bare green light proves nothing', async () => {
    expect(await judgePipeline({ ...requirement, jobs: [] }, [pipeline()], () => Promise.resolve(green))).toMatchObject({ status: 'failed', reason: expect.stringContaining('no mandatory jobs') });
  });
});

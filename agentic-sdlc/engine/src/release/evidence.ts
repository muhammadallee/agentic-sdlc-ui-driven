/**
 * Judges whether CI has proven one candidate commit (plan section 7.2).
 *
 * "Passed" needs a pipeline for the exact commit, ref and source, whose newest run succeeded and in
 * which every mandatory job ran, was not allowed to fail, and succeeded. Anything unrecognised fails.
 */
import type { Role } from './scope.ts';

export interface Requirement {
  role: Role;
  sha: string;
  ref: string;
  source: string;
  /** Names of the jobs that must have passed. */
  jobs: string[];
}
export interface PipelineFact {
  id: number;
  sha: string;
  ref: string;
  source: string;
  status: string;
}
export interface JobFact {
  id: number;
  name: string;
  status: string;
  allow_failure: boolean;
}

export type Judgement =
  | { status: 'passed'; pipeline_id: number; job_ids: number[] }
  | { status: 'waiting'; reason: string }
  | { status: 'failed'; reason: string };

const STILL_GOING = new Set(['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'scheduled']);

export async function judgePipeline(requirement: Requirement, pipelines: readonly PipelineFact[], jobsOf: (pipelineId: number) => Promise<readonly JobFact[]>): Promise<Judgement> {
  const { role, sha, ref, source } = requirement;
  if (requirement.jobs.length === 0) return { status: 'failed', reason: `${role}: the release profile names no mandatory jobs, so a green pipeline would prove nothing.` };

  const newest = pipelines
    .filter((p) => p.sha === sha && p.ref === ref && p.source === source)
    .reduce<PipelineFact | null>((best, p) => (best === null || p.id > best.id ? p : best), null);
  if (!newest) return { status: 'waiting', reason: `${role}: no ${source} pipeline on ${ref} for ${sha.slice(0, 12)} yet.` };
  if (STILL_GOING.has(newest.status)) return { status: 'waiting', reason: `${role}: pipeline ${newest.id} is ${newest.status}.` };
  if (newest.status !== 'success') {
    // The verdict is already decided. The job names are only there to tell a person where to look.
    const failing = await jobsOf(newest.id).then(
      (jobs) => [...new Set(jobs.filter((j) => j.status === 'failed' && !j.allow_failure).map((j) => j.name))],
      () => [],
    );
    const where = failing.length > 0 ? ` (failing ${failing.length === 1 ? 'job' : 'jobs'}: ${failing.join(', ')})` : '';
    return { status: 'failed', reason: `${role}: pipeline ${newest.id} for ${sha.slice(0, 12)} is ${newest.status}${where}.` };
  }

  const jobs = await jobsOf(newest.id);
  const jobIds: number[] = [];
  for (const name of requirement.jobs) {
    const job = jobs.filter((j) => j.name === name).reduce<JobFact | null>((best, j) => (best === null || j.id > best.id ? j : best), null);
    if (!job) return { status: 'failed', reason: `${role}: pipeline ${newest.id} has no job called ${name}, which is mandatory.` };
    if (job.allow_failure) return { status: 'failed', reason: `${role}: job ${name} is mandatory, but it is configured as allowed to fail.` };
    if (job.status !== 'success') return { status: 'failed', reason: `${role}: mandatory job ${name} is ${job.status}.` };
    jobIds.push(job.id);
  }
  return { status: 'passed', pipeline_id: newest.id, job_ids: jobIds };
}

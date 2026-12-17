/**
 * The text of the two release documents (plan section 7.3, step 3), from verified facts only.
 *
 * They are committed to the orchestration repository, so they cannot name the orchestration commit
 * that will contain them. Sections for which nothing has been established say so.
 */
import type { Role } from './scope.ts';

export interface DocumentFacts {
  version: string;
  release_id: string;
  iterations: { id: string; title: string; flow: 'feature' | 'defect_fix' | 'brownfield' }[];
  components: { role: Role; changed: boolean; baseline: string; candidate: string; commits: number }[];
}

export interface ReleaseDocument {
  name: 'release-notes' | 'transition-plan';
  markdown: string;
}

const short = (sha: string) => sha.slice(0, 12);
const section = (title: string, body: string) => `## ${title}\n\n${body}`;
const list = (lines: string[], empty: string) => (lines.length > 0 ? lines.map((l) => `- ${l}`).join('\n') : empty);
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

function participation(component: DocumentFacts['components'][number]): string {
  if (!component.changed) return `${component.role}: unchanged, stays at ${short(component.baseline)}`;
  if (component.role === 'orchestration') return `orchestration: changed since ${short(component.baseline)}; the tagged commit is the one that contains this document`;
  return `${component.role}: changed, ${short(component.baseline)} to ${short(component.candidate)} (${component.commits} ${component.commits === 1 ? 'commit' : 'commits'})`;
}

export function releaseDocuments(facts: DocumentFacts): ReleaseDocument[] {
  const of = (flow: DocumentFacts['iterations'][number]['flow']) => facts.iterations.filter((i) => i.flow === flow).map((i) => `${i.id} ${oneLine(i.title)}`);
  const changed = facts.components.filter((c) => c.changed);

  const notes = [
    `# Release notes ${facts.version}`,
    `Release ${facts.release_id}.`,
    section('Features', list(of('feature'), 'None.')),
    section('Defect fixes', list(of('defect_fix'), 'None.')),
    section('Baselined existing work', list(of('brownfield'), 'None.')),
    section('Repositories', list(facts.components.map(participation), 'None.')),
    section('Verification', 'Each changed repository is tagged only after its required pipelines succeeded for the exact commit. Pipeline and job ids are recorded in the release manifest.'),
    section('Database migrations', 'Not provided.'),
    section('API inventory', 'Not provided.'),
    section('Known issues', 'None recorded.'),
  ];
  const plan = [
    `# Transition plan ${facts.version}`,
    `Release ${facts.release_id}.`,
    section('Repositories to deploy', list(changed.map((c) => `${c.role}: tag v${facts.version}`), 'None.')),
    section('Deployment order', 'Not provided.'),
    section('Prerequisites', 'Not provided.'),
    section('Compatibility', list(facts.components.filter((c) => !c.changed).map((c) => `${c.role} is unchanged and stays at ${short(c.baseline)}`), 'Every bound repository changes in this release.')),
    section('Rollback', `To return to the state before this release, deploy these commits:\n\n${list(changed.map((c) => `${c.role}: ${c.baseline}`), 'None.')}`),
    section('Database constraints', 'Not provided.'),
    section('Configuration', 'Not provided.'),
    section('Operational handover', 'Not provided.'),
  ];
  return [
    { name: 'release-notes', markdown: `${notes.join('\n\n')}\n` },
    { name: 'transition-plan', markdown: `${plan.join('\n\n')}\n` },
  ];
}

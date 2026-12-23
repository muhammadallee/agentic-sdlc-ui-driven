/**
 * The first GitLab pipeline of a repository that has none, made from a template a person can change.
 *
 * Agents may not touch pipeline files, because a pipeline runs with the project's credentials. The engine fills the
 * template in with what the repository shows: its build tool, the version it asks for and the scripts it has. A
 * repository that already has a pipeline keeps it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nodeMajor } from './node-version.ts';

export const PIPELINE_FILE = '.gitlab-ci.yml';

/** Reads a file at the top of the repository, or null if it is not there. */
export type ReadFile = (path: string) => Promise<string | null>;
interface Facts { template: 'node' | 'maven' | 'gradle'; version: string; steps: string[]; lockfile?: string }

async function factsOf(read: ReadFile): Promise<Facts | null> {
  const pom = await read('pom.xml');
  if (pom !== null) {
    const java = /<(?:java\.version|maven\.compiler\.release|release)>\s*(\d{2})\s*</.exec(pom)?.[1];
    return { template: 'maven', version: java ?? '21', steps: ['mvn --batch-mode --no-transfer-progress test'] };
  }
  const gradle = await read('build.gradle') ?? await read('build.gradle.kts');
  // Without the wrapper there is no telling which Gradle the build needs.
  if (gradle !== null) return await read('gradlew') === null ? null : { template: 'gradle', version: /JavaLanguageVersion\.of\((\d{2})\)/.exec(gradle)?.[1] ?? '21', steps: ['chmod +x gradlew', './gradlew --no-daemon test'] };
  const raw = await read('package.json');
  if (raw === null) return null;
  let manifest: { scripts?: Record<string, unknown>; engines?: { node?: unknown } };
  try {
    manifest = JSON.parse(raw) as typeof manifest;
  } catch {
    return null;
  }
  const wanted = manifest.engines?.node;
  // One of a few known majors, so nothing else from the repository can end up in the pipeline file.
  const version = wanted === undefined ? '22' : typeof wanted === 'string' ? nodeMajor(wanted) : null;
  if (!version) return null;
  const scripts = ['lint', 'typecheck', 'test', 'build'].filter((name) => typeof manifest.scripts?.[name] === 'string' && !String(manifest.scripts[name]).includes('no test specified'));
  const locked = await read('package-lock.json') !== null;
  if (scripts.length === 0) return null;
  return {
    template: 'node', version, lockfile: locked ? 'package-lock.json' : 'package.json',
    steps: [locked ? 'npm ci --cache .npm --prefer-offline' : 'npm install --cache .npm --no-audit --no-fund', ...scripts.map((name) => `npm run ${name}`)],
  };
}

/** The pipeline for a repository, or null when it is not clear how the repository is built and tested. */
export async function renderPipeline(templatesDir: string, read: ReadFile): Promise<string | null> {
  const facts = await factsOf(read);
  const file = facts && join(templatesDir, 'gitlab-ci', `${facts.template}.yml`);
  if (!facts || !file || !existsSync(file)) return null;
  return readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
    .replaceAll('{{version}}', facts.version)
    .replaceAll('{{lockfile}}', facts.lockfile ?? '')
    .replaceAll('{{steps}}', facts.steps.map((s) => `    - ${s}`).join('\n'));
}

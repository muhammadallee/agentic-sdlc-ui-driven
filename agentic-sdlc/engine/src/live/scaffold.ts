/**
 * Starting a new project from a template a person reviewed (plan section 4.3, work packages).
 *
 * An agent has no shell, so it cannot run an installer, and without one there is no lockfile. The engine
 * does the part that needs a program: it copies the template, adds the dependencies the approved plan names
 * with their exact versions, and has npm write the lockfile without running any package's scripts.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { checkEnvironment } from './check-environment.ts';
import type { PlannedPackage, Scaffold } from './work-packages.ts';

const TemplateFile = z.strictObject({
  role: z.enum(['backend', 'frontend']),
  description: z.string(),
  lockfile: z.string(),
});

export interface TemplateInfo {
  name: string;
  role: 'backend' | 'frontend';
  description: string;
  lockfile: string;
  /** Repository-relative paths the template writes, not counting the lockfile. */
  files: string[];
  /** The libraries the template pins, as name@version. */
  pins: string[];
}

function walk(dir: string, prefix = ''): string[] {
  return readdirSync(dir).sort().flatMap((name) => {
    const rel = prefix ? `${prefix}/${name}` : name;
    return statSync(join(dir, name)).isDirectory() ? walk(join(dir, name), rel) : [rel];
  });
}

export function listTemplates(templatesDir: string): TemplateInfo[] {
  if (!existsSync(templatesDir)) return [];
  return readdirSync(templatesDir).sort().flatMap((name) => {
    const descriptor = join(templatesDir, name, 'template.json');
    if (!existsSync(descriptor)) return [];
    const parsed = TemplateFile.parse(JSON.parse(readFileSync(descriptor, 'utf8')));
    const manifestFile = join(templatesDir, name, 'files', 'package.json');
    const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } : {};
    const pins = Object.entries({ ...manifest.dependencies, ...manifest.devDependencies }).map(([library, version]) => `${library}@${version}`);
    return [{ name, ...parsed, files: walk(join(templatesDir, name, 'files')), pins }];
  });
}

/** What is wrong with the scaffolds of a plan, before a person is asked to approve it. */
export function scaffoldProblems(packages: readonly PlannedPackage[], templatesDir: string): string[] {
  const templates = listTemplates(templatesDir);
  const problems: string[] = [];
  for (const pkg of packages) {
    if (!pkg.scaffold) continue;
    const found = templates.find((t) => t.name === pkg.scaffold?.template);
    if (!found) problems.push(`${pkg.id} asks for the template ${pkg.scaffold.template}, which does not exist. The templates are: ${templates.map((t) => t.name).join(', ') || 'none'}`);
    else if (found.role !== pkg.repository) problems.push(`${pkg.id} uses the ${found.role} template ${found.name} for the ${pkg.repository} repository`);
  }
  return problems;
}

/** npm echoes the registry it talked to. The environment it gets holds no credentials, but a configured one must never reach a log. */
export function scrubNpmOutput(text: string): string {
  return text.replace(/(_authToken|_auth|_password)\s*=\s*\S+/gi, '$1=[redacted]').replace(/\b(npm_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9._-]+)/g, '[redacted]').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
}

/** Writes the lockfile for the package.json in a directory. Nothing is installed and no script runs. */
export type Installer = (dir: string, signal: AbortSignal) => Promise<void>;

export const npmLockOnly: Installer = (dir, signal) => new Promise((resolve, reject) => {
  const windows = process.platform === 'win32';
  // The arguments are fixed. A .cmd file needs a shell on Windows.
  execFile(windows ? 'npm.cmd' : 'npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: dir, env: checkEnvironment(), timeout: 5 * 60_000, signal, windowsHide: true, shell: windows, maxBuffer: 16 * 1024 * 1024,
  }, (error, stdout, stderr) => {
    if (!error) return resolve();
    reject(new Error(`npm could not write the lockfile: ${scrubNpmOutput(`${stdout}\n${stderr}`).trim().slice(-2000) || error.message}`));
  });
});

/** Files of a template that are skipped when the repository already has them. */
const TEAM_FILES = new Set(['README.md', '.gitignore']);

export interface ApplyScaffoldOptions {
  templatesDir: string;
  scaffold: Scaffold;
  workTree: string;
  install: Installer;
  signal: AbortSignal;
}

/** Makes the project in `workTree`. Returns every path it wrote, the lockfile included. */
export async function applyScaffold(options: ApplyScaffoldOptions): Promise<string[]> {
  const { scaffold, workTree } = options;
  const template = listTemplates(options.templatesDir).find((t) => t.name === scaffold.template);
  if (!template) throw new Error(`the template ${scaffold.template} does not exist`);
  // package.json first: it is the file that says a project is already there.
  const ordered = [...template.files].sort((a, b) => (a === 'package.json' ? -1 : b === 'package.json' ? 1 : 0));
  for (const path of [...ordered, template.lockfile]) {
    if (existsSync(join(workTree, path)) && !TEAM_FILES.has(path)) throw new Error(`The repository already has ${path}. A new project is not made on top of an existing one.`);
  }
  // A new GitLab project usually starts with a README. Whatever the team already wrote stays theirs.
  const files = ordered.filter((path) => !(TEAM_FILES.has(path) && existsSync(join(workTree, path))));

  const source = join(options.templatesDir, template.name, 'files');
  const contents = new Map(files.map((path) => [path, readFileSync(join(source, path), 'utf8').replaceAll('{{name}}', scaffold.name)]));

  const manifest = JSON.parse(contents.get('package.json') ?? '{}') as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  for (const dependency of scaffold.dependencies) {
    const existing = manifest.dependencies?.[dependency.name] ?? manifest.devDependencies?.[dependency.name];
    if (existing !== undefined && existing !== dependency.version) throw new Error(`${dependency.name} is already in the template at ${existing}; the plan asks for ${dependency.version}. Ask for the template's version or change the template.`);
    const section = dependency.dev ? 'devDependencies' : 'dependencies';
    manifest[section] = Object.fromEntries(Object.entries({ ...manifest[section], [dependency.name]: dependency.version }).sort(([a], [b]) => (a < b ? -1 : 1)));
  }
  contents.set('package.json', `${JSON.stringify(manifest, null, 2)}\n`);

  for (const [path, text] of contents) {
    mkdirSync(dirname(join(workTree, path)), { recursive: true });
    writeFileSync(join(workTree, path), text);
  }
  await options.install(workTree, options.signal);
  if (!existsSync(join(workTree, template.lockfile))) throw new Error(`The installer did not write ${template.lockfile}.`);
  return [...files, template.lockfile];
}

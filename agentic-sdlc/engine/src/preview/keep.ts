/**
 * Keeps the page that the checks of a frontend built, so that a person can open exactly what was verified.
 * Code that agents wrote made these files, so a link among them is refused: it could name any file of this computer.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Where Vite, and other usual tools, write a finished page. */
const BUILD_FOLDERS = ['dist', 'build', 'out'] as const;
const MAX_BYTES = 200 * 1024 * 1024;
const MAX_FILES = 10_000;

const isFolder = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const isFile = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

export const previewsDir = (dataDir: string) => join(dataDir, 'previews');

export function keptPage(dataDir: string, iterationId: string, commit: string): string {
  if (!/^I-\d+$/.test(iterationId) || !/^[0-9a-f]{40,64}$/.test(commit)) throw new Error('not an iteration and a commit');
  return join(previewsDir(dataDir), iterationId, commit);
}

/** When each page that is already there was written. Asked before the checks, because a repository may carry an old one. */
export type BuiltBefore = ReadonlyMap<string, number>;
export function builtBefore(checkout: string): BuiltBefore {
  return new Map(BUILD_FOLDERS.flatMap((name) => {
    const at = lstatSync(join(checkout, name, 'index.html'), { throwIfNoEntry: false });
    return at ? [[name, at.mtimeMs] as const] : [];
  }));
}

/** Copies the built page. Returns why there is none to open, or null. The page of an earlier commit goes. */
export function keepBuilt(dataDir: string, iterationId: string, commit: string, checkout: string, before: BuiltBefore = new Map()): string | null {
  const into = keptPage(dataDir, iterationId, commit);
  rmSync(dirname(into), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const built = BUILD_FOLDERS.filter((name) => isFolder(join(checkout, name)) && isFile(join(checkout, name, 'index.html')))
    .filter((name) => before.get(name) !== lstatSync(join(checkout, name, 'index.html')).mtimeMs).map((name) => join(checkout, name))[0];
  if (!built) return 'The checks of the frontend do not build it, so there is no page to open. Add the build command, such as `npm run build`, to its checks.';
  let bytes = 0;
  let files = 0;
  const copy = (from: string, to: string): string | null => {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      const source = join(from, entry.name);
      if (entry.isDirectory()) {
        const problem = copy(source, join(to, entry.name));
        if (problem) return problem;
      } else if (entry.isFile()) {
        files += 1;
        bytes += lstatSync(source).size;
        if (files > MAX_FILES || bytes > MAX_BYTES) return 'The built page is too large to keep for a preview.';
        copyFileSync(source, join(to, entry.name));
      } else return `The built page contains a link (${entry.name}), so it was not kept for a preview.`;
    }
    return null;
  };
  const problem = copy(built, into);
  if (problem) rmSync(into, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return problem;
}

/** Forgets the pages of iterations that are over. */
export function dropPreviews(dataDir: string, keep: (iterationId: string) => boolean): void {
  const root = previewsDir(dataDir);
  if (!existsSync(root)) return;
  for (const name of readdirSync(root)) if (/^I-\d+$/.test(name) && !keep(name)) rmSync(join(root, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

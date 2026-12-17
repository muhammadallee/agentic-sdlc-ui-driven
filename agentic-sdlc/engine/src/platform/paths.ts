/**
 * Path containment for anything that reads or writes on behalf of an agent or a manifest.
 * Input paths are portable (repo-relative, forward slashes); output is a native absolute path.
 */
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

function isWithin(root: string, candidate: string): boolean {
  // path.relative is case-insensitive on Windows and boundary-aware (repo vs repo-evil).
  const rel = relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** Resolves links and junctions in the longest existing prefix, then re-attaches the rest. */
function realPathAllowingMissing(path: string): string {
  const missing: string[] = [];
  let current = path;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return path;
    missing.unshift(basename(current));
    current = parent;
  }
  return join(realpathSync.native(current), ...missing);
}

export function resolveInside(root: string, portable: string): string {
  const segments = portable.split('/');
  if (portable === '' || /[\\\0]/.test(portable) || /^(\/|[A-Za-z]:)/.test(portable) || segments.includes('..')) {
    throw new Error(`not a portable path inside the root: ${JSON.stringify(portable)}`);
  }
  const realRoot = realpathSync.native(root);
  const resolved = realPathAllowingMissing(join(realRoot, ...segments));
  if (!isWithin(realRoot, resolved)) {
    throw new Error(`path resolves outside the root: ${JSON.stringify(portable)}`);
  }
  return resolved;
}

export function toPortable(root: string, absolute: string): string {
  if (!isWithin(root, absolute)) throw new Error('path is outside the root');
  return relative(root, absolute).split(sep).join('/');
}

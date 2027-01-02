/**
 * Finds the JUnit reports that the checks of a repository left behind. They are written by code that agents wrote,
 * possibly in a container, so a link in their place is not followed: it could name any file of this computer.
 */
import { lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readJunit, type ReportedTest } from '../results/junit.ts';
import type { RepositoryReport } from '../results/results.ts';
import type { RepositoryRole } from './repositories.ts';

/** Where a page is asked to write its reports, and where Maven and Gradle always do. */
export const REPORT_FOLDERS: Record<RepositoryRole, readonly string[]> = {
  frontend: ['reports/tests'],
  backend: ['target/surefire-reports', 'target/failsafe-reports', 'build/test-results/test', 'build/test-results/integrationTest', 'reports/tests'],
};
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 2000;

function isFolder(path: string): boolean {
  try { return lstatSync(path).isDirectory(); } catch { return false; }
}
/** The folder, if neither it nor a folder above it in the checkout is a link. */
function folderIn(checkout: string, relative: string): string | null {
  let at = checkout;
  for (const part of relative.split('/')) {
    at = join(at, part);
    if (!isFolder(at)) return null;
  }
  return at;
}
const reportsIn = (folder: string) => readdirSync(folder, { withFileTypes: true }).filter((e) => e.name.toLowerCase().endsWith('.xml')).sort((a, b) => (a.name < b.name ? -1 : 1));

/** A report that is in the repository says nothing about this run. */
export function clearReports(checkout: string, role: RepositoryRole): void {
  for (const relative of REPORT_FOLDERS[role]) {
    const folder = folderIn(checkout, relative);
    if (folder) for (const entry of reportsIn(folder)) rmSync(join(folder, entry.name), { recursive: true, force: true });
  }
}

export function collectReports(checkout: string, role: RepositoryRole): RepositoryReport {
  const unreadable = (problem: string): RepositoryReport => ({ repository: role, tests: null, problem });
  const tests: ReportedTest[] = [];
  let bytes = 0;
  let files = 0;
  for (const relative of REPORT_FOLDERS[role]) {
    const folder = folderIn(checkout, relative);
    if (!folder) continue;
    for (const entry of reportsIn(folder)) {
      const path = join(folder, entry.name);
      if (!entry.isFile()) return unreadable(`The ${role} test report ${entry.name} is not a plain file.`);
      files += 1;
      bytes += lstatSync(path).size;
      if (files > MAX_FILES || bytes > MAX_BYTES) return unreadable(`The ${role} test reports are too large to read.`);
      const read = readJunit(readFileSync(path, 'utf8'));
      if (!read) return unreadable(`The ${role} test report ${entry.name} is damaged.`);
      tests.push(...read);
    }
  }
  return files === 0 ? unreadable(`The ${role} wrote no test report.`) : { repository: role, tests };
}

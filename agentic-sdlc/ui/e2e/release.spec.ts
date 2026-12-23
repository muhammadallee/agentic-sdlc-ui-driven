import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { manage } from './helpers.ts';

const script = fileURLToPath(new URL('../../api/test/fixtures/e2e-release-service.ts', import.meta.url));
const screens = fileURLToPath(new URL('../../docs/m4/evidence/screens', import.meta.url));
let tmp: string;
let service: ChildProcess;
let url: string;
let control: string;

test.beforeEach(async () => {
  mkdirSync(screens, { recursive: true });
  tmp = mkdtempSync(join(tmpdir(), 'agentic-e2e-release-'));
  service = spawn(process.execPath, [script, join(tmp, 'data')], { stdio: ['ignore', 'pipe', 'inherit'] });
  ({ url, control } = await new Promise<{ url: string; control: string }>((resolve, reject) => {
    let out = '';
    service.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const line = out.split('\n').find((l) => l.startsWith('{"url"'));
      if (line) resolve(JSON.parse(line) as { url: string; control: string });
    });
    service.once('exit', (code) => reject(new Error(`service exited early with ${code}`)));
  }));
});
test.afterEach(async () => {
  if (service.exitCode === null && service.signalCode === null) {
    const exited = new Promise((resolve) => service.once('exit', resolve));
    service.kill('SIGKILL');
    await exited;
  }
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function gitlab<T = null>(action: string): Promise<T> {
  const res = await fetch(`${control}/${action}`);
  if (!res.ok) throw new Error(`${action}: ${await res.text()}`);
  return (await res.json()) as T;
}
async function noAxeViolations(page: Page, where: string) {
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(result.violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.html).slice(0, 3).join(' | ')})`)).toEqual([]);
}

test('a release: reviewed and authorized once, held by a failing security check, then tagged and published', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(url);
  await manage(page, 'Releases');
  const release = page.getByRole('region', { name: 'Release R-0001' });

  await button('Review the next release').click();
  const review = page.getByRole('region', { name: 'Next release for Links' });
  await expect(review.getByLabel('Version')).toHaveValue('1.0.0.0');
  await expect(review.getByText('I-0001')).toBeVisible();
  await expect(review.getByRole('row', { name: /frontend/ })).toContainText('Changed');
  await expect(review.getByRole('row', { name: /orchestration/ })).toContainText('Unchanged');
  await expect(review.getByText('integration, security')).toBeVisible();
  await noAxeViolations(page, 'release review');
  await page.screenshot({ path: join(screens, '01-review-release.png'), fullPage: true });
  await button('Authorize release 1.0.0.0').click();

  await expect(release.getByTestId('release-state')).toHaveText('PREPARING_DOCS');
  await expect(release).toContainText('to be merged');
  await gitlab('merge-documents');
  await expect(release.getByTestId('release-state')).toHaveText('WAITING_PIPELINES');

  await gitlab('security-fails');
  await expect(release.getByTestId('release-state')).toHaveText('BLOCKED');
  await expect(release).toContainText('security');
  expect(await gitlab<string[]>('tags')).toEqual([]);
  await noAxeViolations(page, 'blocked release');
  await page.screenshot({ path: join(screens, '02-blocked-by-security-check.png'), fullPage: true });

  await gitlab('security-passes');
  await button('Check again').click();
  // Nothing else is clicked from here: green pipelines lead to tags and publication.
  await expect(release.getByTestId('release-state')).toHaveText('PUBLISHED', { timeout: 30_000 });
  expect(await gitlab<string[]>('tags')).toEqual([`frontend v1.0.0.0 ${'b'.repeat(40)}`, `orchestration v1.0.0.0 ${'7'.repeat(40)}`]);
  await expect(release.getByText('release-notes.docx')).toBeVisible();
  await expect(release.getByText('transition-plan.docx')).toBeVisible();
  await expect(release.getByText('release-manifest.json')).toBeVisible();
  await noAxeViolations(page, 'published release');
  await page.screenshot({ path: join(screens, '03-published.png'), fullPage: true });
});

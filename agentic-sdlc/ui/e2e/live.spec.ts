import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const script = fileURLToPath(new URL('../../api/test/fixtures/e2e-live-service.ts', import.meta.url));
const screens = fileURLToPath(new URL('../../docs/m3/evidence/screens', import.meta.url));
let tmp: string;
let service: ChildProcess;
let url: string;

test.beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-e2e-live-'));
  service = spawn(process.execPath, [script, join(tmp, 'data')], { stdio: ['ignore', 'pipe', 'inherit'] });
  url = await new Promise<string>((resolve, reject) => {
    let out = '';
    service.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const line = out.split('\n').find((l) => l.startsWith('{"url"'));
      if (line) resolve((JSON.parse(line) as { url: string }).url);
    });
    service.once('exit', (code) => reject(new Error(`service exited early with ${code}`)));
  });
});
test.afterEach(async () => {
  if (service.exitCode === null && service.signalCode === null) {
    const exited = new Promise((resolve) => service.once('exit', resolve));
    service.kill('SIGKILL');
    await exited;
  }
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function approve(page: Page, gate: string) {
  await button(page, `Review ${gate}`).click();
  await button(page, 'Approve').click();
  await expect(page.getByRole('dialog')).toBeHidden();
}
async function noAxeViolations(page: Page, where: string) {
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(result.violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.html).slice(0, 3).join(' | ')})`)).toEqual([]);
}

test('a live feature: chosen at intake, fixed by hand after three failed passes, completed after the merge', async ({ page }) => {
  await page.goto(url);
  await button(page, 'Start a new iteration').click();
  await page.getByLabel('Workspace name').fill('Links');
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill('Saved links');
  await page.getByLabel('Requirements', { exact: true }).fill('Show my saved links.');
  await expect(page.getByRole('radio', { name: /^Simulated/ })).toBeChecked();
  await page.getByRole('radio', { name: /^Live/ }).check();
  await noAxeViolations(page, 'wizard with live choice');
  await page.screenshot({ path: join(screens, '01-choose-live.png') });
  await button(page, 'Create iteration').click();

  await expect(page.getByRole('main').getByText('Live run')).toBeVisible();
  await expect(page.getByRole('banner').getByText('Simulated')).toBeHidden();
  await button(page, 'Start').click();
  // The documents are read where the decision is made.
  await button(page, 'Review G1').click();
  await expect(page.getByRole('dialog').getByRole('tabpanel')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('tab', { name: /Requirements/ })).toBeVisible();
  await noAxeViolations(page, 'gate with documents');
  await page.screenshot({ path: join(screens, '06-gate-documents.png') });
  await button(page, 'Approve').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await approve(page, 'G2');
  await expect(page.getByRole('heading', { name: 'Choose the architecture' })).toBeVisible();
  await button(page, 'Confirm architecture').click();
  await approve(page, 'G3');
  await approve(page, 'G4');

  await expect(page.getByRole('heading', { name: 'This needs a person' })).toBeVisible();
  await expect(page.getByLabel('What failed')).toContainText('LinkList shows 2 links, expected 3');
  await expect(button(page, 'Allow one more pass')).toBeEnabled();
  await expect(page.getByRole('link', { name: 'Edit src/LinkList.tsx in GitLab' })).toHaveAttribute('href', 'https://gitlab.example.invalid/acme/links/-/edit/feature-agentic/i-0001/src/LinkList.tsx');
  await expect(page.getByRole('link', { name: 'Open the branch in GitLab (frontend)' })).toBeVisible();
  await noAxeViolations(page, 'manual fix');
  await page.screenshot({ path: join(screens, '02-manual-fix.png') });
  await button(page, 'I pushed a fix, verify it').click();

  await button(page, 'Review G5').click();
  await expect(page.getByRole('dialog').getByText('src/LinkList.tsx', { exact: true })).toBeVisible();
  await page.getByRole('dialog').getByText('Show the lines').click();
  await expect(page.getByRole('dialog').getByTestId('code-diff')).toContainText('+export const LinkList');
  await noAxeViolations(page, 'final gate with code');
  await page.screenshot({ path: join(screens, '07-gate-code.png') });
  await button(page, 'Approve').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('main').getByRole('status')).toContainText('merge_requests/7 to be merged');
  await noAxeViolations(page, 'waiting for merge');
  await page.screenshot({ path: join(screens, '03-waiting-for-merge.png') });
  await button(page, 'Blocker resolved, continue').click();

  await expect(page.getByRole('main').getByTestId('state-pill')).toHaveText('COMPLETED');
});

/** Defect Fix and Brownfield, driven from the UI against the real service with simulated phases (AC-10, AC-55). */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const main = fileURLToPath(new URL('../../api/src/main.ts', import.meta.url));
const screens = fileURLToPath(new URL('../../docs/m6/evidence/screens', import.meta.url));
let dataDir: string;
let service: ChildProcess;
let url: string;

test.beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-e2e-flows-'));
  mkdirSync(screens, { recursive: true });
  service = spawn(process.execPath, [main, '--no-open', '--port', '0', '--phase-delay', '40', '--data-dir', dataDir], { stdio: ['ignore', 'pipe', 'inherit'] });
  url = await new Promise<string>((resolve, reject) => {
    let out = '';
    service.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const found = out.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]+/)?.[0];
      if (found) resolve(found);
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
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const state = (page: Page) => page.getByRole('main').getByTestId('state-pill');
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
async function deliverAFeature(page: Page) {
  await button(page, 'Start a new iteration').click();
  await page.getByLabel('Workspace name').fill('Links');
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill('Saved links');
  await page.getByLabel('Requirements', { exact: true }).fill('People can save links.');
  await button(page, 'Create iteration').click();
  await button(page, 'Start').click();
  await approve(page, 'G1');
  for (const q of ['Q1', 'Q2']) {
    await button(page, `Answer ${q}`).click();
    await button(page, 'Submit answer').click();
    await expect(page.getByRole('dialog')).toBeHidden();
  }
  await approve(page, 'G2');
  await button(page, 'Confirm architecture').click();
  await approve(page, 'G3');
  await approve(page, 'G4');
  await approve(page, 'G5');
  await expect(state(page)).toHaveText('COMPLETED');
}

test('a defect fix leaves out what the assessment allows and keeps the delivered architecture', async ({ page }) => {
  await page.goto(url);
  await deliverAFeature(page);

  await button(page, 'New iteration').click();
  await page.getByRole('radio', { name: /^Defect fix/ }).check();
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill('Deleting twice shows an error');
  await page.getByLabel('Requirements', { exact: true }).fill('A second press on Delete must not show an error.');
  await button(page, 'Create iteration').click();
  await expect(page.getByRole('alert')).toContainText('defect');
  await page.getByLabel('Defect ID').fill('BUG-42');
  await page.getByLabel('How to reproduce it').fill('Open the list and press Delete twice.');
  await page.getByLabel('What should happen instead').fill('The second press does nothing.');
  await noAxeViolations(page, 'defect intake');
  await page.screenshot({ path: join(screens, '01-defect-intake.png') });
  await button(page, 'Create iteration').click();
  await button(page, 'Start').click();

  await button(page, 'Review G1').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('the fix stays inside one component');
  await dialog.getByRole('checkbox', { name: /Leave out the specification/ }).check();
  await dialog.getByRole('checkbox', { name: /Leave out the architecture/ }).check();
  await noAxeViolations(page, 'G1 with assessment');
  await page.screenshot({ path: join(screens, '02-defect-assessment.png') });
  await button(page, 'Approve').click();

  await expect(button(page, 'Review G4')).toBeVisible();
  await button(page, 'Details').click();
  const decisions = page.getByRole('main');
  await expect(decisions).toContainText('G2 not needed');
  await expect(decisions).toContainText('G3 not needed');
  await expect(decisions).toContainText('Keeps the architecture approved in I-0001');
  await noAxeViolations(page, 'defect details');
  await page.screenshot({ path: join(screens, '03-defect-shorter-flow.png') });
  await approve(page, 'G4');
  await approve(page, 'G5');
  await expect(state(page)).toHaveText('COMPLETED');
});

test('a brownfield iteration asks for the baseline to be approved before anything else', async ({ page }) => {
  await page.goto(url);
  await button(page, 'Start a new iteration').click();
  await page.getByLabel('Workspace name').fill('Legacy shop');
  await page.getByRole('radio', { name: /^Brownfield/ }).check();
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill('Add CSV export');
  await page.getByLabel('Requirements', { exact: true }).fill('Orders can be exported as CSV.');
  await button(page, 'Create iteration').click();
  await button(page, 'Start').click();

  await expect(button(page, 'Review G0')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Phase timeline' })).toContainText('Baseline');
  await expect(button(page, 'Review G1')).toBeHidden();
  await noAxeViolations(page, 'waiting at G0');
  await page.screenshot({ path: join(screens, '04-brownfield-baseline.png') });

  await button(page, 'Review G0').click();
  await expect(button(page, 'Skip')).toBeDisabled();
  await button(page, 'Approve').click();
  await expect(button(page, 'Review G1')).toBeVisible();
});

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { approve, button, describe, details, firstIteration, review, start } from './helpers.ts';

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

async function noAxeViolations(page: Page, where: string) {
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(result.violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.html).slice(0, 3).join(' | ')})`)).toEqual([]);
}

/** The page opens from the review, works, and cannot reach the control panel it was opened from. */
async function tryThePage(page: Page) {
  const panel = new URL(page.url()).origin;
  const sent: Promise<Record<string, string>>[] = [];
  page.context().on('request', (r) => { if (new URL(r.url()).hostname.startsWith('preview-')) sent.push(r.allHeaders()); });
  const opened = page.waitForEvent('popup');
  await page.getByRole('dialog').getByRole('link', { name: /^Open the page/ }).click();
  const preview = await opened;
  await expect(preview.getByRole('heading', { name: 'Links' })).toBeVisible();
  expect(new URL(preview.url()).hostname).toMatch(/^preview-[0-9a-f]{12}\.localhost$/);
  await preview.getByLabel('Link').fill('https://example.org');
  await preview.getByRole('button', { name: 'Save' }).click();
  await preview.reload();
  await expect(preview.getByRole('listitem')).toHaveText('https://example.org');
  const reached = await preview.evaluate(async (at) => {
    document.cookie = 'planted=1; domain=localhost; path=/';
    const call = (init: RequestInit) => fetch(`${at}/api/v1/iterations`, init).then(() => 'answered', () => 'refused');
    return { opener: window.opener === null, referrer: document.referrer, read: await call({ credentials: 'include' }), blind: await call({ mode: 'no-cors', method: 'POST', credentials: 'include' }) };
  }, panel);
  expect(reached).toEqual({ opener: true, referrer: '', read: 'refused', blind: 'refused' });
  const headers = await Promise.all(sent);
  expect(headers.length).toBeGreaterThan(1);
  expect(headers.filter((h) => 'cookie' in h)).toEqual([]);
  expect((await page.context().cookies()).map((c) => c.name)).toEqual(['mc_session']);
  await preview.close();
}

test('a live feature: chosen at intake, fixed by hand after three failed passes, completed after the merge', async ({ page }) => {
  await page.goto(url);
  await firstIteration(page, 'Links');
  await expect(page.getByRole('radio', { name: /^Simulated/ })).toBeChecked();
  await page.getByRole('radio', { name: /^Live/ }).check();
  await noAxeViolations(page, 'wizard with live choice');
  await page.screenshot({ path: join(screens, '01-choose-live.png') });
  await describe(page, 'Saved links', 'Show my saved links.');
  await button(page, 'Create iteration').click();

  await expect(page.getByRole('main').getByText('Live run')).toBeVisible();
  await expect(page.getByRole('banner').getByText('Simulated')).toBeHidden();
  await start(page);
  // The artifacts are read where the decision is made.
  await review(page, 'G1');
  await expect(page.getByRole('dialog').getByRole('tabpanel')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('tab', { name: /Requirements/ })).toBeVisible();
  await noAxeViolations(page, 'gate with artifacts');
  await page.screenshot({ path: join(screens, '06-gate-documents.png') });
  await button(page, 'Approve').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await approve(page, 'G2');
  await expect(page.getByRole('heading', { name: 'Choose the architecture' })).toBeVisible();
  await button(page, 'Use this architecture').click();
  await approve(page, 'G3');
  await expect((await review(page, 'G4')).getByRole('button', { name: 'Approve plan and prepare' })).toBeVisible();
  await approve(page, 'G4');

  // Nothing is built until the checks are set, and setting them starts nothing.
  await expect(page.getByRole('heading', { name: 'Prepare the build', level: 2 })).toBeVisible();
  await expect(button(page, 'Start build')).toBeDisabled();
  await expect(page.getByText('2 checks passed')).toBeVisible();
  await noAxeViolations(page, 'prepare');
  await button(page, 'Set the checks: Checks of the frontend').click();
  await expect(page.getByLabel(/^Install commands/)).toHaveValue('npm ci --ignore-scripts');
  await noAxeViolations(page, 'checks form');
  await button(page, 'Save').click();
  await expect(page.getByText(/^Everything is in place/)).toBeVisible();
  await expect(page.getByRole('main').getByTestId('state-pill')).toHaveText(/WAITING/);
  await button(page, 'Start build').click();

  await expect(page.getByRole('heading', { name: 'This needs a person' })).toBeVisible();
  await expect(page.getByLabel('What failed')).toContainText('LinkList shows 2 links, expected 3');
  await expect(button(page, 'Allow one more pass')).toBeEnabled();
  await expect(page.getByRole('link', { name: 'Edit src/LinkList.tsx in GitLab' })).toHaveAttribute('href', 'https://gitlab.example.invalid/acme/links/-/edit/feature-agentic/i-0001/src/LinkList.tsx');
  await expect(page.getByRole('link', { name: 'Open the branch in GitLab (frontend)' })).toBeVisible();
  await noAxeViolations(page, 'manual fix');
  await page.screenshot({ path: join(screens, '02-manual-fix.png') });
  await button(page, 'I pushed a fix, verify it').click();

  // The code is on its own page too, file by file, with the way to GitLab.
  await review(page, 'G5');
  await page.keyboard.press('Escape');
  await details(page, 'Code');
  await expect(page.getByRole('main').getByLabel(/^Changes in /)).toContainText('LinkList');
  await noAxeViolations(page, 'code');
  await page.screenshot({ path: join(screens, '08-code.png') });
  await review(page, 'G5');
  // What failed and what is not known comes first, and what approving does is said beside the button.
  const requirements = page.getByRole('dialog').getByRole('region', { name: 'Requirements' });
  await expect(requirements.getByText(/^REQ-00\d$/)).toHaveText(['REQ-003', 'REQ-005', 'REQ-001', 'REQ-002', 'REQ-004']);
  await expect(page.getByRole('dialog').getByText(/Approving opens the merge requests.*1 requirement failed and 1 is not known\./)).toBeVisible();
  await expect(requirements.getByText('No test names it.')).toBeInViewport();
  await noAxeViolations(page, 'results of the requirements');
  await tryThePage(page);
  await page.screenshot({ path: test.info().outputPath('results.png') });
  await requirements.getByRole('button', { name: 'Decide REQ-005 yourself' }).click();
  await requirements.getByLabel('What you saw').fill('I went through the list with the Tab key.');
  await noAxeViolations(page, 'own result');
  await page.screenshot({ path: test.info().outputPath('own-result.png') });
  await requirements.getByRole('button', { name: 'Save result' }).click();
  await expect(requirements.getByText('tester decided this: I went through the list with the Tab key.')).toBeVisible();
  await expect(page.getByRole('dialog').getByText(/1 requirement failed\./)).toBeVisible();
  await expect(page.getByRole('dialog').getByText('src/LinkList.tsx', { exact: true })).toBeVisible();
  await page.getByRole('dialog').getByText('Show the lines').click();
  await expect(page.getByRole('dialog').getByTestId('code-diff')).toContainText('+export const LinkList');
  await noAxeViolations(page, 'final gate with code');
  await page.screenshot({ path: join(screens, '07-gate-code.png') });
  const address = await page.request.get(`${new URL(page.url()).origin}/api/v1/iterations/I-0001/preview/open`, { maxRedirects: 0 }).then((r) => r.headers().location ?? '');
  expect(address).toMatch(/^http:\/\/preview-/);
  await button(page, 'Approve').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  // The review is over, so its page is too.
  const old = await page.context().newPage();
  await old.goto(address);
  await expect(old.getByText('This version is no longer under review.')).toBeVisible();
  await old.close();
  await expect(page.getByRole('main').getByRole('status')).toContainText('merge_requests/7 to be merged');
  await noAxeViolations(page, 'waiting for merge');
  await page.screenshot({ path: join(screens, '03-waiting-for-merge.png') });
  await button(page, 'Blocker resolved, continue').click();

  await expect(page.getByRole('main').getByTestId('state-pill')).toHaveText('COMPLETED');
});

test('existing tables are read and approved before the design, and a change to one is approved by its name', async ({ page }) => {
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
  await page.goto(url);
  await firstIteration(page, 'Shop');
  await page.getByRole('radio', { name: /^Live/ }).check();
  await describe(page, 'Returns', 'People can return their orders.');
  await button(page, 'Create iteration').click();
  await start(page);
  await approve(page, 'G1');

  await expect(page.getByRole('heading', { name: 'Look at the existing tables' })).toBeVisible();
  await expect(button(page, 'Read the tables')).toBeDisabled();
  await button(page, 'Add the schema').click();
  await page.getByLabel(/^Schema/).fill('SHOP');
  await page.getByLabel(/^User that signs in/).fill('SHOP_READ');
  await noAxeViolations(page, 'schema form');
  await button(page, 'Save database').click();
  await page.getByRole('radio', { name: 'Yes' }).check();
  await button(page, 'Read the tables').click();
  await expect(page.getByRole('heading', { name: 'SHOP: 2 tables' })).toBeVisible();
  await page.getByText('ORDERS', { exact: true }).click();
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await noAxeViolations(page, `existing tables at ${width}px`);
    await shot(`tables-${width}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
  await button(page, 'Approve these tables').click();

  await approve(page, 'G2');
  await button(page, 'Use this architecture').click();
  const g3 = await review(page, 'G3');
  await expect(g3.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
  await expect(g3.getByText('Another system uses this schema.')).toBeVisible();
  await noAxeViolations(page, 'changes to existing tables');
  await shot('tables-g3');
  await g3.getByRole('checkbox', { name: 'Approve the change to ORDERS' }).check();
  await approve(page, 'G3');
  await approve(page, 'G4');

  // Somebody added a column meanwhile.
  await button(page, 'Review the changes: Existing tables').click();
  await expect(page.getByRole('dialog').getByText('ORDERS: there is a new column TOTAL, NUMBER(19).')).toBeVisible();
  await noAxeViolations(page, 'changed tables');
  await shot('tables-changed');
  await button(page, 'Approve the tables as they are now').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(button(page, 'Review the changes: Existing tables')).toBeHidden();
  await expect(page.getByText('3 checks passed')).toBeVisible();
});

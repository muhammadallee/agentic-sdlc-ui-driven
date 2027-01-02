/** Fix and Brownfield, driven from the UI against the real service with simulated phases (AC-10, AC-55). */
import { spawn, type ChildProcess } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { answer, approve, button, describe, details, firstIteration, newIteration, putAway, question, review, manage, start, noScrollbar } from './helpers.ts';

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

const state = (page: Page) => page.getByRole('main').getByTestId('state-pill');
async function noAxeViolations(page: Page, where: string) {
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(result.violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.html).slice(0, 3).join(' | ')})`)).toEqual([]);
}
async function deliverAFeature(page: Page, title = 'Saved links', requirements = 'People can save links.') {
  await firstIteration(page, 'Links');
  await describe(page, title, requirements);
  await button(page, 'Create iteration').click();
  await start(page);
  await approve(page, 'G1');
  for (const q of ['Q1', 'Q2']) {
    await answer(page, q);
  }
  await approve(page, 'G2');
  await button(page, 'Use this architecture').click();
  await approve(page, 'G3');
  await approve(page, 'G4');
  await approve(page, 'G5');
  await expect(state(page)).toHaveText('COMPLETED');
}

test('a fix leaves out what the assessment allows and keeps the delivered architecture', async ({ page }) => {
  await page.goto(url);
  await deliverAFeature(page);

  await newIteration(page);
  await page.getByRole('radio', { name: /^Fix/ }).check();
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill('Deleting twice shows an error');
  await page.getByLabel('Requirements', { exact: true }).fill('A second press on Delete must not show an error.');
  await button(page, 'Create iteration').click();
  await expect(page.getByRole('alert')).toContainText('defect ID');
  await page.getByLabel('Defect ID').fill('BUG-42');
  await page.getByLabel('How to reproduce it').fill('Open the list and press Delete twice.');
  await page.getByLabel('What should happen instead').fill('The second press does nothing.');
  await noAxeViolations(page, 'defect intake');
  await page.screenshot({ path: join(screens, '01-defect-intake.png') });
  await button(page, 'Create iteration').click();
  await start(page);

  const dialog = await review(page, 'G1');
  await expect(dialog).toContainText('the fix stays inside one component');
  await dialog.getByRole('checkbox', { name: /Leave out the specification/ }).check();
  await dialog.getByRole('checkbox', { name: /Leave out the architecture/ }).check();
  await noAxeViolations(page, 'G1 with assessment');
  await page.screenshot({ path: join(screens, '02-defect-assessment.png') });
  await button(page, 'Approve').click();

  await putAway(page, 'G4');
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
  await firstIteration(page, 'Legacy shop');
  await page.getByLabel('Service it is about, if you know it').click();
  await page.getByRole('option', { name: /^Existing code/ }).click();
  // A clone of what is in GitLab now. Only the folder is given.
  const [origin, clone] = [join(dataDir, 'origin'), join(dataDir, 'shop')];
  const git = (...args: string[]) => void execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args]);
  git('init', '--quiet', '-b', 'main', origin);
  writeFileSync(join(origin, 'pom.xml'), '<project/>');
  writeFileSync(join(origin, 'Shop.java'), 'class Shop {}');
  git('-C', origin, 'add', '.');
  git('-C', origin, 'commit', '--quiet', '-m', 'start');
  git('clone', '--quiet', origin, clone);
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Folder of the existing source/).fill(clone);
  await dialog.getByRole('button', { name: 'Use this source' }).click();
  await expect(dialog.getByText(/2 files, mostly Java/)).toBeVisible();
  await noAxeViolations(page, 'brownfield source');
  await page.screenshot({ path: join(screens, '10-existing-source.png') });
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill('Add CSV export');
  await page.getByLabel('Requirements', { exact: true }).fill('Orders can be exported as CSV.');
  await button(page, 'Create iteration').click();
  await start(page);

  await putAway(page, 'G0');
  await expect(page.getByRole('region', { name: 'Visual Flow' })).toContainText('Baseline');
  await expect(button(page, 'Review G1')).toBeHidden();
  await noAxeViolations(page, 'waiting at G0');
  await page.screenshot({ path: join(screens, '04-brownfield-baseline.png') });

  await expect(await review(page, 'G0')).toContainText('Main languages: Java');
  await expect(page.getByRole('dialog')).not.toContainText(/Mission Control|M3/);
  await expect(button(page, 'Skip')).toBeDisabled();
  await button(page, 'Approve').click();
  await approve(page, 'G1');
  await answer(page, 'Q1');
  await answer(page, 'Q2');
  await approve(page, 'G2');
  await expect(page.getByRole('term').filter({ hasText: 'Where the change goes' })).toBeVisible();
  // Decided at the start, so it is stated and not asked again.
  await expect(page.getByText('In the existing service')).toBeVisible();
  await button(page, 'Choose differently').click();
  await expect(page.getByRole('heading', { name: 'Where the change goes' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /^In the existing service/ })).toHaveCount(0);
  await noAxeViolations(page, 'where the change goes');
});

test('an API without a user interface has no frontend to choose, build or see', async ({ page }) => {
  await page.goto(url);
  await firstIteration(page, 'Rates');
  await describe(page, 'Exchange rates', 'A REST API returns the exchange rate of a day. There is no user interface.');
  await button(page, 'Create iteration').click();
  await start(page);
  await approve(page, 'G1');
  await answer(page, 'Q1');
  await answer(page, 'Q2');
  await approve(page, 'G2');
  await expect(page.getByRole('term').filter({ hasText: 'Backend' })).toBeVisible();
  await expect(page.getByRole('term').filter({ hasText: 'Frontend' })).toBeHidden();
  await button(page, 'Use this architecture').click();
  await approve(page, 'G3');
  await approve(page, 'G4');
  await approve(page, 'G5');
  await expect(state(page)).toHaveText('COMPLETED');
  await expect(page.getByRole('main').getByText('Backend only')).toBeVisible();
  await details(page, 'Code');
  await expect(page.getByRole('region', { name: 'backend code' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'frontend code' })).toBeHidden();
});

test('the longest question an agent may ask is answered without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  // The service is real. Only the text of its first question is made as long as the limits allow.
  await page.route(/\/iterations(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const long = (n: number) => 'Every person in the department '.repeat(20).slice(0, n - 2);
    const list = await response.json() as { questions: { items: Record<string, unknown>[] } | null }[];
    for (const i of list) for (const q of i.questions?.items ?? []) {
      const options = [1, 2, 3, 4, 5, 6].map((n) => `${n} ${long(160)}`);
      Object.assign(q, { question: long(300), context: long(600), options, recommended: options[0] });
    }
    return route.fulfill({ response, json: list });
  });
  await page.goto(url);
  await firstIteration(page, 'Links');
  await describe(page, 'Saved links', 'People can save links.');
  await button(page, 'Create iteration').click();
  await start(page);
  await approve(page, 'G1');
  const dialog = page.getByRole('dialog').filter({ hasText: 'Q1' });
  await dialog.getByRole('radio', { name: 'Something else' }).check();
  await dialog.getByRole('button', { name: 'Submit answer' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await noScrollbar(dialog.getByRole('alert'));
  await page.screenshot({ path: test.info().outputPath('long-question.png') });
  const hidden = await dialog.evaluate((el) => [...el.querySelectorAll('div')].filter((e) => getComputedStyle(e).overflowY === 'auto').map((e) => e.scrollHeight - e.clientHeight));
  expect(hidden).toEqual([0]);
  await noAxeViolations(page, 'long question');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a delivered service is in the catalogue, and the next request is compared with it', async ({ page }) => {
  await page.goto(url);
  await deliverAFeature(page);
  await manage(page, 'Services');
  const service = page.getByRole('article', { name: 'Saved links' });
  await expect(service.getByText('signedIn: HTTP bearer (JWT)')).toBeVisible();
  await service.getByRole('button', { name: /POST/ }).click();
  await expect(service.getByText('Request, application/json, NewItem')).toBeVisible();
  await noAxeViolations(page, 'service catalogue');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: join(screens, '11-services.png') });
  await service.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Where it runs/).fill('Test https://test.example.com/links');
  await noAxeViolations(page, 'edit a service');
  await page.screenshot({ path: join(screens, '12-service-edit.png') });
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(service.getByRole('link', { name: 'https://test.example.com/links' })).toBeVisible();

  await button(page, 'Visual Flow').click();
  await newIteration(page);
  await describe(page, 'Share saved links', 'People can share their saved links.');
  await button(page, 'Create iteration').click();
  await start(page);
  const g1 = await review(page, 'G1');
  await expect(g1.getByRole('region', { name: 'Where this belongs' })).toContainText('Extend Saved links');
  await noAxeViolations(page, 'service decision');
  await page.screenshot({ path: join(screens, '13-service-decision.png') });
  await g1.getByRole('button', { name: 'Choose differently' }).click();
  await g1.getByRole('radio', { name: 'Build a new service' }).check();
  await g1.getByLabel('Name of the new service').fill('Sharing');
  await expect(g1.getByText('services/sharing')).toBeVisible();
  await noAxeViolations(page, 'another choice');
  await g1.getByRole('button', { name: /Approve/ }).click();
  await expect(g1.getByRole('alert')).toContainText('Say why');
  await g1.getByLabel(/Why this differs/).fill('Another team releases it.');
  await g1.getByRole('button', { name: /Approve/ }).click();
  await expect(g1).toBeHidden();
  await question(page, 'Q1');
  await page.keyboard.press('Escape');
  await details(page, 'Overview');
  await expect(page.getByRole('main')).toContainText('Builds a new service, Sharing.');
});

test('an unclear request is asked about, and placed together with the requirements', async ({ page }) => {
  await page.goto(url);
  await deliverAFeature(page, 'Reading list', 'People can save links to articles.');
  await newIteration(page);
  await describe(page, 'Weekly digest', 'People get a digest of new articles by mail.');
  await button(page, 'Create iteration').click();
  await start(page);
  await question(page, 'S1');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Where this belongs is not clear yet' })).toBeVisible();
  await noAxeViolations(page, 'not clear yet');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: join(screens, '14-service-unclear.png'), fullPage: true });
  await answer(page, 'S1');
  const g1 = await review(page, 'G1');
  await g1.getByText('What this rests on').click();
  await expect(g1.getByRole('region', { name: 'Where this belongs' })).toContainText('1 of 1 fit here.');
  await page.screenshot({ path: join(screens, '15-service-check.png') });
  await putAway(page, 'G1');
  await expect(page.getByRole('region', { name: 'Visual Flow' })).not.toContainText('Placement');
  // With the work queue open the tabs start where the content does. Folded away, they stay beside the name.
  const left = async (what: Locator) => (await what.boundingBox())?.x ?? NaN;
  const title = page.getByRole('heading', { level: 1 });
  for (const width of [800, 1280, 1600, 1800]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await left(button(page, 'Visual Flow')), `at ${width}px`).toBeCloseTo(await left(title), 0);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: test.info().outputPath('Fold.png') });
  await button(page, 'Fold the work queue away').click();
  expect(await left(button(page, 'Visual Flow'))).toBeLessThan(200);
  await page.screenshot({ path: test.info().outputPath('Show.png') });
  await button(page, 'Show the work queue').click();
  await button(page, 'Manage').click();
  await expect(page.getByRole('menuitem', { name: 'Workspaces' })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath('menu.png') });
  await page.keyboard.press('Escape');
  await approve(page, 'G1');
  await answer(page, 'Q1');
});

test('what the work needs is part of the requirements, and changing it writes them again', async ({ page }) => {
  await page.goto(url);
  await firstIteration(page, 'Tools');
  await describe(page, 'Temperatures', 'An API that converts a temperature. Nothing is stored.');
  await button(page, 'Create iteration').click();
  await start(page);
  const g1 = await review(page, 'G1');
  const needs = g1.getByRole('region', { name: 'What it needs' });
  await expect(needs).toContainText('Backend: yes');
  await expect(needs).toContainText('Frontend: no');
  await expect(needs).toContainText('Data: nothing is stored');
  await needs.getByRole('button', { name: 'Change what it needs' }).click();
  await g1.getByRole('checkbox', { name: 'A frontend' }).check();
  await g1.getByLabel('What needs to change').fill('People should see it on a page too.');
  await noAxeViolations(page, 'change what it needs');
  await page.screenshot({ path: test.info().outputPath('needs-change.png') });
  await g1.getByRole('button', { name: 'Send fix request' }).click();
  await expect(g1).toBeHidden();
  const again = await review(page, 'G1');
  await expect(again.getByRole('region', { name: 'What it needs' })).toContainText('Frontend: yes');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await noAxeViolations(page, `G1 at ${width}px`);
    await page.screenshot({ path: test.info().outputPath(`needs-${width}.png`) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
  await again.getByRole('button', { name: /Approve/ }).click();
  await expect(page.getByTestId('flow-summary')).toHaveText('Builds a backend and a frontend. Nothing is stored.');
});

test('a first product is named where the work is described, and gets its workspace with it', async ({ page }) => {
  await page.goto(url);
  await noAxeViolations(page, 'nothing yet');
  await page.screenshot({ path: test.info().outputPath('first.png') });
  await button(page, 'Describe it').click();
  await page.getByLabel(/^Name of the new product/).fill('Expense claims');
  await noAxeViolations(page, 'a new product');
  await page.screenshot({ path: test.info().outputPath('new-product.png') });
  await describe(page, 'Claims', 'People can claim an expense.');
  await button(page, 'Create iteration').click();
  await expect(page.getByTestId('workspace-name')).toContainText('Expense claims');
  await page.screenshot({ path: test.info().outputPath('start.png') });
  await button(page, 'Start practice run').click();
  await review(page, 'G1');
});

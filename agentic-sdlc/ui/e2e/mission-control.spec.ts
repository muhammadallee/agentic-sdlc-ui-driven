import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { approve, button, describe, details, firstIteration, more, newIteration, putAway, question, review, manage, start as begin, noScrollbar } from './helpers.ts';

const main = fileURLToPath(new URL('../../api/src/main.ts', import.meta.url));
const screens = fileURLToPath(new URL('../../docs/m1/evidence/screens', import.meta.url));
let dataDir: string;
let service: ChildProcess | null = null;

function start(): Promise<string> {
  const child = spawn(process.execPath, [main, '--no-open', '--port', '0', '--phase-delay', '40', '--data-dir', dataDir], { stdio: ['ignore', 'pipe', 'inherit'] });
  service = child;
  return new Promise((resolve, reject) => {
    let out = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const url = out.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]+/)?.[0];
      if (url) resolve(url);
    });
    child.once('exit', (code) => reject(new Error(`service exited early with ${code}`)));
  });
}
async function kill(): Promise<void> {
  const child = service;
  service = null;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGKILL');
  await exited;
}

test.beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-e2e-'));
});
test.afterEach(async () => {
  await kill();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function createAndStart(page: Page) {
  await firstIteration(page, 'Payments');
  await describe(page, 'Saved bookmarks', 'People can save, list and delete bookmarks with tags.');
  await button(page, 'Create iteration').click();
  await begin(page);
}
async function noAxeViolations(page: Page, where: string) {
  // Let entry animations settle so contrast is measured on final colours.
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(result.violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.html).slice(0, 3).join(' | ')})`)).toEqual([]);
}

test('a feature goes from intake to completed, surviving a killed service while paused', async ({ page }) => {
  await page.goto(await start());
  await expect(page.getByRole('heading', { name: 'Start your first product' })).toBeVisible();
  expect(page.url()).not.toContain('token');
  await noAxeViolations(page, 'empty home');

  await createAndStart(page);
  await putAway(page, 'G1');
  await noAxeViolations(page, 'visual flow at G1');
  await page.screenshot({ path: join(screens, '01-live-flow-g1.png') });
  await approve(page, 'G1');

  for (const q of ['Q1', 'Q2']) {
    const dialog = await question(page, q);
    if (q === 'Q1') {
      await noAxeViolations(page, 'clarification dialog');
      await page.screenshot({ path: join(screens, '02-clarification.png') });
    }
    await button(page, 'Submit answer').click();
    await expect(dialog).toBeHidden();
  }
  await approve(page, 'G2');

  await expect(page.getByRole('heading', { name: 'Choose the architecture' })).toBeVisible();
  await noAxeViolations(page, 'architecture selection');
  await page.screenshot({ path: join(screens, '03-architecture-selection.png') });
  await button(page, 'Choose differently').click();
  await page.getByRole('radio', { name: 'Feature-Sliced Design' }).check();
  await button(page, 'Confirm architecture').click();
  await expect(page.getByText('Explain why this differs')).toBeVisible();
  await page.getByLabel('Why this differs from the recommendation').fill('Bookmark and tag entities are shared by several screens.');
  await button(page, 'Confirm architecture').click();

  await approve(page, 'G3');
  await approve(page, 'G4');
  await putAway(page, 'G5');

  await more(page, 'Pause');
  await expect(button(page, 'Resume')).toBeVisible();

  await kill();
  await expect(page.getByRole('alert')).toBeVisible();
  await noScrollbar(page.getByRole('alert'));
  await page.goto('about:blank');
  await page.goto(await start());
  await expect(page.getByText('before the pause: waiting gate')).toBeVisible();
  await button(page, 'Resume').click();

  await review(page, 'G5');
  await expect(button(page, 'Skip')).toBeDisabled();
  await expect(page.getByText('The final implementation and security gate is mandatory.')).toBeVisible();
  await noAxeViolations(page, 'G5 dialog');
  await page.screenshot({ path: join(screens, '04-g5-skip-disabled.png') });
  await button(page, 'Approve').click();

  await expect(page.getByRole('main').getByTestId('state-pill')).toHaveText('COMPLETED');
  await button(page, 'Details').click();
  await noAxeViolations(page, 'details, completed');
  await page.screenshot({ path: join(screens, '05-details-completed.png') });

  await expect(page.getByTestId('spending')).toBeVisible();

  await details(page, 'Artifacts');
  await expect(page.getByRole('navigation', { name: 'Artifacts' }).getByRole('button')).toHaveCount(9);
  await page.getByRole('navigation', { name: 'Artifacts' }).getByRole('button', { name: /^Requirements/ }).click();
  await expect(page.getByRole('article')).toContainText('Approved at G1');
  await expect(page.getByRole('article')).toContainText('What it covers');
  await noAxeViolations(page, 'artifacts');
  await page.screenshot({ path: join(screens, '06-artifacts.png') });
  await button(page, 'View artifact').click();
  await expect(page.getByRole('dialog').getByRole('table')).toBeVisible();
  await noAxeViolations(page, 'artifact, formatted');
  await page.screenshot({ path: join(screens, '08-artifact-dialog.png') });
  await page.getByRole('tab', { name: 'Raw' }).click();
  await expect(page.getByTestId('raw')).toContainText('| REQ-001 |');
  await noAxeViolations(page, 'artifact, raw');
  await page.keyboard.press('Escape');

  // A simulated iteration has code with a pipeline too.
  await details(page, 'Code');
  await expect(page.getByRole('list', { name: 'Changed backend files' })).toContainText('.gitlab-ci.yml');
  await noAxeViolations(page, 'simulated code');
  await page.screenshot({ path: join(screens, '09-code.png') });
  const downloading = page.waitForEvent('download');
  await more(page, 'Export package');
  expect((await downloading).suggestedFilename()).toBe('I-0001-saved-bookmarks.zip');

  await manage(page, 'Workspaces');
  await expect(page.getByRole('main')).toContainText('Payments');
  await expect(page.getByText('Not configured')).toBeVisible();
  await noAxeViolations(page, 'workspaces');
  await page.screenshot({ path: join(screens, '07-workspace-home.png') });
});

test('a decision made against a stale view is refused and the person is told', async ({ page, context }) => {
  const url = await start();
  await page.goto(url);
  await createAndStart(page);
  await review(page, 'G1');

  const other = await context.newPage();
  await other.goto(new URL('/', url).href);
  await putAway(other, 'G1');
  await more(other, 'Pause');
  await button(other, 'Resume').click();
  await expect(button(other, 'Resume')).toBeHidden();

  await button(page, 'Approve').click();
  await expect(page.getByRole('alert')).toContainText('Nothing was changed');
  await expect(button(page, 'Review G1')).toBeVisible();
});

test('an approval goes to the iteration the person was looking at, even if a newer one arrives', async ({ page, context }) => {
  const url = await start();
  await page.goto(url);
  await createAndStart(page);
  await putAway(page, 'G1');

  // A second tab that has not picked an iteration explicitly, with the G1 dialog open.
  const reviewer = await context.newPage();
  await reviewer.goto(new URL('/', url).href);
  await review(reviewer, 'G1');

  await newIteration(page);
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill('Something else entirely');
  await page.getByLabel('Requirements', { exact: true }).fill('Unrelated work.');
  await button(page, 'Create iteration').click();
  await begin(page);
  await review(page, 'G1');
  // The reviewer's page knows about the newer one by now. The queue behind the dialog is folded away on the visual flow.
  await expect(reviewer.getByText('Work queue, 2 items')).toBeAttached();

  await reviewer.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(reviewer.getByRole('dialog')).toBeHidden();

  const byTitle = async () => {
    const all = (await (await reviewer.request.get(new URL('/api/v1/iterations', url).href)).json()) as { title: string; gates: { G1?: { status: string } } }[];
    return Object.fromEntries(all.map((i) => [i.title, i.gates.G1?.status ?? 'undecided']));
  };
  await expect.poll(byTitle).toEqual({ 'Saved bookmarks': 'APPROVED', 'Something else entirely': 'undecided' });
});

test('without a session there is no access, and a launch link works once', async ({ page, browser }) => {
  const url = await start();
  const origin = new URL(url).origin;
  await page.goto(origin);
  await expect(page.getByRole('heading', { name: 'You are not signed in' })).toBeVisible();
  expect((await page.request.get(`${origin}/api/v1/iterations`)).status()).toBe(401);

  const first = await browser.newContext();
  const firstPage = await first.newPage();
  await firstPage.goto(url);
  await expect(firstPage.getByRole('heading', { name: 'Start your first product' })).toBeVisible();
  const second = await browser.newContext();
  const secondPage = await second.newPage();
  await secondPage.goto(url);
  await expect(secondPage.getByRole('heading', { name: 'You are not signed in' })).toBeVisible();
  await first.close();
  await second.close();
});

test('a canceled iteration comes back from the package that was exported with it', async ({ page }) => {
  await page.goto(await start());
  await createAndStart(page);
  await putAway(page, 'G1');

  // The log is there, but closed.
  await expect(page.getByLabel('Event log')).toBeHidden();
  await page.getByText('Log', { exact: true }).click();
  await expect(page.getByLabel('Event log')).toContainText('gate.opened');

  await more(page, 'Cancel iteration');
  await expect(page.getByRole('checkbox', { name: /Export the package first/ })).toBeChecked();
  await noAxeViolations(page, 'cancel dialog');
  const downloading = page.waitForEvent('download');
  await button(page, 'Export and cancel').click();
  const file = await (await downloading).path();
  await expect(page.getByRole('main').getByTestId('state-pill')).toHaveText('CANCELED');

  const importing = async (from: { name: string; mimeType: string; buffer: Buffer }) => {
    await manage(page, 'Workspaces');
    await button(page, 'Import package').click();
    await page.getByLabel('Package file').setInputFiles(from);
    await button(page, 'Import').click();
  };
  await importing({ name: 'notes.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await expect(page.getByRole('alert')).toContainText('cannot be read');
  await expect(page.getByRole('alert')).toBeInViewport();
  await noAxeViolations(page, 'error notice');

  await importing({ name: 'I-0001.zip', mimeType: 'application/zip', buffer: readFileSync(file) });
  await approve(page, 'G1');
  await question(page, 'Q1');
});

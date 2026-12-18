import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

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

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
async function createAndStart(page: Page) {
  await button(page, 'Start a new iteration').click();
  await page.getByLabel('Workspace name').fill('Payments');
  await button(page, 'Continue').click();
  await expect(page.getByText('payments-backend')).toBeVisible();
  await page.getByLabel('Title').fill('Saved bookmarks');
  await page.getByLabel('Requirements', { exact: true }).fill('People can save, list and delete bookmarks with tags.');
  await button(page, 'Create iteration').click();
  await button(page, 'Start').click();
}
async function approve(page: Page, gate: string) {
  await button(page, `Review ${gate}`).click();
  await button(page, 'Approve').click();
  await expect(page.getByRole('dialog')).toBeHidden();
}
async function noAxeViolations(page: Page, where: string) {
  // Let entry animations settle so contrast is measured on final colours.
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(result.violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.html).slice(0, 3).join(' | ')})`)).toEqual([]);
}

test('a feature goes from intake to completed, surviving a killed service while paused', async ({ page }) => {
  await page.goto(await start());
  await expect(page.getByText('No product workspaces yet')).toBeVisible();
  expect(page.url()).not.toContain('token');
  await noAxeViolations(page, 'empty home');

  await createAndStart(page);
  await expect(button(page, 'Review G1')).toBeVisible();
  await noAxeViolations(page, 'live flow at G1');
  await page.screenshot({ path: join(screens, '01-live-flow-g1.png') });
  await approve(page, 'G1');

  for (const q of ['Q1', 'Q2']) {
    await button(page, `Answer ${q}`).click();
    if (q === 'Q1') {
      await noAxeViolations(page, 'clarification dialog');
      await page.screenshot({ path: join(screens, '02-clarification.png') });
    }
    await button(page, 'Submit answer').click();
    await expect(page.getByRole('dialog')).toBeHidden();
  }
  await approve(page, 'G2');

  await expect(page.getByRole('heading', { name: 'Choose the architecture' })).toBeVisible();
  await noAxeViolations(page, 'architecture selection');
  await page.screenshot({ path: join(screens, '03-architecture-selection.png') });
  await page.getByRole('radio', { name: 'Feature-Sliced Design' }).check();
  await button(page, 'Confirm architecture').click();
  await expect(page.getByText('Explain why this differs')).toBeVisible();
  await page.getByLabel('Why this differs from the recommendation').fill('Bookmark and tag entities are shared by several screens.');
  await button(page, 'Confirm architecture').click();

  await approve(page, 'G3');
  await approve(page, 'G4');
  await expect(button(page, 'Review G5')).toBeVisible();

  await button(page, 'Pause').click();
  await expect(button(page, 'Resume')).toBeVisible();

  await kill();
  await expect(page.getByText('Disconnected, retrying')).toBeVisible();
  await page.goto('about:blank');
  await page.goto(await start());
  await button(page, 'Live Flow').click();
  await expect(page.getByText('was WAITING GATE')).toBeVisible();
  await button(page, 'Resume').click();

  await button(page, 'Review G5').click();
  await expect(button(page, 'Skip')).toBeDisabled();
  await expect(page.getByText('The final implementation and security gate is mandatory.')).toBeVisible();
  await noAxeViolations(page, 'G5 dialog');
  await page.screenshot({ path: join(screens, '04-g5-skip-disabled.png') });
  await button(page, 'Approve').click();

  await expect(page.getByRole('main').getByTestId('state-pill')).toHaveText('COMPLETED');
  await button(page, 'Details').click();
  await expect(page.getByText('Not configured')).toBeVisible();
  await noAxeViolations(page, 'details, completed');
  await page.screenshot({ path: join(screens, '05-details-completed.png') });

  await button(page, 'Agents & recovery').click();
  await expect(page.getByRole('main')).toContainText(/budget|spending|runs/i);
  await noAxeViolations(page, 'agents and recovery');
  await page.screenshot({ path: join(screens, '06-agents-and-recovery.png') });

  await button(page, 'Home').click();
  await expect(page.getByRole('main')).toContainText('Payments');
  await noAxeViolations(page, 'home');
  await page.screenshot({ path: join(screens, '07-workspace-home.png') });
});

test('a decision made against a stale view is refused and the person is told', async ({ page, context }) => {
  const url = await start();
  await page.goto(url);
  await createAndStart(page);
  await button(page, 'Review G1').click();

  const other = await context.newPage();
  await other.goto(new URL('/', url).href);
  await button(other, 'Live Flow').click();
  await button(other, 'Pause').click();
  await button(other, 'Resume').click();
  await expect(button(other, 'Pause')).toBeVisible();

  await button(page, 'Approve').click();
  await expect(page.getByRole('alert')).toContainText('Nothing was changed');
  await expect(button(page, 'Review G1')).toBeVisible();
});

test('an approval goes to the iteration the person was looking at, even if a newer one arrives', async ({ page, context }) => {
  const url = await start();
  await page.goto(url);
  await createAndStart(page);
  await expect(button(page, 'Review G1')).toBeVisible();

  // A second tab that has not picked an iteration explicitly, with the G1 dialog open.
  const reviewer = await context.newPage();
  await reviewer.goto(new URL('/', url).href);
  await button(reviewer, 'Live Flow').click();
  await button(reviewer, 'Review G1').click();

  await button(page, 'New iteration').click();
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill('Something else entirely');
  await page.getByLabel('Requirements', { exact: true }).fill('Unrelated work.');
  await button(page, 'Create iteration').click();
  await button(page, 'Start').click();
  await expect(button(page, 'Review G1')).toBeVisible();
  await expect(reviewer.getByRole('complementary').getByText('Something else entirely')).toBeVisible();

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
  await expect(firstPage.getByText('No product workspaces yet')).toBeVisible();
  const second = await browser.newContext();
  const secondPage = await second.newPage();
  await secondPage.goto(url);
  await expect(secondPage.getByRole('heading', { name: 'You are not signed in' })).toBeVisible();
  await first.close();
  await second.close();
});

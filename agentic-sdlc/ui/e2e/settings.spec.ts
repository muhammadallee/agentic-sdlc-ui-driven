/** The settings screen, and every screen on a phone-sized window (AC-25, AC-65 for this UI). */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { answer, approve, button, createWorkspace, describe, details, question, review, manage } from './helpers.ts';

const main = fileURLToPath(new URL('../../api/src/main.ts', import.meta.url));
const screens = fileURLToPath(new URL('../../docs/m6/evidence/screens', import.meta.url));
let dataDir: string;
let service: ChildProcess;
let url: string;

test.beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-e2e-settings-'));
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

async function noAxeViolations(page: Page, where: string) {
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(result.violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.html).slice(0, 3).join(' | ')})`)).toEqual([]);
}

test('settings show the limits, the gate rules, the guidelines in force and the pinned tools', async ({ page }) => {
  await page.goto(url);
  await manage(page, 'Settings');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await button(page, 'Iteration defaults').click();
  await expect(main.getByLabel(/spending per iteration/i)).toHaveValue('10');
  await expect(main.getByLabel(/unattended implementation passes/i)).toHaveValue('3');
  await expect(main.getByLabel(/attempts at a phase that fails/i)).toHaveValue('3');
  await button(page, 'Gates').click();
  await expect(main).toContainText('The final implementation and security gate is mandatory.');
  await button(page, 'Guidelines').click();
  await expect(main).toContainText('global/');
  await expect(main).toContainText('brownfield/brownfield.md');
  await button(page, 'Pinned tools').click();
  await expect(main).toContainText('spec-kit');
  await expect(main).toContainText('1.5.1');
  for (const section of ['GitLab', 'Oracle database', 'Gates', 'Guidelines', 'About you', 'Iteration defaults']) {
    await button(page, section).click();
    await noAxeViolations(page, `settings, ${section}`);
  }
  await page.screenshot({ path: join(screens, '05-settings.png') });
});

test('an owner can make approval wait for the artifacts to be read, and the gate then follows it', async ({ page }) => {
  await page.goto(url);
  await manage(page, 'Settings');
  await button(page, 'Iteration defaults').click();
  const toggle = page.getByRole('checkbox', { name: /read every artifact of a gate before approving/i });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.getByLabel(/spending per iteration/i).fill('4');
  await button(page, 'Save defaults').click();
  await expect(button(page, 'Save defaults')).toBeDisabled();
  await noAxeViolations(page, 'settings with the review rule');
  await page.screenshot({ path: join(screens, '08-settings-review-rule.png') });
  // It is kept by the service, not by the page.
  await page.reload();
  await manage(page, 'Settings');
  await button(page, 'Iteration defaults').click();
  await expect(page.getByRole('checkbox', { name: /read every artifact of a gate before approving/i })).toBeChecked();
  await expect(page.getByLabel(/spending per iteration/i)).toHaveValue('4');

  await manage(page, 'Workspaces');
  await createWorkspace(page, 'Links');
  await button(page, 'Start a new iteration').click();
  await describe(page, 'Saved links', 'People can save links.');
  // The iteration starts from the defaults, and can be given others.
  await page.getByText(/limits for this iteration/i).click();
  await expect(page.getByLabel(/spending per iteration/i)).toHaveValue('4');
  await page.getByLabel(/attempts at a phase that fails/i).fill('2');
  await page.screenshot({ path: join(screens, '09-iteration-limits.png') });
  await button(page, 'Create iteration').click();
  await button(page, 'Details').click();
  await expect(page.getByRole('main')).toContainText('Started with a spending limit of $4.00, 2 attempts at a failing phase, and approval waits until each artifact has been read.');
  await button(page, 'Visual Flow').click();
  await button(page, 'Start').click();
  await review(page, 'G1');
  // The artifact is shown when the dialog opens, which counts as reading it, and Approve then works.
  await expect(page.getByRole('tablist', { name: 'Artifacts in this gate' })).toBeVisible();
  await expect(button(page, 'Approve')).toBeEnabled();
  await button(page, 'Approve').click();
  await question(page, 'Q1');
});

test('every screen fits a phone without sideways scrolling and stays accessible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  const fits = async (where: string) => {
    await noAxeViolations(page, `${where} at 390px`);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width, `${where} is ${width}px wide`).toBeLessThanOrEqual(390);
  };
  await fits('empty home');
  await createWorkspace(page, 'Links');
  await fits('workspace');
  await button(page, 'Start a new iteration').click();
  await fits('new iteration dialog');
  await describe(page, 'Saved links with a fairly long title that has to wrap on a phone', 'People can save links.');
  await button(page, 'Create iteration').click();
  await button(page, 'Start').click();
  await review(page, 'G1');
  await fits('gate dialog');
  await page.keyboard.press('Escape');
  await fits('visual flow');
  await approve(page, 'G1');
  await answer(page, 'Q1');
  await question(page, 'Q2');
  await page.keyboard.press('Escape');
  for (const view of ['Visual Flow', 'Details']) {
    await button(page, view).click();
    await fits(view);
  }
  await button(page, 'Manage').click();
  await fits('manage menu');
  await page.keyboard.press('Escape');
  for (const place of ['Workspaces', 'Services', 'Releases', 'Settings'] as const) {
    await manage(page, place);
    await fits(place);
  }
  for (const tab of ['Artifacts', 'Code'] as const) {
    await details(page, tab);
    await fits(tab);
  }
  await details(page, 'Artifacts');
  await button(page, 'View artifact').click();
  await fits('artifact dialog');
  await page.keyboard.press('Escape');
  await button(page, 'More actions').click();
  await fits('actions menu');
  await page.getByRole('menuitem', { name: 'Cancel iteration' }).click();
  await fits('cancel dialog');
});

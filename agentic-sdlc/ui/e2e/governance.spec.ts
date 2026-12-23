import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { answer, approve, button, createWorkspace, describe, details, firstIteration, question, review } from './helpers.ts';

const script = fileURLToPath(new URL('../../api/test/fixtures/e2e-service.ts', import.meta.url));
const shipped = fileURLToPath(new URL('../../guidelines', import.meta.url));
const screens = fileURLToPath(new URL('../../docs/m2/evidence/screens', import.meta.url));
let tmp: string;
let guidelines: string;
let service: ChildProcess;
let url: string;
let gitlabUrl: string;

test.beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-e2e-'));
  guidelines = join(tmp, 'guidelines');
  cpSync(shipped, guidelines, { recursive: true });
  service = spawn(process.execPath, [script, join(tmp, 'data'), guidelines], { stdio: ['ignore', 'pipe', 'inherit'] });
  ({ url, gitlab: gitlabUrl } = await new Promise<{ url: string; gitlab: string }>((resolve, reject) => {
    let out = '';
    service.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const line = out.split('\n').find((l) => l.startsWith('{"url"'));
      if (line) resolve(JSON.parse(line) as { url: string; gitlab: string });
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

async function atG1(page: Page) {
  await page.goto(url);
  await firstIteration(page, 'Bookmarks');
  await describe(page, 'Saved bookmarks', 'People can save bookmarks.');
  await button(page, 'Create iteration').click();
  await button(page, 'Start').click();
  await review(page, 'G1');
}
/** Once for the whole service, in Settings. */
async function describeGitLab(page: Page, parent: string) {
  await button(page, 'Open settings').click();
  await page.getByLabel('GitLab URL').fill(gitlabUrl);
  // The groups come from GitLab. One that is not in the list can be typed.
  await page.getByRole('combobox', { name: 'Parent group' }).click();
  await expect(page.getByRole('option', { name: 'acme' })).toBeVisible();
  await page.keyboard.press('Escape');
  await button(page, 'Type it instead').click();
  await page.getByLabel('Parent group').fill(parent);
  await button(page, 'Save GitLab settings').click();
  await expect(button(page, 'Save GitLab settings')).toBeDisabled();
  await button(page, 'Check the connection').click();
  await expect(page.getByRole('list', { name: 'Connection check' })).toBeVisible();
  await noAxeViolations(page, 'GitLab settings');
  await button(page, 'Workspaces').click();
}
async function noAxeViolations(page: Page, where: string) {
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(result.violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.html).slice(0, 3).join(' | ')})`)).toEqual([]);
}

test('editing a guideline after approval asks for re-approval, naming the file', async ({ page }) => {
  await atG1(page);
  await approve(page, 'G1');
  await question(page, 'Q1');

  writeFileSync(join(guidelines, 'requirements', 'data-owner.md'), 'Every requirement names a data owner.\n');
  // Any activity makes the engine look again; answering a question is the natural one.
  await answer(page, 'Q1');
  await answer(page, 'Q2');

  await expect(page.getByRole('heading', { name: 'Approval needs another look' })).toBeVisible();
  await expect(page.getByText('requirements/data-owner.md')).toBeVisible();
  await noAxeViolations(page, 're-approval');
  await page.screenshot({ path: join(screens, '01-reapproval.png') });
  await button(page, 'Re-approve').click();
  await review(page, 'G2');
});

test('after a Fix, both versions of the artifact can be compared', async ({ page }) => {
  await atG1(page);
  await button(page, 'Request fix').click();
  await page.getByLabel(/What needs to change/).fill('Say who owns the data.');
  await button(page, 'Send fix request').click();
  await expect(page.getByRole('dialog')).toBeHidden();

  await review(page, 'G1');
  await page.keyboard.press('Escape');
  await details(page, 'Artifacts');
  await button(page, 'View artifact').click();
  await button(page, 'Compare with version 1').click();
  await expect(page.getByRole('heading', { name: 'Changes from version 1' })).toBeVisible();
  await expect(page.getByTestId('diff').getByText(/^Version 2\..*Say who owns the data/)).toBeVisible();
  await noAxeViolations(page, 'artifact diff');
  await page.screenshot({ path: join(screens, '02-artifact-diff.png') });
});

test('GitLab projects are previewed, confirmed and then shown as bound', async ({ page }) => {
  await page.goto(url);
  await describeGitLab(page, 'acme');
  await createWorkspace(page, 'Bookmarks');
  await button(page, 'Set up GitLab').click();
  await page.getByLabel('Product group').fill('bookmarks');
  await button(page, 'Preview').click();

  await expect(page.getByText('acme/bookmarks/agentic-sdlc')).toBeVisible();
  await expect(page.getByText('protect master').first()).toBeVisible();
  await noAxeViolations(page, 'provisioning preview');
  await page.screenshot({ path: join(screens, '03-provisioning-preview.png') });

  // Editing anything withdraws the preview: what is confirmed must be what was shown.
  await page.getByLabel('Product group').fill('bookmarks2');
  await expect(button(page, 'Confirm and create')).toBeHidden();
  await button(page, 'Preview').click();
  await expect(page.getByText('acme/bookmarks2/agentic-sdlc')).toBeVisible();
  await button(page, 'Confirm and create').click();

  await expect(page.getByText('3 projects bound')).toBeVisible();
  await page.screenshot({ path: join(screens, '04-projects-bound.png') });
});

test('a parent group the token cannot see blocks confirmation', async ({ page }) => {
  await page.goto(url);
  await describeGitLab(page, 'someone-else');
  await createWorkspace(page, 'Bookmarks');
  await button(page, 'Set up GitLab').click();
  await page.getByLabel('Product group').fill('bookmarks');
  await button(page, 'Preview').click();
  await expect(page.getByText(/not found, or this token cannot see it/)).toBeVisible();
  await expect(button(page, 'Confirm and create')).toBeDisabled();
});

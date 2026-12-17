import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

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

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function atG1(page: Page) {
  await page.goto(url);
  await button(page, 'Start a new iteration').click();
  await page.getByLabel('Workspace name').fill('Bookmarks');
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill('Saved bookmarks');
  await page.getByLabel('Requirements', { exact: true }).fill('People can save bookmarks.');
  await button(page, 'Create iteration').click();
  await button(page, 'Start').click();
  await expect(button(page, 'Review G1')).toBeVisible();
}
async function noAxeViolations(page: Page, where: string) {
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(result.violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.html).slice(0, 3).join(' | ')})`)).toEqual([]);
}

test('editing a guideline after approval asks for re-approval, naming the file', async ({ page }) => {
  await atG1(page);
  await button(page, 'Review G1').click();
  await button(page, 'Approve').click();
  await button(page, 'Answer Q1').waitFor();

  writeFileSync(join(guidelines, 'requirements', 'data-owner.md'), 'Every requirement names a data owner.\n');
  // Any activity makes the engine look again; answering a question is the natural one.
  await button(page, 'Answer Q1').click();
  await button(page, 'Submit answer').click();
  await button(page, 'Answer Q2').click();
  await button(page, 'Submit answer').click();

  await expect(page.getByRole('heading', { name: 'Approval needs another look' })).toBeVisible();
  await expect(page.getByText('requirements/data-owner.md')).toBeVisible();
  await noAxeViolations(page, 're-approval');
  await page.screenshot({ path: join(screens, '01-reapproval.png') });
  await button(page, 'Re-approve').click();
  await expect(button(page, 'Review G2')).toBeVisible();
});

test('after a Fix, both versions of the document can be compared', async ({ page }) => {
  await atG1(page);
  await button(page, 'Review G1').click();
  await button(page, 'Request fix').click();
  await page.getByLabel(/What needs to change/).fill('Say who owns the data.');
  await button(page, 'Send fix request').click();
  await expect(page.getByRole('dialog')).toBeHidden();

  await button(page, 'Details').click();
  await button(page, 'Requirements, version 2 (current)').click();
  await expect(page.getByRole('heading', { name: 'Changes from version 1' })).toBeVisible();
  await expect(page.getByTestId('diff').getByText('Generation 1')).toBeVisible();
  await expect(page.getByTestId('diff').getByText('Generation 2')).toBeVisible();
  await noAxeViolations(page, 'artifact diff');
  await page.screenshot({ path: join(screens, '02-artifact-diff.png') });
});

test('GitLab projects are previewed, confirmed and then shown as bound', async ({ page }) => {
  await atG1(page);
  await button(page, 'Home').click();
  await button(page, 'Set up GitLab').click();
  await page.getByLabel('GitLab URL').fill(gitlabUrl);
  await page.getByLabel('Parent group').fill('acme');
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
  await atG1(page);
  await button(page, 'Home').click();
  await button(page, 'Set up GitLab').click();
  await page.getByLabel('GitLab URL').fill(gitlabUrl);
  await page.getByLabel('Parent group').fill('someone-else');
  await page.getByLabel('Product group').fill('bookmarks');
  await button(page, 'Preview').click();
  await expect(page.getByText(/not found, or this token cannot see it/)).toBeVisible();
  await expect(button(page, 'Confirm and create')).toBeDisabled();
});

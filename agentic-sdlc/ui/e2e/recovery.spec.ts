/**
 * Two separate Mission Control services with separate data, sharing only a git remote.
 *
 * Set AGENTIC_E2E_LINUX to the name of a WSL distribution to run the second computer on Linux (AC-24).
 * The distribution needs a user `tester`, Node at /opt/node and this branch checked out and built at /home/tester/work.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const script = fileURLToPath(new URL('../../api/test/fixtures/e2e-handoff-service.ts', import.meta.url));
const linux = process.env.AGENTIC_E2E_LINUX;
const screens = fileURLToPath(new URL(linux ? '../../docs/m6/evidence/screens/linux' : '../../docs/m5/evidence/screens', import.meta.url));
const inLinux = (path: string) => path.replace(/^([A-Za-z]):/, (_, drive: string) => `/mnt/${drive.toLowerCase()}`).replaceAll('\\', '/');
const linuxData = () => `/tmp/${basename(tmp)}`;
let tmp: string;
let remote: string;
let services: ChildProcess[];

async function serve(name: string): Promise<string> {
  const onLinux = Boolean(linux) && name === 'desktop';
  const service = onLinux
    ? spawn('wsl', ['-d', linux ?? '', '-u', 'tester', '--', '/opt/node/bin/node', '/home/tester/work/agentic-sdlc/api/test/fixtures/e2e-handoff-service.ts', linuxData(), inLinux(remote)], { stdio: ['ignore', 'pipe', 'inherit'] })
    : spawn(process.execPath, [script, join(tmp, name), remote], { stdio: ['ignore', 'pipe', 'inherit'] });
  services.push(service);
  const url = await listening(service, name, onLinux);
  // WSL forwards a new loopback port to Windows a moment after it opens.
  if (onLinux) await expect.poll(() => fetch(url).then((r) => r.ok, () => false), { timeout: 15_000 }).toBe(true);
  return url;
}

function listening(service: ChildProcess, name: string, onLinux: boolean): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let out = '';
    service.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const line = out.split('\n').find((l) => l.startsWith('{"url"'));
      if (!line) return;
      const started = JSON.parse(line) as { url: string; platform: string };
      if (started.platform === (onLinux ? 'linux' : process.platform)) resolve(started.url);
      else reject(new Error(`${name} is running on ${started.platform}`));
    });
    service.once('exit', (code) => reject(new Error(`service exited early with ${code}`)));
  });
}

test.beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-e2e-recovery-'));
  services = [];
  mkdirSync(screens, { recursive: true });
  const source = join(tmp, 'source');
  mkdirSync(source);
  writeFileSync(join(source, 'README.md'), 'app\n');
  const git = (...args: string[]) => void execFileSync('git', ['-C', source, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args]);
  git('init', '--quiet', '-b', 'main');
  git('add', '.');
  git('commit', '--quiet', '-m', 'start');
  remote = join(tmp, 'remote.git');
  execFileSync('git', ['clone', '--quiet', '--bare', source, remote]);
});
test.afterEach(async () => {
  for (const service of services) {
    if (service.exitCode === null && service.signalCode === null) {
      const exited = new Promise((resolve) => service.once('exit', resolve));
      service.kill('SIGKILL');
      await exited;
    }
  }
  if (linux) {
    // Killing wsl.exe does not reliably end what it started, so the service is ended by the data directory only it has.
    spawnSync('wsl', ['-d', linux, '-u', 'tester', '--', 'bash', '-c', `pkill -9 -f 'e2e-handoff-service.ts ${linuxData()}'; rm -rf '${linuxData()}'`]);
  }
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const state = (page: Page) => page.getByRole('main').getByTestId('state-pill');
async function noAxeViolations(page: Page, where: string) {
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(result.violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.html).slice(0, 3).join(' | ')})`)).toEqual([]);
}

test('over the spending limit, raised by a person, handed off and finished on another computer', async ({ page, browser }) => {
  await page.goto(await serve('laptop'));
  await button(page, 'Start a new iteration').click();
  await page.getByLabel('Workspace name').fill('Links');
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill('Saved links');
  await page.getByLabel('Requirements', { exact: true }).fill('Show my saved links.');
  await page.getByRole('radio', { name: /^Live/ }).check();
  await button(page, 'Create iteration').click();
  await button(page, 'Start').click();

  await expect(state(page)).toHaveText('BLOCKED');
  await expect(page.getByRole('main').getByRole('status')).toContainText('spending limit of $1.00');
  await button(page, 'Agents & recovery').click();
  await expect(page.getByTestId('spending')).toContainText('$1.20 of $1.00');
  const runs = page.getByRole('list', { name: 'Agent runs' }).getByRole('listitem');
  await expect(runs).toHaveCount(2);
  await expect(runs.first()).toContainText('product analyst');
  await noAxeViolations(page, 'spending limit reached');
  await page.screenshot({ path: join(screens, '01-spending-limit.png') });

  await page.getByLabel('Add to the limit (USD)').fill('5');
  await button(page, 'Raise the limit').click();
  await expect(page.getByTestId('spending')).toContainText('$1.20 of $6.00');
  await button(page, 'Blocker resolved, continue').click();
  await expect(state(page)).toHaveText('WAITING GATE');
  await expect(runs).toHaveCount(5);
  await expect(page.getByRole('list', { name: 'Attempts' })).toContainText('spending limit');

  // Only offered once nothing is running.
  await expect(button(page, 'Hand off to another computer')).toBeDisabled();
  await button(page, 'Pause').click();
  await expect(state(page)).toHaveText('PAUSED');
  const downloading = page.waitForEvent('download');
  await button(page, 'Hand off to another computer').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('I-0001-handoff.json');
  const file = join(tmp, 'I-0001-handoff.json');
  await download.saveAs(file);
  await expect(page.getByTestId('handed-off')).toBeVisible();
  await expect(button(page, 'Resume')).toBeHidden();
  await expect(button(page, 'Download the file again')).toBeEnabled();
  await noAxeViolations(page, 'handed off');
  await page.screenshot({ path: join(screens, '02-handed-off.png') });

  const other = await (await browser.newContext()).newPage();
  try {
    await other.goto(await serve('desktop'));
    await noAxeViolations(other, 'empty home with import');
    await other.getByLabel('Import a handoff file').setInputFiles(file);
    await expect(state(other)).toHaveText('PAUSED');
    await expect(other.getByRole('main').getByRole('heading', { name: 'Saved links' })).toBeVisible();
    await button(other, 'Agents & recovery').click();
    await expect(other.getByTestId('spending')).toContainText('$3.00 of $6.00');
    await expect(other.getByRole('list', { name: 'Agent runs' }).getByRole('listitem')).toHaveCount(5);
    await noAxeViolations(other, 'imported');
    await other.screenshot({ path: join(screens, '03-continued-on-second-computer.png') });
    await button(other, 'Resume').click();
    await button(other, 'Review G1').click();
    await button(other, 'Approve').click();
    await button(other, 'Review G2').click();
    await expect(other.getByRole('dialog')).toBeVisible();
  } finally {
    await other.context().close();
  }
});

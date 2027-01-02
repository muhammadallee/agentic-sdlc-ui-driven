/** What a person does in every browser test, in one place. */
import { expect, type Locator, type Page } from '@playwright/test';

export const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

export async function createWorkspace(page: Page, name: string): Promise<void> {
  await button(page, 'New workspace').click();
  await page.getByLabel('Workspace name').fill(name);
  await button(page, 'Create workspace').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('main').getByRole('heading', { level: 2, name })).toBeVisible();
}
/** From an empty service to the first step of the new iteration dialog. */
export async function firstIteration(page: Page, workspace: string): Promise<void> {
  await createWorkspace(page, workspace);
  await button(page, 'Start a new iteration').click();
}
export async function describe(page: Page, title: string, requirements: string): Promise<void> {
  await button(page, 'Continue').click();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Requirements', { exact: true }).fill(requirements);
}

export const start = (page: Page) => button(page, /^Start (paid analysis|practice run)$/).click();

/** The visual flow folds the work queue away. */
export async function newIteration(page: Page): Promise<void> {
  await button(page, 'Show the work queue').click();
  await button(page, 'New iteration').click();
}
/** Artifacts and code are pages inside Details. */
export async function details(page: Page, tab: 'Overview' | 'Artifacts' | 'Code'): Promise<void> {
  await button(page, 'Details').click();
  await page.getByRole('navigation', { name: 'Details' }).getByRole('button', { name: tab }).click();
}

/** The pages that cover everything are behind one button. */
export async function manage(page: Page, item: 'Workspaces' | 'Services' | 'Releases' | 'Settings'): Promise<void> {
  await button(page, 'Manage').click();
  await page.getByRole('menuitem', { name: item }).click();
}

/** What is needed now and then is in the menu of the iteration. */
export async function more(page: Page, item: 'Pause' | 'Export package' | 'Cancel iteration'): Promise<void> {
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: item }).click();
}

/** A dialog opens by itself when something starts to wait. After it was closed, or for a second look, there is the button. */
async function opened(page: Page, dialog: Locator, open: string): Promise<Locator> {
  await expect(dialog.or(button(page, open)).first()).toBeAttached({ timeout: 30_000 });
  await expect(async () => {
    if (!(await dialog.isVisible())) await button(page, open).click({ timeout: 500 });
    await expect(dialog).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  return dialog;
}
export const review = (page: Page, gate: string) => opened(page, page.getByRole('dialog').filter({ hasText: `${gate} ·` }), `Review ${gate}`);
export const question = (page: Page, id: string) => opened(page, page.getByRole('dialog').filter({ hasText: id }), `Answer ${id}`);

export async function approve(page: Page, gate: string): Promise<void> {
  const dialog = await review(page, gate);
  await dialog.getByRole('button', { name: /^(check)?Approve( plan.*)?$/ }).click();
  await expect(dialog).toBeHidden();
}
export async function answer(page: Page, id: string): Promise<void> {
  const dialog = await question(page, id);
  await dialog.getByRole('button', { name: 'Submit answer', exact: true }).click();
  await expect(dialog).toBeHidden();
}
/** Waits for the gate and puts its dialog away, to look at the page behind it. */
export async function putAway(page: Page, gate: string): Promise<void> {
  const dialog = await review(page, gate);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button(page, `Review ${gate}`)).toBeVisible();
}

/** A message that fits has nothing to scroll. The font is taller than its line, which once gave every message a scrollbar. */
export async function noScrollbar(alert: Locator): Promise<void> {
  expect(await alert.evaluate((box) => [box, ...box.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight).length)).toBe(0);
}

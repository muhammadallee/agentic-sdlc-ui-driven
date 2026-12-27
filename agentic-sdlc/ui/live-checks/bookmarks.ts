import { expect, type Page } from '@playwright/test';

export const REFUSED = 'Enter an address that starts with http:// or https://';
export const EMPTY = 'No bookmarks yet';
export const remove = (page: Page, title: string) => page.getByRole('button', { name: `Delete ${title}`, exact: true });
export const link = (page: Page, title: string) => page.getByRole('link', { name: title, exact: true });

export async function save(page: Page, title: string, address: string, tags?: string) {
  await page.getByRole('textbox', { name: /^Title\b/ }).fill(title);
  await page.getByRole('textbox', { name: /^Address\b/ }).fill(address);
  if (tags !== undefined) await page.getByRole('textbox', { name: /^Tags\b/ }).fill(tags);
  await page.getByRole('button', { name: 'Save bookmark', exact: true }).click();
}
/** The titles as they stand on the page, from top to bottom, read from their Delete buttons. */
export async function expectTitles(page: Page, titles: string[]) {
  await expect(page.getByRole('button', { name: /^Delete / })).toHaveText(titles.map(() => /.*/));
  await expect.poll(async () => {
    const found = await page.getByRole('button', { name: /^Delete / }).evaluateAll((all) => all.map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().replace(/\s+/g, ' ').replace(/^Delete /, '')));
    return found;
  }).toEqual(titles);
}

import { expect, type Page } from '@playwright/test';
import { expectTitles, save } from './bookmarks.ts';
import { folder, test } from './serve.ts';

test.skip(!process.env.EXERCISE_2, 'Exercise 2 has not been built yet.');
const filter = (page: Page) => page.getByRole('combobox', { name: /^Filter by tag/ });

test.describe('tags', () => {
  test.beforeEach(async ({ page, site }, info) => {
    site.serve(folder(info.title.startsWith('keeps a bookmark') ? 1 : 2));
    await page.goto(site.url);
  });

  test('takes tags with spaces around them, and shows them', async ({ page }) => {
    await save(page, 'Weather', 'https://weather.example/', ' daily , outdoors ');
    // The same tags written differently are the same tags, so the filter lists each once.
    await save(page, 'News', 'https://news.example/', 'outdoors,daily');
    await expectTitles(page, ['News', 'Weather']);
    await expect(page.getByText('daily').locator('visible=true').first()).toBeVisible();
    await expect(filter(page).getByRole('option')).toHaveCount(3);
    for (const name of ['All', 'daily', 'outdoors']) await expect(filter(page).getByRole('option', { name, exact: true })).toHaveCount(1);
  });

  test('shows only the bookmarks with the chosen tag, and all of them again', async ({ page }) => {
    await save(page, 'Weather', 'https://weather.example/', 'daily, outdoors');
    await save(page, 'News', 'https://news.example/', 'daily');
    await save(page, 'Plain', 'https://plain.example/', '');
    await filter(page).selectOption('outdoors');
    await expectTitles(page, ['Weather']);
    await filter(page).selectOption('daily');
    await expectTitles(page, ['News', 'Weather']);
    await filter(page).selectOption('All');
    await expectTitles(page, ['Plain', 'News', 'Weather']);
  });

  test('keeps tags after a reload', async ({ page }) => {
    await save(page, 'Weather', 'https://weather.example/', 'outdoors');
    await save(page, 'News', 'https://news.example/', 'daily');
    await expectTitles(page, ['News', 'Weather']);
    await page.reload();
    await filter(page).selectOption('outdoors');
    await expectTitles(page, ['Weather']);
  });

  test('keeps a bookmark that was saved before there were tags', async ({ page, site }) => {
    await save(page, 'Old', 'https://old.example/');
    await expectTitles(page, ['Old']);
    site.serve(folder(2));
    await page.reload();
    await expect(filter(page)).toBeVisible();
    await expectTitles(page, ['Old']);
    await save(page, 'New', 'https://new.example/', 'daily');
    await expectTitles(page, ['New', 'Old']);
    await filter(page).selectOption('daily');
    await expectTitles(page, ['New']);
  });
});

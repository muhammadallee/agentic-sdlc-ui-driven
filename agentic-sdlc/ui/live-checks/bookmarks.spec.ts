import { expect } from '@playwright/test';
import { EMPTY, expectTitles, link, REFUSED, remove, save } from './bookmarks.ts';
import { folder, test } from './serve.ts';

// Everything exercise 1 promised has to be true after exercise 2 as well.
for (const exercise of process.env.EXERCISE_2 ? [1, 2] as const : [1] as const) {
  test.describe(`bookmarks, version of exercise ${exercise}`, () => {
    test.beforeEach(async ({ page, site }) => {
      site.serve(folder(exercise));
      await page.goto(site.url);
    });

    test('says so when there are none', async ({ page }) => {
      await expect(page.getByText(EMPTY)).toBeVisible();
      await save(page, 'Weather', 'https://weather.example/today');
      await expect(page.getByText(EMPTY)).toBeHidden();
    });

    test('shows the newest first, linked to its address', async ({ page }) => {
      await save(page, 'Weather', 'https://weather.example/today');
      await save(page, 'News', 'http://news.example/');
      await expectTitles(page, ['News', 'Weather']);
      await expect(link(page, 'Weather')).toHaveAttribute('href', 'https://weather.example/today');
      await expect(link(page, 'News')).toHaveAttribute('href', 'http://news.example/');
    });

    test('keeps them after a reload', async ({ page }) => {
      await save(page, 'Weather', 'https://weather.example/today');
      await save(page, 'News', 'http://news.example/');
      await expectTitles(page, ['News', 'Weather']);
      await page.reload();
      await expectTitles(page, ['News', 'Weather']);
    });

    test('deletes the right one, also after a reload', async ({ page }) => {
      for (const title of ['One', 'Two', 'Three']) await save(page, title, `https://${title.toLowerCase()}.example/`);
      await remove(page, 'Two').click();
      await expectTitles(page, ['Three', 'One']);
      await page.reload();
      await expectTitles(page, ['Three', 'One']);
      await remove(page, 'Three').click();
      await remove(page, 'One').click();
      await expect(page.getByText(EMPTY)).toBeVisible();
    });

    for (const address of ['javascript:alert(1)', 'ftp://files.example/', 'weather.example']) {
      test(`refuses ${address} and saves nothing`, async ({ page }) => {
        await save(page, 'Weather', 'https://weather.example/today');
        await expectTitles(page, ['Weather']);
        await save(page, 'Bad', address);
        await expect(page.getByText(REFUSED)).toBeVisible();
        await expectTitles(page, ['Weather']);
        await page.reload();
        await expectTitles(page, ['Weather']);
      });
    }
  });
}

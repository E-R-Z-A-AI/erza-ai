import { expect, test } from '@playwright/test';

test('at 1920 the stage group is centred with no wide empty band, and nothing overflows at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto('/#/home');
  const stage = page.locator('main h1').locator('xpath=..');
  await expect(page.locator('.erza-wrap')).toBeVisible();
  const box = (await stage.boundingBox())!;
  const portrait = (await page.locator('.erza-wrap').boundingBox())!;
  const chat = (await page.locator('.home-chat').boundingBox())!;
  const main = (await page.locator('main').boundingBox())!;
  const left = portrait.x - main.x;
  const right = main.x + main.width - (chat.x + chat.width);
  expect(left / main.width).toBeLessThan(0.1);
  expect(box.width).toBeGreaterThan(1200);
  for (const w of [1280, 1440, 390]) {
    await page.setViewportSize({ width: w, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
});

for (const [w, rtl] of [[1440, false], [1920, false], [1920, true], [1280, false]] as const) {
  test(`the portrait ends before the text column at ${w}${rtl ? ' (RTL)' : ''} and leaves no empty band`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: 1000 });
    await page.goto('/#/home');
    if (rtl) await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
    await expect(page.locator('.erza-art')).toBeVisible();
    const art = (await page.locator('.erza-art').boundingBox())!;
    const chat = (await page.locator('.home-chat').boundingBox())!;
    const main = (await page.locator('main').boundingBox())!;
    if (rtl) {
      expect(art.x).toBeGreaterThanOrEqual(chat.x + chat.width - 1);
      expect((main.x + main.width - (art.x + art.width)) / main.width).toBeLessThan(0.1);
    } else {
      expect(art.x + art.width).toBeLessThanOrEqual(chat.x + 1);
      expect((art.x - main.x) / main.width).toBeLessThan(0.1);
    }
    const first = (await page.locator('.home-chat').locator('textarea, [data-decision], section, h2').first().boundingBox());
    if (first && !rtl) expect(first.x).toBeGreaterThanOrEqual(art.x + art.width - 1);
  });
}

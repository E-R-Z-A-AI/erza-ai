import { expect, test, type Page } from '@playwright/test';
import { node, open, seed } from './workflow-support.ts';
import { bulk } from './workflow-triage.ts';

const frames = (page: Page, act: () => Promise<void>) => page.evaluate(() => {
  const times: number[] = [];
  (window as unknown as { __rec: () => number[] }).__rec = () => times;
  let last = performance.now();
  const tick = (t: number) => { times.push(t - last); last = t; (window as unknown as { __raf: number }).__raf = requestAnimationFrame(tick); };
  (window as unknown as { __raf: number }).__raf = requestAnimationFrame(tick);
}).then(async () => {
  await act();
  return page.evaluate(() => {
    cancelAnimationFrame((window as unknown as { __raf: number }).__raf);
    const t = (window as unknown as { __rec: () => number[] }).__rec().slice(2).sort((a, b) => a - b);
    return { frames: t.length, avgMs: t.reduce((a, b) => a + b, 0) / t.length, p95Ms: t[Math.floor(t.length * 0.95)] };
  });
});

test('a 100-step workflow pans, zooms and drags smoothly', async ({ page }) => {
  const id = await seed(page, 'Hundred', bulk(100));
  await open(page, id);
  await expect(node(page, 'end')).toBeVisible();
  await expect(page.locator('[data-node]')).toHaveCount(102);
  const c = (await page.locator('[data-canvas]').boundingBox())!;
  const mx = c.x + c.width / 2;
  const my = c.y + c.height - 90;
  const pan = await frames(page, async () => {
    await page.mouse.move(mx, my);
    await page.mouse.down();
    for (let i = 0; i < 90; i++) await page.mouse.move(mx + i * 4, my - i * 2);
    await page.mouse.up();
  });
  const zoom = await frames(page, async () => {
    await page.mouse.move(mx, my);
    await page.keyboard.down('Control');
    for (let i = 0; i < 40; i++) await page.mouse.wheel(0, i % 2 ? 40 : -40);
    await page.keyboard.up('Control');
  });
  await page.getByRole('button', { name: 'Fit to view' }).click();
  await page.waitForTimeout(400);
  const target = (await node(page, 's0').boundingBox())!;
  const drag = await frames(page, async () => {
    await page.mouse.move(target.x + 20, target.y + 20);
    await page.mouse.down();
    for (let i = 0; i < 60; i++) await page.mouse.move(target.x + 20 + i * 3, target.y + 20 + i * 2);
    await page.mouse.up();
  });
  console.log(`PERF pan ${JSON.stringify(pan)} zoom ${JSON.stringify(zoom)} drag ${JSON.stringify(drag)}`);
  for (const m of [pan, zoom, drag]) expect(m.p95Ms).toBeLessThan(50);
});

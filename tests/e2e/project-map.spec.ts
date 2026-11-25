import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { GraphMapOverview } from '../../contracts/graph-map.ts';
import { unregisterUnder } from './project.ts';
import { signedIn } from './token.ts';

test('Personal sums up the map and the Map screen groups projects by stack, folds a part in, opens one, finds, filters by library and opens a project', async ({ page, request }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-map-'));
  const tag = Date.now().toString(36);
  const [shop, blog, lone, part, gone] = [`Mapshop${tag}`, `Mapblog${tag}`, `Maplone${tag}`, `Mappart${tag}`, `Mapgone${tag}`];
  const only = `solo-${tag}`;
  const deps: Record<string, string[]> = { [shop]: ['react', only], [blog]: ['react', 'markdown-it'], [lone]: ['lodash'], [part]: ['react'], [gone]: ['lodash'] };
  const folder = (name: string) => (name === part ? path.join(root, shop, part) : path.join(root, name));
  for (const name of [shop, blog, lone, part, gone]) {
    fs.mkdirSync(folder(name), { recursive: true });
    fs.writeFileSync(path.join(folder(name), 'package.json'), JSON.stringify({ dependencies: Object.fromEntries(deps[name].map((d) => [d, '1'])) }));
  }
  await page.goto('/#/personal');
  for (const name of [shop, blog, lone, part, gone]) await page.request.post('/api/projects', { data: { path: folder(name) }, headers: signedIn() });
  const overview = async () => (await (await page.request.get('/api/graph/map')).json()) as GraphMapOverview;
  await expect.poll(async () => (await overview()).libraries.some((l) => l.label === 'react'), { timeout: 60_000 }).toBe(true);

  fs.rmSync(folder(gone), { recursive: true, force: true });
  await page.reload();
  const summary = page.getByRole('region', { name: 'Map summary' });
  await expect(summary).toContainText(/\d+ projects? · .*React/);
  await summary.getByRole('button', { name: 'Open the map' }).click();
  await expect(page).toHaveURL(/#\/map/);
  const map = page.getByRole('region', { name: 'Project map' });
  const cardOf = (name: string) => map.locator('[data-map-project]').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}: show`) }) });
  await expect(cardOf(shop)).toBeVisible();
  await expect(cardOf(shop)).toContainText(`Parts: ${part}`);
  await expect(map.getByRole('button', { name: new RegExp(`^${part}: show`) })).toHaveCount(0);
  await expect(map.getByRole('region', { name: 'React / Next.js' })).toContainText(blog);
  await expect(map.getByText('Built from your project files, updated')).toBeVisible();
  await expect(map.getByText(only, { exact: true })).toHaveCount(0);

  await map.getByRole('button', { name: new RegExp(`^${shop}: show`) }).focus();
  await page.keyboard.press('Enter');
  await expect(map.getByRole('button', { name: new RegExp(`^${shop}: hide`) })).toHaveAttribute('aria-expanded', 'true');
  await expect(map.getByRole('region', { name: `${shop} in detail` }).getByText(only, { exact: true })).toBeVisible();
  await map.getByRole('button', { name: 'Close the detail' }).click();

  await map.getByLabel('Find on the map').fill('markdown');
  await expect(cardOf(lone)).toHaveClass(/opacity-40/);
  await expect(cardOf(blog)).not.toHaveClass(/opacity-40/);
  await map.getByLabel('Find on the map').fill('');

  await map.getByRole('button', { name: 'Shared libraries', exact: true }).click();
  await map.getByRole('region', { name: 'Shared libraries' }).getByRole('button', { name: /^react/ }).click();
  await expect(cardOf(lone)).toHaveClass(/opacity-40/);
  await expect(cardOf(shop)).not.toHaveClass(/opacity-40/);
  await map.getByRole('button', { name: 'Shared libraries', exact: true }).click();

  const goneCard = cardOf(gone);
  await expect(goneCard).toContainText('Folder moved or deleted');
  await expect(goneCard.getByRole('button', { name: `Open ${gone}` })).toHaveCount(0);
  await goneCard.getByRole('button', { name: `Fix the folder of ${gone}` }).click();
  const moved = path.join(root, `${gone}-moved`);
  fs.mkdirSync(moved);
  await map.getByRole('textbox', { name: `Folder of ${gone}` }).fill(moved);
  await map.getByRole('button', { name: 'Use this folder' }).click();
  await expect(goneCard).not.toContainText('Folder moved or deleted');
  await expect(goneCard.getByRole('button', { name: `Open ${gone}` })).toBeVisible();

  await map.getByRole('button', { name: `Open ${blog}` }).focus();
  await page.keyboard.press('Enter');
  await expect(page).not.toHaveURL(/#\/personal$/);
  await unregisterUnder(request, root);
  fs.rmSync(root, { recursive: true, force: true });
});

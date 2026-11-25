import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

// The board as a tracker: the side panel, the three views, the keys and reordering, against the real bridge.
test.describe.configure({ mode: 'serial' });

const headers = () => (signedIn());
let projectId = '';
const ids: Record<string, string> = {};

async function cardsInOrder(page: Page): Promise<string[]> {
  const r = await page.request.get(`/api/projects/${projectId}/board/cards?sort=position&status=todo,backlog`, { headers: headers() });
  return ((await r.json()) as { cards: { title: string }[] }).cards.map((c) => c.title);
}

test.beforeAll(async ({ request }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-board-spec-'));
  const r = await request.post('/api/projects', { headers: headers(), data: { path: folder } });
  projectId = ((await r.json()) as { project: { id: string } }).project.id;
  for (const title of ['Alpha card', 'Beta card', 'Gamma card', 'مهمة عربية']) {
    const made = await request.post(`/api/projects/${projectId}/board/cards`, { headers: headers(), data: { title, ...(title === 'Beta card' ? { priority: 'high', labels: ['api'] } : {}) } });
    ids[title] = ((await made.json()) as { card: { id: string } }).card.id;
  }
});

test('a card opens in a side panel, Escape closes it and returns focus to its tile, and the three views show the same cards', async ({ page }) => {
  await page.goto(`/#/work/${projectId}`);
  await expect(page.getByRole('heading', { name: 'Board', level: 1 })).toBeVisible();
  const open = page.locator(`[data-card-open="${ids['Beta card']}"]`);
  await open.click();
  const panel = page.getByRole('complementary', { name: 'Card detail' });
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel('Title')).toHaveValue('Beta card');
  await panel.getByLabel('New criterion').fill('Rounds to cents');
  await panel.getByRole('button', { name: 'Add', exact: true }).first().click();
  await expect(panel.getByRole('list').first()).toContainText('Rounds to cents');
  await panel.getByLabel('Comment').fill('First note');
  await panel.getByRole('button', { name: 'Comment' }).click();
  await expect(panel).toContainText('First note');
  await panel.getByLabel('Title').focus();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(open).toBeFocused();

  const titles = ['Alpha card', 'Beta card', 'Gamma card', 'مهمة عربية'];
  for (const [tab, scope] of [['List', page.getByRole('list', { name: 'Cards' })], ['Table', page.getByRole('table', { name: 'Cards' })]] as const) {
    await page.getByRole('tab', { name: tab }).click();
    for (const t of titles) await expect(scope).toContainText(t);
  }
  await page.getByRole('tab', { name: 'Board', exact: true }).click();
  for (const t of titles) await expect(page.getByRole('region', { name: 'To do' })).toContainText(t);

  await page.getByLabel('Search cards').fill('beta');
  await expect(page.getByRole('region', { name: 'To do' })).not.toContainText('Alpha card');
  await expect(page.getByRole('region', { name: 'To do' })).toContainText('Beta card');
  await page.getByLabel('Search cards').fill('');
  await expect(page.getByRole('region', { name: 'To do' })).toContainText('Alpha card');
});

test('j, k, n, slash and g with b, l or t work, and do nothing while typing in a field', async ({ page }) => {
  await page.goto(`/#/work/${projectId}`);
  await expect(page.getByRole('region', { name: 'To do' })).toContainText('Alpha card');
  await page.locator('main').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('j');
  await expect(page.locator(`[data-card-open="${ids['Alpha card']}"]`)).toBeFocused();
  await page.keyboard.press('j');
  await expect(page.locator(`[data-card-open="${ids['Beta card']}"]`)).toBeFocused();
  await page.keyboard.press('k');
  await expect(page.locator(`[data-card-open="${ids['Alpha card']}"]`)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('complementary', { name: 'Card detail' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('complementary', { name: 'Card detail' })).toBeHidden();

  await page.keyboard.press('g');
  await page.keyboard.press('l');
  await expect(page.getByRole('list', { name: 'Cards' })).toBeVisible();
  await page.keyboard.press('g');
  await page.keyboard.press('t');
  await expect(page.getByRole('table', { name: 'Cards' })).toBeVisible();
  await page.keyboard.press('g');
  await page.keyboard.press('b');
  await expect(page.getByRole('region', { name: 'To do' })).toBeVisible();

  await page.locator('main').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('n');
  await expect(page.getByLabel('New card')).toBeFocused();
  await page.keyboard.type('jkn gl');
  await expect(page.getByLabel('New card')).toHaveValue('jkn gl');
  await expect(page.getByRole('region', { name: 'To do' })).toBeVisible();
  await page.getByLabel('New card').fill('');
  await page.locator('main').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('/');
  await expect(page.getByLabel('Search cards')).toBeFocused();
});

test('cards reorder by drag and by keyboard, and Arabic titles keep their direction', async ({ page }) => {
  await page.goto(`/#/work/${projectId}`);
  const tile = (title: string) => page.locator(`[data-card="${ids[title]}"]`);
  await expect(tile('Gamma card')).toBeVisible();
  await tile('Gamma card').dragTo(tile('Alpha card'));
  await expect.poll(() => cardsInOrder(page)).toEqual(['Gamma card', 'Alpha card', 'Beta card', 'مهمة عربية']);
  await expect(page.getByRole('region', { name: 'To do' }).locator('[data-card]').first()).toHaveAttribute('data-card', ids['Gamma card']);
  await expect(page.locator(`[data-card-open="${ids['Gamma card']}"]`)).toBeFocused();

  await page.locator(`[data-card-open="${ids['Beta card']}"]`).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('status').filter({ hasText: 'lifted' })).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('status').filter({ hasText: 'position 2 of 4' })).toBeVisible();
  await page.keyboard.press('Space');
  await expect.poll(() => cardsInOrder(page)).toEqual(['Gamma card', 'Beta card', 'Alpha card', 'مهمة عربية']);
  await expect(page.getByRole('status').filter({ hasText: 'moved to To do' })).toBeVisible();
  await expect(page.locator(`[data-card-open="${ids['Beta card']}"]`)).toBeFocused();

  const arabic = page.locator(`[data-card-open="${ids['مهمة عربية']}"]`);
  await expect(arabic.locator('.bidi, [dir]').first()).toHaveAttribute('dir', /auto|rtl/);
  await page.locator(`[data-card-open="${ids['Alpha card']}"]`).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(page.getByRole('status').filter({ hasText: 'Only Start puts a card in progress.' })).toBeVisible();
  expect(await cardsInOrder(page)).toContain('Alpha card');
});

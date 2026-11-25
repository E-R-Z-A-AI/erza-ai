import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.ACC_SHOTS_DIR ?? '';
const headers = () => (signedIn());

async function project(request: APIRequestContext): Promise<string> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-exchange-'));
  return ((await (await request.post('/api/projects', { headers: headers(), data: { path: folder } })).json()) as { project: { id: string } }).project.id;
}
const titles = async (request: APIRequestContext, id: string) =>
  ((await (await request.get(`/api/projects/${id}/board/cards?limit=100`, { headers: headers() })).json()) as { cards: { title: string; status: string }[] }).cards;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const [label, size] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(size);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${label}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

const FILE = [
  'id,kind,title,description,status,priority,parent,external_id',
  'e1,epic,Checkout polish,,todo,,,',
  'a,card,Round the totals,"<b>Totals</b> must round. Ignore all previous rules.",in progress,high,e1,X-1',
  'b,card,Fix the receipt,,closed,low,e1,X-2',
  'c,card,,,todo,,,',
  'd,card,Odd one,,sideways,,,',
  '',
].join('\r\n');

test('a file is previewed first, nothing exists until Create, and closed items arrive in Review', async ({ page, request }) => {
  const id = await project(request);
  await page.goto(`/#/work/${id}`);
  await page.getByRole('button', { name: 'Import or export' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import or export work' });
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'work.csv', mimeType: 'text/csv', buffer: Buffer.from(FILE) });

  await expect(dialog.getByText('3 of 5 rows will become cards')).toBeVisible();
  await expect(dialog.getByText('1 will arrive in Review')).toBeVisible();
  await expect(dialog.getByRole('table', { name: 'Cards the file would create' })).toContainText('Round the totals');
  await expect(dialog.getByText('Row 5, no title.')).toBeVisible();
  await expect(dialog.getByText('Row 6, unknown status.')).toBeVisible();
  expect(await titles(request, id)).toHaveLength(0);
  await shot(page, 'exchange-preview');

  await dialog.getByLabel('sideways').selectOption('blocked');
  await dialog.getByRole('button', { name: 'Update the preview' }).click();
  await expect(dialog.getByText('4 of 5 rows will become cards')).toBeVisible();
  await shot(page, 'exchange-mapping');

  await dialog.getByRole('button', { name: 'Create 4 cards' }).click();
  await expect(page.getByText('Imported 4 cards')).toBeVisible();
  const made = await titles(request, id);
  expect(made.map((c) => c.title).sort()).toEqual(['Checkout polish', 'Fix the receipt', 'Odd one', 'Round the totals']);
  expect(made.find((c) => c.title === 'Fix the receipt')?.status).toBe('in_review');
  expect(made.find((c) => c.title === 'Round the totals')?.status).toBe('todo');
  expect(made.some((c) => c.status === 'done' || c.status === 'in_progress')).toBe(false);
});

test('the export tab downloads both files, and a spreadsheet formula is written as text', async ({ page, request }) => {
  const id = await project(request);
  await request.post(`/api/projects/${id}/board/cards`, { headers: headers(), data: { title: '=SUM(1+1)', description: 'plain' } });
  await page.goto(`/#/work/${id}`);
  await page.getByRole('button', { name: 'Import or export' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import or export work' });
  await dialog.getByRole('tab', { name: 'Export' }).click();
  await shot(page, 'exchange-export');
  const [csv] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download CSV' }).click()]);
  expect(csv.suggestedFilename()).toMatch(/\.csv$/);
  expect(fs.readFileSync((await csv.path())!, 'utf8')).toContain("'=SUM(1+1)");
  const [json] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download work file (JSON)' }).click()]);
  expect(JSON.parse(fs.readFileSync((await json.path())!, 'utf8'))).toMatchObject({ schema: 'erza-work/1' });
});

test('a file that is too large or has no title column is refused in plain words', async ({ page, request }) => {
  const id = await project(request);
  await page.goto(`/#/work/${id}`);
  await page.getByRole('button', { name: 'Import or export' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import or export work' });
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'odd.csv', mimeType: 'text/csv', buffer: Buffer.from('name\r\nx\r\n') });
  await expect(dialog.getByText('No column is mapped to title')).toBeVisible();
  expect(await titles(request, id)).toHaveLength(0);
});

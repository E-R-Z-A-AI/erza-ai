import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { signedIn } from './token.ts';

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };
const headers = () => (signedIn());

test.describe.configure({ mode: 'serial' });
test.afterEach(async ({ request }) => { await request.delete('/api/routing/policy/settings', { headers: headers() }); });

test('the routing settings cannot set a cell below its floor, confirm before loosening a shipped rule, and test a request without starting one', async ({ page, request }) => {
  const made = await request.post('/api/projects', { headers: headers(), data: { path: fixtures().rich } });
  const projectId = ((await made.json()) as { project: { id: string } }).project.id;
  await page.goto('/#/models//routing');
  const panel = page.getByRole('region', { name: 'Routing', exact: true });
  await expect(panel).toBeVisible();

  const cell = panel.getByLabel('change size S');
  await expect(cell.locator('option')).toHaveText(['standard', 'strong', 'frontier']);
  await cell.selectOption('strong');
  await expect(cell).toHaveValue('strong');

  await panel.getByRole('checkbox', { name: 'done-gate' }).click();
  await expect(panel.getByText('This loosens a shipped rule', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Loosen anyway' }).click();
  await expect(panel.getByRole('checkbox', { name: 'done-gate' })).not.toBeChecked();

  const before = ((await (await request.get(`/api/sessions?projectId=${projectId}`, { headers: headers() })).json()) as { sessions: unknown[] }).sessions.length;
  const test = page.getByRole('region', { name: 'Test a request' });
  await test.getByLabel('Request to test').fill('how does the rounding helper work?');
  await test.getByRole('button', { name: 'Test' }).click();
  await expect(test.getByRole('status')).toContainText(/Auto: |found no agent/);
  const after = ((await (await request.get(`/api/sessions?projectId=${projectId}`, { headers: headers() })).json()) as { sessions: unknown[] }).sessions.length;
  expect(after).toBe(before);
});

test('the routing screens have no horizontal scroll at 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/models//routing');
  await expect(page.getByRole('region', { name: 'Routing', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('a persona is set to ERZA picks with a minimum tier, and the choice is kept', async ({ page, request }) => {
  const body = {
    identity: { name: 'Route Me', symbol: null, purpose: 'Tries routing.' },
    personality: { traits: { picks: ['careful'], other: [] }, thinking: null, tone: 'plain', language: 'auto', values: { picks: [], other: [] }, pushesBack: { picks: [], other: [] }, freeText: 'Plain.' },
    instructionsFile: null, profileId: 'claude', limits: { denies: [], budgetUsdPerMonth: null, ceiling: null }, next: null,
  };
  const made = await request.post('/api/personas', { headers: headers(), data: body });
  const id = ((await made.json()) as { persona: { id: string } }).persona.id;
  try {
    await page.goto('/#/personas');
    await page.getByRole('article', { name: 'Route Me' }).getByRole('button', { name: /Edit/ }).click();
    const panel = page.getByRole('region', { name: 'Persona routing' });
    await panel.getByLabel('ERZA picks for each piece of work').click();
    await expect(panel.getByLabel('ERZA picks for each piece of work')).toBeChecked();
    await panel.getByLabel('Minimum tier').selectOption('standard');
    await expect.poll(async () => {
      const saved = await (await request.get(`/api/routing/policy?personaId=${id}`, { headers: headers() })).json() as { file: { personas: Record<string, { executors?: { mode: string; minTier?: string } }> } };
      return saved.file.personas[id]?.executors;
    }).toMatchObject({ mode: 'routed', minTier: 'standard' });
  } finally {
    await request.delete(`/api/personas/${id}`, { headers: headers() });
    await request.delete(`/api/routing/policy/personas/${id}`, { headers: headers() });
  }
});

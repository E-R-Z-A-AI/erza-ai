import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { PersonasResponse } from '../../contracts/api.ts';
import { signedIn } from './token.ts';

test.describe.configure({ mode: 'serial' });

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string; plain: string };
const SHOTS = process.env.ACC_SHOTS_DIR;
const call = async (page: Page, method: string, url: string, data?: unknown) =>
  (await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) })).json().catch(() => ({})) as Promise<Record<string, any>>;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };

let a = '';
let b = '';
let personaId = '';

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  a = (await call(page, 'POST', '/api/projects', { path: fixtures().rich })).project.id as string;
  b = (await call(page, 'POST', '/api/projects', { path: fixtures().plain })).project.id as string;
  personaId = (await call(page, 'POST', '/api/personas', { name: 'Scoped reviewer', instructions: 'Review only.', profileId: 'claude', denies: [] })).persona.id as string;
  await page.close();
});
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await call(page, 'DELETE', `/api/personas/${personaId}`);
  await page.close();
});

test('limiting a persona to project A hides it in B; extra instructions are set and reset in A', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(`/#/personas/${a}`);
  await page.getByRole('button', { name: 'Edit Scoped reviewer' }).click();
  const where = page.getByRole('region', { name: 'Where it works' });
  await expect(where.getByRole('radio', { name: 'Every project' })).toBeChecked();
  await where.getByRole('radio', { name: 'Chosen projects' }).check();
  await where.getByRole('checkbox', { name: 'checkout-service' }).check();
  await where.getByRole('button', { name: 'Save where it works' }).click();

  await expect.poll(async () => ((await call(page, 'GET', `/api/personas?project=${a}`)) as unknown as PersonasResponse).personas.some((p) => p.id === personaId)).toBe(true);
  expect(((await call(page, 'GET', `/api/personas?project=${b}`)) as unknown as PersonasResponse).personas.some((p) => p.id === personaId)).toBe(false);

  const here = page.getByRole('region', { name: 'In checkout-service' });
  await expect(here).toBeVisible();
  await here.getByRole('textbox', { name: 'Extra instructions here' }).fill('Keep answers under five lines.');
  await here.getByRole('button', { name: 'Save for this project' }).click();
  await expect(here.getByRole('button', { name: 'Reset to the same as everywhere' })).toBeVisible();
  await shot(page, 'persona-in-project');

  await page.goto(`/#/project-settings/${a}`);
  const tuned = page.getByRole('listitem').filter({ hasText: 'Scoped reviewer tuned here' });
  await expect(tuned).toContainText('Set for this project');
  await expect(tuned).toContainText('extra instructions');
  await shot(page, 'project-settings-persona');
  await tuned.getByRole('button', { name: /^Reset/ }).click();
  await expect(tuned).toHaveCount(0);
});

test('a persona card says where it works', async ({ page }) => {
  await page.goto('/#/personas');
  await expect(page.getByRole('article', { name: 'Scoped reviewer' })).toContainText('Works in 1 project');
});

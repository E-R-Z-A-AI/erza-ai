import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { signedIn } from './token.ts';

const headers = () => (signedIn());
const plain = () => (JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { plain: string }).plain;
type Json = Record<string, any>;

test('the schedule form has an off-by-default switch for letting ERZA pick the model, says it needs a new passed run, and saves the choice', async ({ page }) => {
  await page.request.post('/api/projects', { headers: headers(), data: { path: plain() } });
  const sent: Json[] = [];
  await page.route('**/api/schedules', (route) => { if (route.request().method() === 'POST') sent.push(route.request().postDataJSON()); return route.continue(); });
  await page.goto('/#/schedules');
  await page.getByRole('button', { name: 'New schedule' }).click();
  const form = page.getByRole('region', { name: 'New schedule' });
  const auto = form.getByRole('switch', { name: /Let ERZA pick the model for each run/ });
  await expect(auto).not.toBeChecked();
  await expect(form).toContainText('Turning it on needs a new passed manual run first.');

  await form.getByLabel('Title').fill('Auto model brief');
  await form.getByLabel('Prompt').fill('Write me a brief.');
  await auto.check();
  await form.getByRole('button', { name: 'Create schedule' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ title: 'Auto model brief', executor: 'auto-model' });
  await expect.poll(async () => ((await (await page.request.get('/api/schedules', { headers: headers() })).json()) as Json).schedules.find((s: Json) => s.title === 'Auto model brief')?.executor).toBe('auto-model');
});

test('the schedule form marks runtimes that are not installed and sends every-few-minutes to the project Triggers settings', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const health = (await (await page.request.get('/api/health', { headers: headers() })).json()) as Json;
  const missing = health.providers.filter((p: Json) => !p.tool.found).map((p: Json) => p.name as string);
  await page.request.post('/api/projects', { headers: headers(), data: { path: plain() } });
  await page.goto('/#/schedules');
  await page.getByRole('button', { name: 'New schedule' }).click();
  const form = page.getByRole('region', { name: 'New schedule' });
  const runtimes = form.getByRole('radiogroup', { name: 'Agent' });
  for (const name of missing) await expect(runtimes.getByRole('radio', { name: new RegExp(`${name}.*Not installed`) })).toBeVisible();
  if (missing.length === health.providers.length) await expect(form).toContainText('None of these is installed on this computer');

  await form.getByRole('radio', { name: 'Every few minutes' }).click();
  const off = form.getByRole('status').filter({ hasText: 'Off in this project' });
  await expect(off).toBeVisible();
  await expect(off.getByRole('link', { name: "this project's settings, under Triggers" })).toHaveAttribute('href', /^#\/project-settings\/.+/);
  await expect(form).not.toContainText('ACC_');
});

import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { unregisterUnder } from './project.ts';
import { signedIn } from './token.ts';

// Going back to a restore point, in the browser against the real bridge. The runtime cannot start (see
// playwright.config.ts), but the turn takes its restore point before the runtime is asked, which is all this needs.
const folder = path.join(import.meta.dirname, '..', '..', '.acc-test', `restore-${process.env.ACC_E2E_RUN}`);
const file = (name: string) => path.join(folder, name);

test.afterAll(async ({ request }) => {
  await unregisterUnder(request, folder);
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

async function call(page: Page, method: 'GET' | 'POST', url: string, data?: unknown): Promise<Record<string, any>> {
  const r = await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) });
  return (await r.json()) as Record<string, any>;
}

test('changes made after a restore point are seen and put back, the person choosing to include their own', async ({ page }) => {
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file('notes.md'), '# Notes\n\nfirst version\n');
  fs.writeFileSync(file('draft.md'), 'a draft\n');
  const projectId = (await call(page, 'POST', '/api/projects', { path: folder })).project.id as string;
  const sessionId = (await call(page, 'POST', '/api/sessions', { projectId, provider: 'claude', prompt: 'Tidy the notes' })).session.id as string;
  await expect.poll(async () => (await call(page, 'GET', `/api/sessions/${sessionId}`)).session.status, { timeout: 60_000 }).toBe('failed');

  fs.writeFileSync(file('notes.md'), '# Notes\n\nrewritten\n');
  fs.rmSync(file('draft.md'));
  fs.writeFileSync(file('new.md'), 'new\n');

  await page.goto(`/#/artifacts/${projectId}`);
  await page.getByRole('tab', { name: 'Restore points' }).click();
  const points = page.getByRole('region', { name: 'Restore points' });
  await expect(points.getByText('Before turn 1 of Tidy the notes')).toBeVisible();
  await expect(points.getByText(/3 files changed since/)).toBeVisible();
  await expect(points.getByText(/not what a command changed elsewhere on this computer/)).toBeVisible();
  await points.getByRole('button', { name: 'See what changed' }).click();
  await expect(points.getByText('Yours, or ERZA cannot tell who changed them: 3')).toBeVisible();
  await points.getByText('notes.md', { exact: true }).click();
  await expect(points.getByText('+rewritten')).toBeVisible();

  await points.getByRole('button', { name: 'Go back to this point' }).click();
  await expect(points.getByRole('button', { name: 'Put back 0 files' })).toBeDisabled();
  await points.getByLabel('Put these back too').check();
  await points.getByRole('button', { name: 'Put back 3 files' }).click();
  await expect(points.getByText(/3 files put back as they were/)).toBeVisible();
  expect(fs.readFileSync(file('notes.md'), 'utf8')).toBe('# Notes\n\nfirst version\n');
  expect(fs.readFileSync(file('draft.md'), 'utf8')).toBe('a draft\n');
  expect(fs.existsSync(file('new.md'))).toBe(false);
  await expect(points.getByText('Before going back')).toBeVisible();
});

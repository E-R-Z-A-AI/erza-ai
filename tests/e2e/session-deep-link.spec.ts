import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { signedIn } from './token.ts';

const plain = () => (JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { plain: string }).plain;
type Json = Record<string, any>;

test('a #/sessions/<project>/<session> link opens that session, not the newest', async ({ page }) => {
  const headers = signedIn();
  const projectId = ((await (await page.request.post('/api/projects', { headers, data: { path: plain() } })).json()) as Json).project.id as string;
  const ids: string[] = [];
  for (const prompt of ['Deep link first question', 'Deep link second question']) {
    const id = ((await (await page.request.post('/api/sessions', { headers, data: { projectId, provider: 'claude', prompt } })).json()) as Json).session.id as string;
    await expect.poll(async () => ((await (await page.request.get(`/api/sessions/${id}`, { headers })).json()) as Json).session.status, { timeout: 30_000 }).toBe('failed');
    ids.push(id);
  }
  const session = page.getByRole('region', { name: 'Chat', exact: true });
  await page.goto(`/#/sessions/${projectId}/${ids[0]}`);
  await expect(session).toContainText('Deep link first question');
  await expect(session).not.toContainText('Deep link second question');
  await page.goto(`/#/sessions/${projectId}/${ids[1]}`);
  await expect(session).toContainText('Deep link second question');
});

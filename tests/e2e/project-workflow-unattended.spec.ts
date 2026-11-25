import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { INBOX_KINDS } from '../../contracts/inbox.ts';
import { loopProject } from './loop-support.ts';
import { unregisterUnder } from './project.ts';
import { signedIn } from './token.ts';

test('switching "requests may wait for me" on in Project settings, then answering a waiting request from the Inbox', async ({ page, request }) => {
  const { id, dir } = await loopProject(page, 'unattended');
  await page.goto(`/#/project-settings/${id}`);
  const section = page.getByRole('region', { name: 'Requests in unattended runs' });
  const box = section.getByRole('checkbox', { name: /Requests may wait for me/ });
  await expect(box).not.toBeChecked();
  await box.click();
  await expect(section.getByText('Let requests wait for you in this project?')).toBeVisible();
  await section.getByRole('button', { name: 'Keep off' }).click();
  await expect(box).not.toBeChecked();
  await box.click();
  await section.getByRole('button', { name: 'Turn on' }).click();
  await expect(box).toBeChecked();
  const read = async () => ((await (await page.request.get('/api/projects', { headers: signedIn() })).json()) as { projects: { id: string; unattendedWait?: boolean }[] }).projects.find((p) => p.id === id)!;
  expect((await read()).unattendedWait).toBe(true);

  const sent: string[] = [];
  const path = '/api/sessions/s-wait/approvals/a1';
  const ask = {
    id: 'approval:s-wait:a1', kind: 'approval', projectId: id, projectName: 'loop', title: 'Spec S-002: Workflow step build', detail: 'The agent wants to edit notes.md', since: new Date().toISOString(), tone: 'warn',
    open: { label: 'Open chat', view: 'sessions', projectId: id, sessionId: 's-wait' },
    action: { label: 'Allow', done: 'Allowed', method: 'POST', path, body: { decision: 'allow' }, confirm: true },
    dismiss: { label: 'Deny', done: 'Denied', method: 'POST', path, body: { decision: 'deny' } },
  };
  await page.route('**/api/inbox', (route) => route.fulfill({ json: { items: [ask], counts: Object.fromEntries(INBOX_KINDS.map((k) => [k, k === 'approval' ? 1 : 0])), total: 1, unavailable: [] } }));
  await page.route(`**${path}`, (route) => { sent.push(route.request().postData() ?? ''); return route.fulfill({ json: { ok: true } }); });
  await page.goto('/#/inbox');
  const row = page.getByRole('listitem').filter({ hasText: 'Spec S-002' });
  await row.getByRole('button', { name: /^Allow/ }).click();
  await row.getByRole('button', { name: /^Confirm: Allow/ }).click();
  await expect.poll(() => sent.length, { timeout: 15_000 }).toBe(1);

  await page.goto(`/#/project-settings/${id}`);
  await page.getByRole('region', { name: 'Requests in unattended runs' }).getByRole('checkbox', { name: /Requests may wait for me/ }).click();
  await expect.poll(async () => (await read()).unattendedWait).toBeUndefined();
  fs.rmSync(dir, { recursive: true, force: true });
  await unregisterUnder(request, dir);
});

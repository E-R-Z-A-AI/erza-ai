import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { LIBRARY } from '../../playwright.config.ts';
import { unregisterUnder } from './project.ts';
import { signedIn } from './token.ts';

// Two skills picked as ordered steps, reordered by keyboard, saved under a name and sent to the scripted ACP agent,
// which opens one skill's file and never the other's, so the session shows one step opened and one skipped.
const folder = path.join(import.meta.dirname, '..', '..', '.acc-test', `skill-sets-${process.env.ACC_E2E_RUN}`);
const AGENT = path.join(import.meta.dirname, '..', 'support', 'fake-acp-agent.mjs');
const SET = 'ملخص ثم report';

// The agent the session started can still hold the folder for a moment on Windows; rmSync retries EPERM and EBUSY.
const clear = () => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
test.afterAll(async ({ request }) => {
  await unregisterUnder(request, folder);
  clear();
});

async function call(page: Page, method: 'GET' | 'POST' | 'PUT', url: string, data?: unknown): Promise<Record<string, any>> {
  const r = await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) });
  return (await r.json()) as Record<string, any>;
}

test('two skills become ordered steps, are reordered by keyboard, saved, and the session shows the skipped step', async ({ page }) => {
  clear();
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, '.acp-scripts.json'), JSON.stringify({ 'Summarise the vendor meeting': { [`?${path.join(LIBRARY, 'skills', 'meeting-notes', 'SKILL.md')}`]: null } }));
  const projectId = (await call(page, 'POST', '/api/projects', { path: folder })).project.id as string;
  const library = (await call(page, 'GET', '/api/skills?limit=50')).skills as { id: string; name: string }[];
  for (const s of library) await call(page, 'PUT', `/api/projects/${projectId}/skills/${encodeURIComponent(s.id)}`, { enabled: true });
  const profileId = (await call(page, 'POST', '/api/agents/profiles', { label: 'Scripted agent', runtime: 'acp', command: process.execPath, args: [AGENT], description: '', envNames: [] })).definition.id as string;
  await page.addInitScript((agent) => sessionStorage.setItem('acc-draft:chat-agent', agent), JSON.stringify({ provider: 'acp', mode: 'default', profileId }));

  await page.goto(`/#/sessions/${projectId}`);
  const chat = page.getByRole('region', { name: 'New chat' });
  await chat.getByPlaceholder('Describe a task or ask a question').fill('Summarise the vendor meeting');
  await chat.getByRole('button', { name: 'Options' }).click();
  const picker = chat.getByRole('group', { name: 'Skills for this chat' });
  const box = (name: string) => picker.getByRole('checkbox', { name: new RegExp(name) });
  await expect(box('report-writer')).toBeChecked();
  // Every enabled skill is the project default, not a set: no steps until the person picks.
  await expect(picker.getByRole('region', { name: 'Steps, in order' })).toHaveCount(0);
  await box('report-writer').uncheck();
  await box('meeting-notes').uncheck();
  await box('meeting-notes').check();
  await expect(picker.getByRole('region', { name: 'Steps, in order' })).toHaveCount(0);
  await box('report-writer').check();

  const steps = picker.getByRole('region', { name: 'Steps, in order' });
  const items = steps.getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(steps).toContainText('so the order is yours');
  await expect(items.nth(0)).toContainText('meeting-notes');
  await expect(items.nth(0)).toContainText('keeps its place');

  await steps.getByRole('button', { name: 'Move report-writer earlier' }).focus();
  await page.keyboard.press('Enter');
  await expect(items.nth(0)).toContainText('report-writer');
  await expect(items.nth(1)).toContainText('meeting-notes');
  await expect(steps.getByText('report-writer is now step 1 of 2.')).toBeAttached();

  await steps.getByLabel('Name for this set').fill(SET);
  await steps.getByRole('button', { name: 'Save this set' }).click();
  await expect(picker.getByRole('button', { name: `Use the saved set ${SET}, 2 steps` })).toBeVisible();
  await expect(steps.getByRole('button', { name: 'Saved' })).toBeDisabled();

  await page.keyboard.press('Escape');
  const sent = page.waitForRequest((r) => r.url().endsWith('/api/sessions') && r.method() === 'POST');
  await chat.getByRole('button', { name: 'Send' }).click();
  const ids = Object.fromEntries(library.map((s) => [s.name, s.id]));
  expect((await sent).postDataJSON()).toMatchObject({ skills: [ids['report-writer'], ids['meeting-notes']], skillSet: { name: SET } });

  const session = page.getByRole('region', { name: 'Chat', exact: true });
  await expect(session.getByText(/Done|Wrote/).first()).toBeVisible({ timeout: 60_000 });
  await session.getByRole('button', { name: 'Details' }).click();
  const details = page.getByRole('complementary', { name: 'Chat details' });
  await details.getByRole('tab', { name: 'Skills and tools' }).click();
  await expect(details).toContainText(`Given as the saved set ${SET}, in this order.`);
  await expect(details).toContainText('One step was skipped: the agent never opened its skill.');
  const shown = details.getByRole('list', { name: 'Steps' }).getByRole('listitem');
  await expect(shown.nth(0)).toContainText('report-writer');
  await expect(shown.nth(0)).toContainText('Skipped');
  await expect(shown.nth(1)).toContainText('meeting-notes');
  await expect(shown.nth(1)).toContainText('Opened');
});

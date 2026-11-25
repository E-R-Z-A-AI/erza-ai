import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { signedIn } from './token.ts';

// Starting cards from the board: the waiting guard, the uncommitted-changes choice, and Start all ready with its cap, each card in its own copy on its own branch.
// The agent is the scripted ACP stand-in, so no model runs.
const AGENT = path.join(import.meta.dirname, '..', 'support', 'fake-acp-agent.mjs');
const headers = () => (signedIn());
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

test('a waiting card asks before it starts, and Start all ready starts three cards on their own branches', async ({ page, request }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-board-start-'));
  git(folder, 'init', '-q');
  git(folder, 'config', 'user.email', 'e2e@example.invalid');
  git(folder, 'config', 'user.name', 'e2e');
  fs.writeFileSync(path.join(folder, 'README.md'), '# fixture\n');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-qm', 'fixture');
  const projectId = ((await (await request.post('/api/projects', { headers: headers(), data: { path: folder } })).json()) as { project: { id: string } }).project.id;
  const profileId = ((await (await request.post('/api/agents/profiles', { headers: headers(), data: { label: 'Scripted agent', runtime: 'acp', command: process.execPath, args: [AGENT], description: '', envNames: [] } })).json()) as { definition: { id: string } }).definition.id;
  const make = async (title: string, extra: Record<string, unknown> = {}) => ((await (await request.post(`/api/projects/${projectId}/board/cards`, { headers: headers(), data: { title, assignee: { kind: 'agent', profileId }, ...extra } })).json()) as { card: { id: string } }).card.id;
  const first = await make('First job');
  const second = await make('Second job', { blockedBy: [first] });
  const third = await make('Third job');
  const fourth = await make('Fourth job');
  const fifth = await make('Fifth job');
  const card = async (id: string, tries = 3): Promise<{ card: { status: string; links: { branch: string | null } }; activity: { data: Record<string, unknown> }[] }> => {
    try { return await (await request.get(`/api/projects/${projectId}/board/cards/${id}`, { headers: headers() })).json(); } catch (e) { if (tries <= 1) throw e; return card(id, tries - 1); }
  };

  await page.goto(`/#/work/${projectId}`);
  const tile = (id: string) => page.locator(`[data-card="${id}"]`);
  await expect(tile(second)).toBeVisible();

  await tile(second).getByRole('button', { name: /^Start with/ }).click();
  const waiting = page.getByText(/Waiting for \w+-1\. Start anyway\?/);
  await expect(waiting).toBeVisible();
  expect((await card(second)).card.status).toBe('todo');
  const dialog = page.getByRole('dialog', { name: 'This card is waiting' });
  expect(await dialog.evaluate((d) => d.matches(':modal'))).toBe(true);
  const box = (await dialog.boundingBox())!;
  const view = page.viewportSize()!;
  expect(Math.abs(box.x + box.width / 2 - view.width / 2)).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - view.height / 2)).toBeLessThan(2);
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement?.closest('dialog') != null)).toBe(true); }
  await page.getByRole('button', { name: 'Not yet' }).click();
  await expect(waiting).toBeHidden();

  fs.writeFileSync(path.join(folder, 'README.md'), '# fixture, edited\n');
  await page.getByRole('button', { name: 'Start all ready (3)' }).click();
  await expect(page.getByText("1 change in your project folder is not committed; the agent's copy will not have it", { exact: false })).toBeVisible();
  expect((await card(first)).card.status).toBe('todo');
  await page.getByRole('button', { name: 'Include my uncommitted changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Started 3 of 4' })).toContainText('Only 3 start at once', { timeout: 60_000 });
  for (const id of [first, third, fourth]) {
    const c = (await card(id)).card;
    expect(['in_progress', 'in_review']).toContain(c.status);
    expect(c.links.branch).toMatch(/^card\/\w+-\d+-\w+-job$/);
  }
  expect((await card(fifth)).card.status).toBe('todo');
  expect((await card(second)).card.status).toBe('todo');
  const branches = execFileSync('git', ['branch', '--list', 'card/*', '--format=%(refname:short)'], { cwd: folder, encoding: 'utf8' }).split('\n').filter(Boolean);
  expect(branches).toHaveLength(3);

  await tile(second).getByRole('button', { name: /^Start with/ }).click();
  await page.getByRole('button', { name: 'Start anyway' }).click();
  await page.getByRole('button', { name: 'Start without them' }).click();
  await expect.poll(async () => (await card(second)).card.status).not.toBe('todo');
  expect((await card(second)).activity.some((a) => a.data.anyway === true)).toBe(true);
});

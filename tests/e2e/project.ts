import fs from 'node:fs';
import path from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import { signedIn } from './token.ts';

const exactly = (name: string) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`);

// Switches project the way a person does: open the rail's picker, type the name, choose it.
export async function pickProject(page: Page, name: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('combobox', { name: 'Find a project' }).fill(name);
  await page.getByRole('listbox', { name: 'Project' }).getByRole('option', { name: exactly(name) }).click();
}

// Every project the picker offers, by the name it shows.
export async function listedProjects(page: Page): Promise<string[]> {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Project', exact: true }).click();
  const names = await page.getByRole('listbox', { name: 'Project' }).getByRole('option').allTextContents();
  await page.keyboard.press('Escape');
  return names;
}

// A spec that deletes its folder unregisters what it added first, or later specs meet a project whose folder is gone.
export async function unregisterUnder(request: APIRequestContext, dir: string): Promise<void> {
  const headers = signedIn();
  const root = fs.existsSync(dir) ? fs.realpathSync.native(dir) : path.resolve(dir);
  const { projects } = (await (await request.get('/api/projects', { headers })).json()) as { projects: { id: string; path: string }[] };
  for (const p of projects.filter((q) => path.resolve(q.path).startsWith(root))) await request.delete(`/api/projects/${p.id}`, { headers });
}

// The agent, its permissions and the effort live under Options; opened once, they stay open.
export async function openOptions(page: Page): Promise<void> {
  const chat = page.getByRole('region', { name: 'New chat' });
  if (await page.getByRole('dialog', { name: 'Options', exact: true }).isVisible()) return;
  await chat.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('dialog', { name: 'Options', exact: true }).waitFor();
}

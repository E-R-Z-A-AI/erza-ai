import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { signedIn } from './token.ts';

// The server routes of spec 47 §2.5 are answered here, so this runs before they land.
export async function loopProject(page: Page, tag: string): Promise<{ id: string; dir: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `erza-loop-${tag}-`));
  await page.goto('/#/home');
  const made = await page.request.post('/api/projects', { data: { path: dir }, headers: signedIn() });
  await page.reload();
  return { id: ((await made.json()) as { project: { id: string } }).project.id, dir };
}

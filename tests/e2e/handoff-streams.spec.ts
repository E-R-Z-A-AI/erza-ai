import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { KIT_TASK_DONE } from '../../contracts/board.ts';
import { contract, git, handoff, harnessRepo } from '../support/fixture.ts';
import { signedIn } from './token.ts';

test('the Handoffs tab says a stream looks finished, closes it, and keeps what was closed in view', async ({ page, request }) => {
  const root = harnessRepo('e2e-streams', 'ledger-service');
  contract(root, 'S-001-checkout/T-001-cart', { id: 'T-001', scope: 'S-001', title: 'Cart', state: KIT_TASK_DONE });
  handoff(root, 'checkout', { status: 'open', owner: 'sara', paths: '[src/app/**]', next: 'finish S-001/T-001', updated: '2026-01-01' });
  handoff(root, 'docs-guide', { status: 'open', owner: 'omar', paths: '[docs/**]', next: 'write the guide', updated: '2026-01-01' });
  handoff(root, 'old-export', { status: 'open', owner: 'omar', paths: '[src/export/**]', next: 'export', updated: '2026-01-01' });
  git(root, 'add', '-A');
  git(root, 'commit', '--no-verify', '-qm', 'streams');
  fs.writeFileSync(path.join(root, 'src/app/main.py'), 'print("tax")\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--no-verify', '-qm', 'Cart uses the new table');
  git(root, 'rm', '-q', '.agents/handoff/old-export.md');
  git(root, 'commit', '--no-verify', '-qm', 'Retire the export stream');

  const made = await request.post('/api/projects', { headers: signedIn(), data: { path: root } });
  const id = ((await made.json()) as { project: { id: string } }).project.id;
  await page.goto(`/#/harness/${id}/handoffs`);

  await expect(page.getByText('Looks finished: T-001 is accepted, 2 commits since.')).toBeVisible();
  await expect(page.getByText('Looks finished')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Closed recently' })).toBeVisible();
  await expect(page.getByText('Retire the export stream')).toBeVisible();

  await page.getByRole('button', { name: 'Stream checkout' }).click();
  const panel = page.getByRole('complementary', { name: 'Stream checkout' });
  await expect(panel).toContainText('Cart uses the new table');
  await panel.getByRole('button', { name: 'Update or close in a chat' }).click();
  await expect(page.getByPlaceholder('Describe a task or ask a question')).toHaveValue(/handoff stream checkout[\s\S]*Looks finished/);
  await page.goto(`/#/harness/${id}/handoffs/checkout`);

  await page.getByRole('complementary', { name: 'Stream checkout' }).getByRole('button', { name: 'Close this stream…' }).click();
  await page.getByRole('button', { name: 'Close the stream' }).click();
  await expect(page.getByText('The deletion is not committed yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stream checkout' })).toHaveCount(0);
  await expect(page.getByText('Deleted in the last')).toBeVisible();

  await page.getByRole('button', { name: 'Stream docs-guide' }).click();
  await page.getByRole('complementary', { name: 'Stream docs-guide' }).getByRole('button', { name: 'Close this stream…' }).click();
  await page.getByRole('button', { name: 'Close the stream' }).click();
  await expect(page.getByText(/No open stream\. Closed recently: .*checkout/)).toBeVisible();
  await expect(page.getByText(/No open stream\. Closed recently: .*docs-guide/)).toBeVisible();
});

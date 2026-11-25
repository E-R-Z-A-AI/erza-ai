import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { BranchChanges, PullResponse } from '../../contracts/changes.ts';
import { signedIn } from './token.ts';

const headers = () => (signedIn());

const DIFF = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1,2 @@\n keep\n+added line\n';
const CHANGES: BranchChanges = {
  branch: 'feature/x', base: 'main', branches: ['feature/x', 'main'], hidden: true, truncated: false, note: null,
  files: [
    { path: 'src/a.ts', added: 1, removed: 0, binary: false, diff: DIFF, truncated: false },
    { path: 'logo.png', added: null, removed: null, binary: true, diff: null, truncated: false },
  ],
};

async function mock(page: Page, pull: PullResponse) {
  await page.route(/\/api\/projects\/[^/]+\/changes\/pull/, (r) => r.fulfill({ json: pull }));
  await page.route(/\/api\/projects\/[^/]+\/changes\?/, (r) => r.fulfill({ json: CHANGES }));
}

async function project(request: import('@playwright/test').APIRequestContext) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-changes-'));
  const made = await request.post('/api/projects', { headers: headers(), data: { path: folder } });
  return ((await made.json()) as { project: { id: string } }).project.id;
}

test('the Changes tab shows files with counts, a diff, binaries without one, and hides secrets', async ({ page, request }) => {
  const id = await project(request);
  await mock(page, { status: 'none', branch: 'feature/x' });
  await page.goto(`/#/artifacts/${id}`);
  await page.getByRole('tab', { name: 'Changes' }).click();
  const view = page.getByRole('region', { name: 'Changes' });
  await expect(view).toContainText('feature/x against main: 2 files');
  await view.locator('summary', { hasText: 'src/a.ts' }).click();
  await expect(view.getByText('+added line')).toBeVisible();
  await view.locator('summary', { hasText: 'logo.png' }).click();
  await expect(view.getByText('A binary file; only text is shown.')).toBeVisible();
  await expect(view).toContainText('Some files are not shown.');
});

test('a card with a branch shows its pull request and its changes', async ({ page, request }) => {
  const id = await project(request);
  const card = await request.post(`/api/projects/${id}/board/cards`, { headers: headers(), data: { title: 'Ship it', links: { files: [], branch: 'feature/x', task: null } } });
  expect(card.status()).toBe(201);
  await mock(page, { status: 'found', branch: 'feature/x', pull: { number: 12, title: 'Add the thing', state: 'open', url: 'https://github.com/o/r/pull/12', checks: { passed: 2, failed: 1, pending: 0 } } });
  await page.goto(`/#/work/${id}`);
  await page.locator('[data-card-open]', { hasText: 'Ship it' }).click();
  const branch = page.getByRole('complementary', { name: 'Card detail' }).getByRole('region', { name: 'Branch' });
  const chip = branch.getByRole('group', { name: 'Pull request' });
  await expect(chip).toContainText('Open');
  await expect(chip.getByRole('link', { name: '#12 Add the thing' })).toHaveAttribute('href', 'https://github.com/o/r/pull/12');
  await expect(chip).toContainText('1 of 3 checks failing');
  await branch.getByText('Changes on this branch').click();
  await expect(branch).toContainText('feature/x against main');
});

test('without gh the card says so plainly', async ({ page, request }) => {
  const id = await project(request);
  await request.post(`/api/projects/${id}/board/cards`, { headers: headers(), data: { title: 'No gh', links: { files: [], branch: 'topic', task: null } } });
  await mock(page, { status: 'unavailable', branch: 'topic', note: 'The GitHub CLI (gh) is not installed, so pull requests are not shown.' });
  await page.goto(`/#/work/${id}`);
  await page.locator('[data-card-open]', { hasText: 'No gh' }).click();
  await expect(page.getByRole('region', { name: 'Branch' })).toContainText('The GitHub CLI (gh) is not installed');
});

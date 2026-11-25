import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { harnessRepo } from '../support/fixture.ts';
import { signedIn } from './token.ts';
import { pickProject } from './project.ts';

test('Specs offers to add the missing index rows, and a spec shows its own status line', async ({ page }) => {
  const root = harnessRepo('e2e-spec-index', 'spec-index-demo');
  fs.writeFileSync(path.join(root, '.agents/specs/07-search.md'), '# 07 — Search\n\n**Status:** draft · **Plan:** none\n\n## 1. The decision\n\nIndex it.\n');
  const added = await page.request.post('/api/projects', { headers: signedIn(), data: { path: root } });
  expect(added.ok()).toBe(true);

  await page.goto('/#/projects');
  await pickProject(page, 'spec-index-demo');
  await page.getByRole('button', { name: 'Harness', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^Specs/ })).toHaveAttribute('aria-selected', 'true');

  await expect(page.getByText('Not listed')).toBeVisible();
  await page.getByRole('button', { name: 'Add the missing index rows…' }).click();
  await expect(page.getByText('Writes rows in .agents/specs/README.md and SPEC-INDEX.md')).toBeVisible();
  await page.getByRole('button', { name: 'Add the rows' }).click();
  await expect(page.getByText('Index rows added')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Not listed')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add the missing index rows…' })).toHaveCount(0);
});

import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { dataDir } from '../../playwright.config.ts';

const RECORD = path.join(dataDir, 'database-recovery.json');
const OLD = path.join(dataDir, 'structured.unreadable-2026-11-17T10-00-00.000Z');

test('a database that was set aside stays in the Inbox as a new, empty one until dismissed, and dismissing keeps the old folder', async ({ page }) => {
  fs.mkdirSync(OLD, { recursive: true });
  fs.writeFileSync(RECORD, JSON.stringify({ history: [{
    id: 'structured-database:e2e', subject: 'structured-database', at: new Date().toISOString(), kind: 'corrupt', message: 'PGlite failed to initialize properly',
    attempts: ['open 1: PGlite failed to initialize properly'], original: path.join(dataDir, 'structured'), quarantine: OLD, state: 'recovered-empty', reason: null,
  }] }));
  try {
    await page.goto('/#/inbox');
    const row = page.getByRole('listitem').filter({ hasText: 'ERZA started a new, empty structured database' });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row).toContainText('NEW, EMPTY');
    await expect(row).toContainText('not the original');
    await expect(row).toContainText('stop ERZA');
    await expect(row).toContainText(OLD);

    await page.reload();
    await expect(page.getByRole('listitem').filter({ hasText: 'ERZA started a new, empty structured database' })).toBeVisible();

    await page.getByRole('listitem').filter({ hasText: 'ERZA started a new, empty structured database' }).getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'ERZA started a new, empty structured database' })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
    await expect(page.getByText('ERZA started a new, empty structured database')).toHaveCount(0);
    expect(fs.existsSync(OLD)).toBe(true);
  } finally {
    fs.rmSync(RECORD, { force: true });
    fs.rmSync(OLD, { recursive: true, force: true });
  }
});

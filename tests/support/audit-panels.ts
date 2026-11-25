import type { Locator, Page } from '@playwright/test';

const press = async (target: Locator) => {
  try { await target.first().click({ timeout: 3000 }); return true; } catch { return false; }
};

export const SEED_WORKFLOW = 'Release helper';
export const SEED_CARD = 'Fix the rounding of tax on receipts';

export const PANELS: Record<string, ((page: Page) => Promise<boolean>)[]> = {
  work: [(p) => press(p.locator('[data-card-open]'))],
  sessions: [async (p) => {
    const toggle = p.locator('button[aria-controls="conversation-list"][aria-expanded="false"]');
    if (await toggle.isVisible()) await toggle.click();
    return press(p.locator('nav[aria-label="Sessions in this project"] button'));
  }],
  harness: [
    (p) => press(p.locator('button[aria-label^="Spec "]')),
    async (p) => press(p.getByRole('tab', { name: /^Tasks/ })).then((ok) => ok && press(p.locator('main button').filter({ hasText: /^S-\d+\/T-\d+/ }))),
  ],
  workflows: [(p) => press(p.getByRole('button', { name: new RegExp(SEED_WORKFLOW) }))],
  apps: [(p) => press(p.locator('button[aria-label^="Service "]'))],
  knowledge: [
    (p) => press(p.getByRole('tab', { name: 'Harness files' })).then((ok) => ok && press(p.locator('button[aria-label$=".md"]'))),
  ],
};

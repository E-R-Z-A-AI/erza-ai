import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openOptions } from './project.ts';
import type { AgentChoice } from '../../contracts/agents.ts';
import { LIVE_PROFILES } from '../support/liveProfiles.ts';
import { signedIn } from './token.ts';

const headers = () => (signedIn());

async function liveShaped(page: Page) {
  await page.route('**/api/agents/profiles', (route) => route.fulfill({ json: { profiles: LIVE_PROFILES, runtimes: [] } }));
  await page.route('**/api/agents/choices', (route) => route.fulfill({
    json: {
      choices: LIVE_PROFILES.map((profile): AgentChoice => ({ profile, group: profile.id.startsWith('local:') ? 'local' : profile.builtin ? 'subscription' : 'service', state: { kind: profile.available ? 'ready' : 'unavailable', detail: profile.problem ?? '', until: null } })),
      auto: { order: [], local: false, localKinds: [] }, effortProfiles: [],
    },
  }));
}

test('the Board picker is grouped, shows the default model once, hides older models until searched, and works by keyboard', async ({ page, request }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-agent-picker-'));
  const made = await request.post('/api/projects', { headers: headers(), data: { path: folder } });
  const projectId = ((await made.json()) as { project: { id: string } }).project.id;
  await liveShaped(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/#/work/${projectId}`);
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  const list = page.getByRole('listbox', { name: 'Agent' });
  for (const name of ['Claude Code', 'Codex', 'Grok', 'Local models', 'Your API profiles']) await expect(list.getByRole('group', { name })).toBeVisible();
  await expect(list.getByRole('option', { name: /Default model/ })).toHaveCount(3);
  await expect(list.getByRole('option', { name: /Default \(recommended\)/ })).toHaveCount(0);
  await expect(list.getByRole('option', { name: 'Opus 5.5' })).toBeVisible();
  await expect(list.getByRole('option', { name: 'Opus 4.8' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Find a agent' }).fill('opus 4');
  await expect(list.getByRole('option', { name: 'Opus 4.8' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Agent', exact: true })).toContainText('Opus 4.8');
});

test('the New chat picker lists each runtime under its name, folds pinned versions and shows one default entry', async ({ page, request }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-agent-picker-'));
  const made = await request.post('/api/projects', { headers: headers(), data: { path: folder } });
  const projectId = ((await made.json()) as { project: { id: string } }).project.id;
  await liveShaped(page);
  await page.goto(`/#/work/${projectId}`);
  await expect(page.getByRole('heading', { name: 'Board', level: 1 })).toBeVisible();
  await page.goto('/#/sessions');
  await expect(page.getByRole('region', { name: 'New chat' })).toBeVisible();
  await openOptions(page);
  await page.getByRole('button', { name: /^Agent:/ }).click();
  const agents = page.getByRole('dialog', { name: 'Agent' });
  await expect(agents.getByRole('radio', { name: /Claude Code · default model/ })).toBeVisible();
  await expect(agents.getByRole('radio', { name: /Default \(recommended\)/ })).toHaveCount(0);
  await expect(agents.getByRole('radio', { name: /Opus 5\.5/ })).toBeVisible();
  await expect(agents.getByRole('radio', { name: /Opus 4\.8/ })).toHaveCount(0);
  await agents.getByRole('button', { name: /more models/ }).first().click();
  await expect(agents.getByRole('radio', { name: /Opus 4\.8/ })).toBeVisible();
});

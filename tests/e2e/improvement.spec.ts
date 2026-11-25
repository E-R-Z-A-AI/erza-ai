import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { ImprovementStore } from '../../server/src/features/improvement/index.ts';
import { SkillLibrary } from '../../server/src/features/skills/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { isolatedEnv } from '../support/app.ts';
import { removeTree } from '../support/fixture.ts';
import { trackOutput } from '../support/pairing.ts';
import { pairPage } from './token.ts';

const base = Number(process.env.ACC_E2E_PORT ?? 4527);
const root = path.join(import.meta.dirname, '..', '..');
const scratch = path.join(root, '.acc-test', `e2e-improvement-${process.env.ACC_E2E_RUN}`);
const SHOTS = path.join(root, '.acc-test', 'shots');
const url = `http://127.0.0.1:${base + 21}`;
const dataDir = path.join(scratch, 'data');
const skillsRoot = path.join(scratch, 'skills');

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const BEFORE = 'Write notes in long paragraphs.\nKeep every sentence.\nنهاية الملاحظات';
const AFTER = 'Write notes as short bullet points.\nKeep every sentence.\nنهاية الملاحظات المختصرة';
const skillFile = (name: string) => path.join(skillsRoot, name, 'SKILL.md');
const skillText = (name: string, body: string) => `---\nname: ${name}\ndescription: Keeps notes tidy.\n---\n${body}\n`;

function serve(dir: string, port: number): Promise<ChildProcess> {
  const absent = path.join(dir, 'absent');
  const child = spawn(process.execPath, ['server/src/main.ts'], {
    cwd: root, stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      ...process.env, ACC_PORT: String(port), ACC_NO_OPEN: '1', ACC_DATA_DIR: dir, ACC_PROJECTS_HOME: path.join(dir, 'projects-home'),
      ACC_SKILL_ROOTS: skillsRoot, ACC_PLUGIN_MANIFEST: path.join(absent, 'plugins.json'), ACC_CLAUDE_CONFIG: path.join(absent, 'claude.json'),
      ACC_MCP_CODEX_DISCOVERY: '0', ACC_MCP_REGISTRY_URL: 'http://127.0.0.1:9', ACC_AGENT_DISCOVER_LOCAL: '0', ACC_SERVICES: '', ACC_KNOWLEDGE_AUTO_INDEX: '0',
      ACC_CLAUDE_PATH: path.join(absent, 'no-such-claude.exe'), ACC_CODEX_PATH: path.join(absent, 'no-such-codex.exe'), ACC_GEMINI: 'off', ACC_GROK: 'off', ACC_AGY: 'off',
    },
  });
  trackOutput(child, `http://127.0.0.1:${port}`);
  return new Promise((resolve, reject) => {
    const until = Date.now() + 60_000;
    const probe = () => fetch(`${url.replace(String(base + 21), String(port))}/`).then(() => resolve(child), () => (Date.now() > until ? reject(new Error(`no server on ${port}`)) : setTimeout(probe, 250)));
    probe();
  });
}

let main: ChildProcess;

test.beforeAll(async () => {
  removeTree(scratch);
  for (const [name, body] of [['tidy-notes', BEFORE], ['tidy-stale', BEFORE]] as const) {
    fs.mkdirSync(path.dirname(skillFile(name)), { recursive: true });
    fs.writeFileSync(skillFile(name), skillText(name, body));
  }
  const config = loadConfig({ ...isolatedEnv(dataDir), ACC_SKILL_ROOTS: skillsRoot });
  const skills = new SkillLibrary(config, () => []).all();
  const databases = new DatabaseProviders({ dataDir, databaseUrl: process.env.ACC_DATABASE_URL ?? '', databaseMaxConnections: 2 });
  const store = new ImprovementStore(databases);
  const at = Date.now();
  const proposal = (name: string, before: string, after: string, ago: number) => store.add({
    id: randomUUID(), target: { kind: 'skill', skillId: skills.find((s) => s.name === name)!.id }, before, after, reason: 'You corrected the agent on note length twice. / صححت الوكيل مرتين.',
    evidence: [{ sessionId: 's1', note: 'Asked for bullet points' }], createdAt: new Date(at - ago).toISOString(), state: 'open',
  }, null, PERSONAL_SCOPE);
  await proposal('tidy-notes', skillText('tidy-notes', BEFORE), skillText('tidy-notes', AFTER), 1000);
  await proposal('tidy-stale', skillText('tidy-stale', 'An older text.'), skillText('tidy-stale', AFTER), 2000);
  const workflow = (sequence: string, after: string) => store.add({
    id: randomUUID(), target: { kind: 'workflow-new', sequence }, before: '', after, reason: `You used ${sequence} in this order in 3 chats.`,
    evidence: [{ sessionId: 's1', note: `Used ${sequence}` }], createdAt: new Date(at - 3000).toISOString(), state: 'open',
  }, null, PERSONAL_SCOPE);
  await workflow('Grep > Read > Edit', '');
  await workflow('Read > Edit > Bash', `${JSON.stringify({ nodes: [{ id: 'work', type: 'agent.persona', config: { personaId: 'writer' } }] }, null, 2)}
`);
  await databases.close();
  main = await serve(dataDir, base + 21);
});

test.afterAll(() => { main?.kill(); });
test.describe.configure({ mode: 'serial' });

const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

const themed = async (page: Page, theme: 'dark' | 'light') => { await page.addInitScript((t) => localStorage.setItem('acc-theme', t), theme); };
const shot = async (page: Page, name: string) => { await page.waitForTimeout(700); await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };

test('Inbox: a behaviour change opens as before and after, approve applies it, a stale one is refused', async ({ page }) => {
  await themed(page, 'dark');
  await pairPage(page, url);
  await page.goto(`${url}/#/inbox`);
  const notes = page.getByRole('listitem').filter({ hasText: /tidy-notes/ }).first();
  await expect(notes.getByText('Behaviour change')).toBeVisible();
  await expect(notes.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  await notes.getByRole('button', { name: 'Review' }).click();

  const before = page.getByRole('region', { name: 'Before' }).first();
  const after = page.getByRole('region', { name: 'After' }).first();
  await expect(before.getByText('Write notes in long paragraphs.')).toBeVisible();
  await expect(after.getByText('Write notes as short bullet points.')).toBeVisible();
  await expect(before.locator('[data-changed]')).toHaveCount(2);
  await expect(after.locator('[data-changed]')).toHaveCount(2);
  await expect(after.getByText('الملاحظات المختصرة')).toHaveAttribute('dir', 'auto');
  const [b, a] = [await before.boundingBox(), await after.boundingBox()];
  expect(a!.x).toBeGreaterThan(b!.x + b!.width - 2);
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
  await shot(page, 'improvement-desktop-dark');

  await page.setViewportSize({ width: 390, height: 844 });
  const [pb, pa] = [await before.boundingBox(), await after.boundingBox()];
  expect(pa!.y).toBeGreaterThan(pb!.y + pb!.height - 2);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await shot(page, 'improvement-phone-dark');
  await themed(page, 'light');
  await page.reload();
  await page.getByRole('listitem').filter({ hasText: /tidy-notes/ }).first().getByRole('button', { name: 'Review' }).click();
  await expect(page.getByRole('region', { name: 'Before' }).first()).toBeVisible();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await shot(page, 'improvement-phone-light');
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, 'improvement-desktop-light');

  const panel = page.getByRole('listitem', { name: 'Proposed change' });
  const open = (name: string) => page.getByRole('listitem').filter({ hasText: name }).first().getByRole('button', { name: 'Review' }).click();
  await open('tidy-stale');
  await expect(panel.getByRole('region', { name: 'Before' })).toBeVisible();
  await panel.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(panel.getByRole('alert').filter({ hasText: 'It changed since this was proposed' })).toBeVisible();
  expect(fs.readFileSync(skillFile('tidy-stale'), 'utf8')).toBe(skillText('tidy-stale', BEFORE));
  await shot(page, 'improvement-refused-desktop-light');
  await panel.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: /tidy-stale/ })).toHaveCount(0);

  await open('tidy-notes');
  await panel.getByRole('button', { name: 'Approve', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => fs.readFileSync(skillFile('tidy-notes'), 'utf8')).toBe(skillText('tidy-notes', AFTER));
  await expect(page.getByRole('listitem').filter({ hasText: /tidy-notes/ })).toHaveCount(0);
});

test('Inbox: a workflow proposal shows its definition as lines, and one that only reports what was seen has nothing to approve', async ({ page }) => {
  await pairPage(page, url);
  await page.goto(`${url}/#/inbox`);
  const panel = page.getByRole('listitem', { name: 'Proposed change' });
  const line = (text: string) => page.getByRole('listitem').filter({ hasText: text }).first();

  await line('Draft the workflow "Repeated steps: Read > Edit > Bash"?').getByRole('button', { name: 'Review' }).click();
  await expect(panel.getByRole('region', { name: 'After' }).getByText('"type": "agent.persona",')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'After' }).locator('[data-changed]').first()).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
  await shot(page, 'improvement-workflow-desktop');

  await page.goto(`${url}/#/inbox`);
  await line('Seen: Repeated steps: Grep > Read > Edit').getByRole('button', { name: 'Review' }).click();
  await expect(panel.getByText('Nothing to apply')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Grep > Read > Edit' })).toHaveCount(0);
});

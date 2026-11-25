import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { writeKitTask } from '../support/kit-tasks.ts';
import { signedIn } from './token.ts';

const headers = () => (signedIn());
const taskDir = (root: string, id: string) => path.join(root, '.agents', 'tasks', 'S-001-demo', `${id}-job`);

test.describe.configure({ mode: 'serial' });

let root = '';
let projectId = '';

test.beforeAll(async ({ request }) => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-harness-plain-'));
  writeKitTask(root, { id: 'T-001', state: 'ready', title: 'Round the prices', accept: ['Rounds to cents'] });
  writeKitTask(root, { id: 'T-002', state: 'blocked', title: 'Add tax lines', report: '## Open decisions\nNone yet.\n' });
  writeKitTask(root, { id: 'T-003', state: 'active', title: 'Already running' });
  for (const id of ['T-001', 'T-002', 'T-003']) {
    fs.writeFileSync(path.join(taskDir(root, id), 'contract.json'), JSON.stringify({ writes: ['src/pricing/**'], accept: ['npm test'] }));
    fs.writeFileSync(path.join(taskDir(root, id), 'PROMPT.md'), `# ${id}\n\nSteps.\n`);
  }
  const contract = path.join(taskDir(root, 'T-001'), 'CONTRACT.md');
  fs.writeFileSync(contract, fs.readFileSync(contract, 'utf8').replace('## Goal\nx', '## Goal\nPrices show whole cents everywhere.'));
  const blocked = path.join(taskDir(root, 'T-002'), 'CONTRACT.md');
  fs.writeFileSync(blocked, `${fs.readFileSync(blocked, 'utf8')}\n## Blocked\nWaiting for the finance owner to pick a rounding rule. It needs ${'`'}.claude/hooks/round.sh${'`'} to be writable.\n`);
  fs.mkdirSync(path.join(root, '.claude', 'scripts', 'workflow'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'scripts', 'workflow', 'workflow.ps1'), 'exit 0');
  fs.mkdirSync(path.join(root, '.agents', 'handoff'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agents', 'handoff', 'pricing-stream.md'), '---\nstatus: waiting-owner\nowner: dana\nupdated: 2026-11-18\nnext: Decide the rounding rule\npaths: [src/pricing/**]\n---\n\nThe rule is still open.\n');
  const made = await request.post('/api/projects', { headers: headers(), data: { path: root, kind: 'software' } });
  projectId = ((await made.json()) as { project: { id: string } }).project.id;
});

const taskPanel = (page: import('@playwright/test').Page, id: string) => page.getByRole('complementary', { name: `Task S-001/${id}` });
const open = (page: import('@playwright/test').Page, id: string) => page.goto(`/#/harness/${projectId}/tasks/${encodeURIComponent(`S-001/${id}`)}`);

test('the task panel opens in plain words, says why it is blocked, and folds the technical details', async ({ page }) => {
  await open(page, 'T-002');
  const panel = taskPanel(page, 'T-002');
  await expect(panel.getByRole('region', { name: 'What it is for' })).toBeVisible();
  const why = panel.getByRole('status').filter({ hasText: 'Why it is blocked' });
  await expect(why).toContainText('Waiting for the finance owner to pick a rounding rule.');
  await expect(why).not.toContainText('None yet');
  await expect(why.getByRole('button', { name: 'Approve the protected change' })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'What done means' })).toBeVisible();
  await expect(panel.getByText('May write')).toBeHidden();
  await expect(panel.getByText('Acceptance commands')).toBeHidden();
  await panel.getByText('Technical details').click();
  await expect(panel.getByText('May write')).toBeVisible();
  await expect(panel.getByText('src/pricing/**').first()).toBeVisible();

  await why.getByRole('button', { name: 'Approve the protected change' }).click();
  const dialog = page.getByRole('dialog', { name: 'Approve the protected change' });
  await expect(dialog.getByLabel('What the agent wrote')).toContainText('The agent wrote:');
  const box = dialog.getByRole('textbox', { name: 'Allowed writes after approval' });
  await expect(box).toHaveValue('src/pricing/**\n.claude/hooks/round.sh');
  await expect(dialog.getByText('Protected paths you are allowing')).toBeVisible();
  expect(JSON.parse(fs.readFileSync(path.join(taskDir(root, 'T-002'), 'contract.json'), 'utf8')).writes).toEqual(['src/pricing/**']);
  await dialog.getByRole('button', { name: 'Approve and apply' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => JSON.parse(fs.readFileSync(path.join(taskDir(root, 'T-002'), 'contract.json'), 'utf8')).writes).toEqual(['src/pricing/**', '.claude/hooks/round.sh']);
});

test('a ready task can be edited and given instructions, a running one cannot, and the session carries the instructions', async ({ page }) => {
  await open(page, 'T-001');
  const panel = taskPanel(page, 'T-001');
  await expect(panel.getByRole('region', { name: 'What it is for' })).toContainText('Prices show whole cents everywhere.');

  await panel.getByRole('button', { name: 'Edit task' }).click();
  const form = panel.getByRole('form', { name: 'Edit task' });
  await form.getByLabel('Title').fill('Round every price');
  await form.getByLabel('Goal', { exact: true }).fill('Prices round half up to cents.');
  await form.getByLabel('Acceptance, one point per line').fill('Rounds half up\nKeeps the sign');
  await form.getByLabel('Allowed writes, one path per line').fill('src/pricing/**\ndocs/pricing.md');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(panel.getByText('Task saved')).toBeVisible();
  await expect(panel.getByText("The kit's task check: tasks-check passed.")).toBeVisible();
  await expect(panel.getByRole('region', { name: 'What it is for' })).toContainText('Prices round half up to cents.');
  await expect(panel.getByRole('region', { name: 'What done means' })).toContainText('Keeps the sign');
  expect(fs.readFileSync(path.join(taskDir(root, 'T-001'), 'CONTRACT.md'), 'utf8')).toContain('title: Round every price');
  expect(JSON.parse(fs.readFileSync(path.join(taskDir(root, 'T-001'), 'contract.json'), 'utf8')).writes).toEqual(['src/pricing/**', 'docs/pricing.md']);

  await panel.getByRole('button', { name: 'Edit task' }).click();
  await form.getByLabel('Allowed writes, one path per line').fill('src/pricing/**\n.claude/hooks/x.sh');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Let this task write protected paths?' });
  await expect(confirm).toContainText('.claude/hooks/x.sh');
  expect(JSON.parse(fs.readFileSync(path.join(taskDir(root, 'T-001'), 'contract.json'), 'utf8')).writes).toEqual(['src/pricing/**', 'docs/pricing.md']);
  await confirm.getByRole('button', { name: 'Allow these paths' }).click();
  await expect(panel.getByText('Task saved')).toBeVisible();
  expect(JSON.parse(fs.readFileSync(path.join(taskDir(root, 'T-001'), 'contract.json'), 'utf8')).writes).toEqual(['src/pricing/**', '.claude/hooks/x.sh']);

  await panel.getByRole('textbox', { name: 'Instructions for the agent' }).fill('Use integer cents, never floats.');
  await panel.getByRole('button', { name: 'Save instructions' }).click();
  await expect(panel.getByText('Instructions saved')).toBeVisible();
  expect(fs.readFileSync(path.join(taskDir(root, 'T-001'), 'PROMPT.md'), 'utf8')).toContain('## Copy of the owner instructions (written by ERZA, not read back)');

  await panel.getByRole('button', { name: 'Continue in a chat' }).click();
  await expect(page.getByPlaceholder('Describe a task or ask a question')).toHaveValue(/Use integer cents, never floats\./);

  await open(page, 'T-003');
  const running = taskPanel(page, 'T-003');
  await expect(running.getByRole('button', { name: 'Edit task' })).toHaveCount(0);
  await expect(running).toContainText('so its contract is locked');
});

test('a handoff stream in Knowledge opens its record in Harness', async ({ page }) => {
  await page.goto(`/#/knowledge/${projectId}`);
  await page.getByRole('tab', { name: 'Harness files' }).click();
  await page.getByRole('button', { name: 'Open stream pricing-stream' }).click();
  await expect(page).toHaveURL(new RegExp(`#/harness/${projectId}/handoffs`));
  const stream = page.getByRole('complementary', { name: 'Stream pricing-stream' });
  await expect(stream).toContainText('It is waiting for you');
  await expect(stream).toContainText('The rule is still open.');
});

test('a linked card shows the real reason and edits the task from the board', async ({ page, request }) => {
  const made = await request.post(`/api/projects/${projectId}/board/kit/cards`, { headers: headers(), data: { ref: 'S-001/T-002' } });
  expect(made.status()).toBe(201);
  await page.goto(`/#/work/${projectId}`);
  await page.locator('[data-card-open]', { hasText: 'Add tax lines' }).click();
  const kit = page.getByRole('complementary', { name: 'Card detail' }).getByRole('region', { name: 'Kit task' });
  await expect(kit).toContainText('Waiting for the finance owner to pick a rounding rule.');
  await expect(kit).not.toContainText('None yet');
  await kit.getByRole('button', { name: 'Edit task' }).click();
  await kit.getByLabel('Title').fill('Add the tax lines');
  await kit.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(kit.getByText('Task saved')).toBeVisible();
  expect(fs.readFileSync(path.join(taskDir(root, 'T-002'), 'CONTRACT.md'), 'utf8')).toContain('title: Add the tax lines');
});

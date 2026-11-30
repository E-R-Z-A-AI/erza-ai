import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { TIER_WARNING, type AuditResponse, type ProjectPermissions, type WhyRefused } from '../../contracts/api.ts';
import { signedIn } from './token.ts';

test.describe.configure({ mode: 'serial' });

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };
const SHOTS = process.env.ACC_SHOTS_DIR;
const call = async (page: Page, method: string, url: string, data?: unknown) =>
  (await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) })).json().catch(() => ({})) as Promise<Record<string, any>>;

let projectId = '';
let personaId = '';

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  projectId = (await call(page, 'POST', '/api/projects', { path: fixtures().rich })).project.id as string;
  const made = await call(page, 'POST', '/api/personas', { name: 'Spec reviewer', instructions: 'Review only.', profileId: 'claude', denies: ['shell'] });
  if (!made.persona) throw new Error(`The persona was not made: ${JSON.stringify(made)}`);
  personaId = made.persona.id as string;
  await page.close();
});
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await call(page, 'DELETE', `/api/personas/${personaId}`);
  await call(page, 'PATCH', `/api/projects/${projectId}`, { approvalPolicy: {}, trustedScripts: false, runUnreadable: false });
  await page.close();
});

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.html`), await page.evaluate(() => `<!doctype html><html lang="en"><head><title>Permissions</title></head><body>${document.querySelector('main')!.outerHTML}</body></html>`));
};

test('the tab shows six numbered layers in order and a closing card, the floor has no control, and the keyboard reaches Change and Check', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/permissions/${projectId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Permissions' })).toBeVisible();
  const layers = page.getByRole('list', { name: 'Layers a request meets' }).getByRole('heading', { level: 2 });
  await expect(layers).toHaveText(['Never allowed', 'Data guard', 'Persona limits', 'Task files', 'Approvals', 'Rules']);
  await expect(page.getByRole('heading', { level: 2, name: 'When nobody is there' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Layers a request meets' }).getByRole('listitem').filter({ has: page.locator('section') })).toHaveCount(6);
  const floor = page.locator('#layer-floor');
  await expect(floor).toContainText('Locked');
  await expect(floor).toContainText('ERZA never allows these. They cannot be changed.');
  await expect(floor.locator('a, button, input, select')).toHaveCount(0);
  await expect(page.getByRole('status', { name: 'Result of the check' })).toBeAttached();
  await shot(page, 'permissions-1280');

  const reached = new Set<string>();
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    const label = await page.evaluate(() => { const e = document.activeElement as HTMLElement | null; return e ? (e.getAttribute('aria-label') ?? e.textContent ?? '').trim() : ''; });
    if (label) reached.add(label);
  }
  for (const name of ['Change', 'Check', 'Change in Settings', 'Change on the persona']) expect([...reached].some((l) => l === name || l.startsWith(name)), name).toBe(true);
  expect([...reached].filter((l) => l === 'Change')).toHaveLength(1);
});

test('testing rm -rf / is refused at the floor with no change offered; a rule match is allowed', async ({ page }) => {
  await page.goto(`/#/permissions/${projectId}`);
  const field = page.getByRole('textbox', { name: 'Command' });
  await field.fill('rm -rf /');
  await field.press('Enter');
  const result = page.getByRole('status', { name: 'Result of the check' });
  await expect(result).toContainText('Refused');
  await expect(result).toContainText('Never allowed');
  await expect(result).toContainText('Data guard: not reached');
  await expect(result).not.toContainText('Smallest change');
  await expect(result).toContainText('Run it yourself in a terminal');
  await call(page, 'POST', `/api/projects/${projectId}/command-rules`, { pattern: 'npm test' });
  await field.fill('npm test');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(result).toContainText('Allowed');
  await expect(result).toContainText('by Rules');
  await expect(result).not.toContainText('Smallest change');
  await shot(page, 'permissions-test-1280');
});

test('Why? on a persona refusal opens the persona layer with the tier marked, the change and its warning', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const at = new Date().toISOString();
  let seq = 0;
  const ev = (e: Record<string, unknown>) => ({ seq: ++seq, at, turn: 1, ...e });
  const events = [
    ev({ kind: 'prompt', text: 'Build it' }),
    ev({ kind: 'approval', approvalId: 'ap1', tool: 'Bash', summary: 'npm run build', state: 'denied', reason: "This session's persona may not use shell tools.", tier: 'shell', decidedBy: 'persona', ref: { layer: 'persona', tier: 'shell', fact: 'the persona may not use shell tools' } }),
    ev({ kind: 'result', ok: true, subtype: 'success', turns: 1 }),
  ];
  const session = { id: 'why1', title: 'Build it', status: 'completed', provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0, providerSessionId: 'p-why', mode: 'default', events };
  const { events: _events, ...summary } = session;
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: [summary] } }));
  await page.route(/\/api\/sessions\/why1$/, async (route) => {
    const health = await (await route.fetch({ url: new URL('/api/health', route.request().url()).href })).json();
    await route.fulfill({ json: { session, provider: health.providers.find((p: { id: string }) => p.id === 'claude') ?? null } });
  });
  await page.route(/\/api\/sessions\/[^/]+\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }));
  const real = ((await call(page, 'GET', `/api/projects/${projectId}/permissions`)) as ProjectPermissions).layers.find((l) => l.layer === 'persona')!;
  const why: WhyRefused = { known: true, ref: { layer: 'persona', tier: 'shell', fact: 'the persona may not use shell tools' }, layer: real, rule: 'the persona may not use shell tools', smallestChange: { layer: 'persona', action: 'Let this persona use shell tools, or use another persona', link: '#/personas', risk: 'loosensRisky', warning: TIER_WARNING.shell! } };
  await page.route(/\/permissions\/why\?/, (route) => route.fulfill({ json: why }));

  await page.goto(`/#/sessions/${projectId}`);
  await page.getByRole('button', { name: /Build it/ }).first().click();
  await page.getByRole('link', { name: 'Why?' }).click();
  await expect(page).toHaveURL(new RegExp(`#/permissions/${projectId}/why/why1\\.ap1$`));
  const persona = page.locator('#layer-persona');
  await expect(persona).toContainText('This layer decided');
  await expect(persona.locator('[aria-current="true"]')).toContainText('Refused here');
  await expect(persona.locator('[aria-current="true"]')).toBeFocused();
  const panel = page.getByRole('region', { name: 'Why this was refused' });
  await expect(panel).toContainText('the persona may not use shell tools');
  await expect(panel).toContainText(TIER_WARNING.shell!);
  await expect(panel.getByRole('link', { name: 'Open the setting' })).toHaveAttribute('href', '#/personas');
  await shot(page, 'permissions-why-1280');
});

test('an older entry with no details opens its layer and says so', async ({ page }) => {
  const floor = ((await call(page, 'GET', `/api/projects/${projectId}/permissions`)) as ProjectPermissions).layers[0];
  const why: WhyRefused = { known: false, ref: { layer: 'floor', fact: 'ERZA never runs this: fork bomb.' }, layer: floor, rule: 'Details unavailable for this older entry', smallestChange: null };
  await page.route(/\/permissions\/why\?/, (route) => route.fulfill({ json: why }));
  await page.goto(`/#/permissions/${projectId}/why/old1.ap9`);
  await expect(page.getByRole('region', { name: 'Why this was refused' })).toContainText('Details unavailable for this older entry');
  await expect(page.locator('#layer-floor')).toContainText('This layer decided');
  await expect(page.locator('#layer-floor [aria-current]')).toHaveCount(0);
});

test('loosening from the screen keeps its confirm and writes an audit row marked with the screen', async ({ page }) => {
  await page.goto(`/#/permissions/${projectId}`);
  await page.locator('#layer-policy').getByRole('button', { name: 'Change' }).click();
  await page.getByLabel('Changes files: approval').selectOption('allow-logged');
  await expect(page.getByText('Allow "changes files" without asking?')).toBeVisible();
  const audit = async () => ((await call(page, 'GET', `/api/audit?area=approvals&projectId=${projectId}`)) as AuditResponse).rows.filter((r) => r.action === 'approval policy changed');
  const before = (await audit()).length;
  await page.getByRole('button', { name: 'Allow and log' }).click();
  await expect.poll(async () => (await audit()).length).toBe(before + 1);
  expect((await audit())[0].detail).toContain('via: permissions-screen');
  // The e2e server runs with the agent sandbox off, which the screen rightly counts as looser too.
  const looser = page.getByRole('region', { name: 'Settings looser than the default' });
  await expect(looser).toContainText('2 settings are looser than the default');
  await expect(looser).toContainText('Changing files: allowed without asking, and logged');
  await expect(looser).toContainText('Agent sandbox: off');
  await expect(page.locator('#layer-policy')).toContainText('Looser than default');
  await page.getByLabel('Changes files: approval').selectOption('ask');
  await expect.poll(async () => (await audit()).length).toBe(before + 2);
});

test('commands ERZA cannot read: Refuse is chosen, Run in bypass mode asks first, and each change is audited', async ({ page }) => {
  await page.goto(`/#/permissions/${projectId}`);
  await page.locator('#layer-policy').getByRole('button', { name: 'Change' }).click();
  const group = page.getByRole('group', { name: 'Commands ERZA cannot read' });
  await expect(group).toContainText('It does nothing under Codex full access.');
  await expect(group.getByRole('radio', { name: 'Refuse (recommended)' })).toBeChecked();
  const audit = async () => ((await call(page, 'GET', `/api/audit?area=approvals&projectId=${projectId}`)) as AuditResponse).rows.filter((r) => r.action === 'unreadable commands changed');
  const before = (await audit()).length;
  await group.getByRole('radio', { name: 'Run in bypass mode' }).check();
  await page.getByRole('button', { name: 'Run them in bypass mode' }).click();
  await expect.poll(async () => (await audit()).length).toBe(before + 1);
  expect((await audit())[0].detail).toContain('via: permissions-screen');
  await expect(page.locator('#layer-policy')).toContainText('Looser than default');
  await group.getByRole('radio', { name: 'Refuse (recommended)' }).check();
  await expect.poll(async () => (await audit()).length).toBe(before + 2);
  await expect(group.getByRole('radio', { name: 'Refuse (recommended)' })).toBeChecked();
});

for (const [name, size] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]] as const) {
  test(`at ${name} width the page does not scroll sideways and controls are touch sized`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(`/#/permissions/${projectId}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Permissions' })).toBeVisible();
    await page.locator('#layer-policy').getByRole('button', { name: 'Change' }).click();
    await page.locator('#layer-rule').getByRole('button', { name: 'Change' }).click();
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(wide).toBeLessThanOrEqual(0);
    if (size.width < 640) {
      await page.getByText('Test a request').click();
      const left = await page.locator('#layer-floor').evaluate((e) => e.getBoundingClientRect().left);
      const right = await page.locator('#layer-rule').evaluate((e) => e.getBoundingClientRect().left);
      expect(right).toBe(left);
      for (const control of [page.getByRole('button', { name: 'Check', exact: true }), page.locator('#layer-policy').getByRole('button', { name: 'Close' }), page.locator('#layer-dataGuard').getByRole('link', { name: 'Change in Settings' })]) {
        expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      }
    }
    await shot(page, `permissions-${size.width}`);
  });
}

test('typing rm -rf / with the keyboard is refused at the floor', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/permissions/${projectId}`);
  const field = page.getByRole('textbox', { name: 'Command' });
  await field.click();
  await page.keyboard.type('rm -rf /', { delay: 30 });
  await expect(field).toHaveValue('rm -rf /');
  await page.keyboard.press('Enter');
  const result = page.getByRole('status', { name: 'Result of the check' });
  await expect(result).toContainText('Refused');
  await expect(result).toContainText('by Never allowed');
});

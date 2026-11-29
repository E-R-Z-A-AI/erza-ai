import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

// The shell's cross-cutting behaviour: the rail, notices with Undo, a crashing screen, the palette and the
// conversation list, against the real bridge with session data routed in flight.
const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };

test.describe.configure({ mode: 'serial' });

async function register(page: Page, folder: string): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: folder } });
  return ((await r.json()) as { project: { id: string } }).project.id;
}

type Json = Record<string, any>;

async function mockSessions(page: Page, projectId: string) {
  const at = new Date().toISOString();
  const base = { provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0, providerSessionId: 'p', mode: 'default', status: 'completed' };
  const events = [{ seq: 1, at, turn: 1, kind: 'prompt', text: 'Add a rounding helper' }, { seq: 2, at, turn: 1, kind: 'result', ok: true, subtype: 'success', turns: 1 }];
  const sessions: Json[] = [
    { ...base, id: 'one', title: 'Add a rounding helper', events },
    { ...base, id: 'two', title: 'Write the release notes', events },
  ];
  const calls = { renamed: [] as Json[], deleted: [] as string[] };
  await page.route(/\/api\/sessions(\?.*)?$/, (route) => route.fulfill({ json: { sessions: sessions.map(({ events: _, ...s }) => s) } }));
  await page.route(/\/api\/sessions\/(one|two)$/, async (route) => {
    const id = route.request().url().split('/').pop()!;
    const s = sessions.find((x) => x.id === id)!;
    if (route.request().method() === 'PATCH') { calls.renamed.push(route.request().postDataJSON()); s.title = route.request().postDataJSON().title; }
    if (route.request().method() === 'DELETE') { calls.deleted.push(id); sessions.splice(sessions.indexOf(s), 1); return route.fulfill({ json: { ok: true } }); }
    await route.fulfill({ json: { session: s, provider: null } });
  });
  return calls;
}

test('the project block names the current project with its screens in both widths, and No project hides them', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await register(page, fixtures().rich);
  await page.goto('/#/home');
  const rail = page.getByRole('navigation', { name: 'Main' });
  const block = rail.getByRole('region', { name: 'Current project' });
  for (const screen of ['Overview', 'Chats', 'Board', 'Knowledge', 'Artifacts']) await expect(block.getByRole('button', { name: screen, exact: true })).toBeVisible();
  await rail.getByRole('button', { name: 'Collapse navigation' }).click();
  const slim = rail.getByRole('region', { name: 'Current project' });
  await expect(slim.getByRole('button', { name: /^Project: / })).toBeVisible();
  for (const screen of ['Overview', 'Chats', 'Board', 'Knowledge', 'Artifacts']) await expect(slim.getByRole('button', { name: screen, exact: true })).toBeVisible();
  await slim.getByRole('button', { name: /^Project: / }).click();
  await expect(page.getByRole('dialog', { name: 'Switch project' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Switch project' })).toBeHidden();

  await slim.getByRole('button', { name: /^Project: / }).click();
  await page.getByRole('menuitemradio', { name: 'No project' }).click();
  await expect(rail.getByRole('button', { name: 'Chats', exact: true })).toHaveCount(0);
  await expect(slim.getByRole('button', { name: /^Project: No project/ })).toBeVisible();
  await page.reload();
  await expect(rail.getByRole('button', { name: 'Chats', exact: true })).toHaveCount(0);
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Overview');
  await page.evaluate(() => localStorage.removeItem('acc-project'));
  await page.goto('/#/home');
  await rail.getByRole('button', { name: 'Expand navigation' }).click();
});

test('the rail lists every screen in four named groups, slims to icons with tooltips and remembers the width', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1600 });
  await page.goto('/#/home');
  const rail = page.getByRole('navigation', { name: 'Main' });
  for (const group of ['Work', 'Agents', 'Knowledge', 'System']) await expect(rail.getByRole('region', { name: group })).toBeVisible();
  for (const screen of ['ERZA', 'Inbox', 'Projects', 'Workflows', 'Personas', 'Models', 'Memory', 'Guide', 'Settings']) {
    await expect(rail.getByRole('button', { name: screen === 'Inbox' ? /^Inbox/ : screen, exact: screen !== 'Inbox' })).toBeVisible();
  }
  const more = rail.getByRole('button', { name: 'More', exact: true });
  const advanced = ['Schedules', 'Apps', 'Map', 'Dashboard', 'Activity', 'Skills', 'Packs', 'MCP'];
  for (const screen of advanced) await expect(rail.getByRole('button', { name: screen, exact: true })).toHaveCount(0);
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  for (const screen of advanced) await expect(rail.getByRole('button', { name: screen, exact: true })).toBeVisible();
  await rail.getByRole('button', { name: 'Skills' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Skills');
  await expect(rail.getByRole('button', { name: 'Skills' })).toHaveAttribute('aria-current', 'page');

  await rail.getByRole('button', { name: 'Collapse navigation' }).click();
  await expect(rail.getByRole('button', { name: 'Expand navigation' })).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => rail.evaluate((n) => n.getBoundingClientRect().width)).toBeLessThan(80);
  // The slim rail keeps every screen as an icon, More stays open as left, New chat and the project block.
  for (const screen of ['Packs', 'Schedules', 'Personas', 'Map', 'Activity']) await expect(rail.getByRole('button', { name: screen, exact: true })).toBeVisible();
  await expect(rail.getByRole('button', { name: /^New chat/ })).toBeVisible();
  const chat = rail.getByRole('button', { name: 'ERZA', exact: true });
  await chat.hover();
  await expect(page.getByRole('tooltip')).toHaveText('ERZA');
  await page.reload();
  await expect(rail.getByRole('button', { name: 'Expand navigation' })).toBeVisible();
  await rail.getByRole('button', { name: 'Expand navigation' }).click();
  await expect(rail.getByRole('button', { name: 'Packs' })).toBeVisible();

  // Every address that worked before still lands on its screen.
  for (const [hash, label] of [['#/guide', 'Guide'], ['#/activity', 'Activity'], ['#/models', 'Models'], ['#/schedules', 'Schedules']]) {
    await page.goto(`/${hash}`);
    await expect(rail.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-current', 'page');
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/home');
  await expect(rail).toBeHidden();
  const tabs = page.getByRole('navigation', { name: 'Quick' });
  for (const tab of ['ERZA', 'Inbox', 'Chats', 'Projects', 'More']) await expect(tabs.getByRole('button', { name: tab })).toBeVisible();
  await tabs.getByRole('button', { name: 'Projects' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Projects');
  await expect(tabs.getByRole('button', { name: 'Projects' })).toHaveAttribute('aria-current', 'page');
  await tabs.getByRole('button', { name: 'Open menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
  await expect(tabs.getByRole('button', { name: 'Open menu' })).toBeFocused();
  // Settings left the tab bar for More; from Settings, More still opens every screen.
  await page.goto('/#/settings');
  await tabs.getByRole('button', { name: 'Open menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Workflows', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Ctrl K opens the palette with the screens and the actions, and Escape returns the focus', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/home');
  const search = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Search and jump/ });
  await search.focus();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  for (const name of ['Ask ERZA something', 'Add an agent', 'Create a persona', 'Skills']) await expect(palette.getByRole('option', { name: new RegExp(name) })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(search).toBeFocused();
});

test('forgetting a memory says so and can be undone; a crashing screen keeps the rest of the app', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#/memory');
  const fact = `The office is in Amman (${Date.now()})`;
  const form = page.getByRole('form', { name: 'Remember something' });
  await form.getByLabel('What to remember').fill(fact);
  await form.getByRole('radio', { name: 'Fact' }).click();
  await form.getByRole('button', { name: 'Remember' }).click();
  const remembered = page.getByRole('region', { name: 'Remembered' });
  await expect(remembered).toContainText(fact);
  await remembered.getByRole('listitem').filter({ hasText: fact }).getByRole('button', { name: 'Forget this memory' }).click();
  const notices = page.getByRole('region', { name: 'Notifications' });
  await expect(notices).toContainText('Memory forgotten');
  await expect(remembered).not.toContainText(fact);
  await notices.getByRole('button', { name: 'Undo' }).click();
  await expect(remembered).toContainText(fact);
  await expect(notices).not.toContainText('Memory forgotten');

  await page.route('**/api/dashboard', (route) => route.fulfill({ json: { layers: null } }));
  await page.goto('/#/dashboard');
  await expect(page.getByRole('alert').filter({ hasText: 'This screen hit a problem' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.unroute('**/api/dashboard');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'ERZA', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ERZA', exact: true })).toBeVisible();
  expect(errors.filter((e) => !/layers/.test(e))).toEqual([]);
});

test('conversations can be found, renamed and deleted with Undo, and the palette finds them by title', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  const calls = await mockSessions(page, id);
  await page.goto(`/#/sessions/${id}`);
  const list = page.getByRole('navigation', { name: 'Chats in this project' });
  await list.getByRole('button', { name: /Write the release notes/ }).click();
  const session = page.getByRole('region', { name: 'Chat', exact: true });
  await expect(session.getByRole('heading', { name: 'Write the release notes' })).toBeVisible();

  await session.getByRole('button', { name: 'Rename conversation' }).click();
  const title = session.getByLabel('Conversation title');
  await expect(title).toBeFocused();
  await title.fill('Release notes for 2.0');
  await title.press('Enter');
  await expect.poll(() => calls.renamed.length).toBe(1);
  expect(calls.renamed[0]).toEqual({ title: 'Release notes for 2.0' });
  await expect(session.getByRole('heading', { name: 'Release notes for 2.0' })).toBeVisible();

  await page.keyboard.press('Alt+ArrowUp');
  await expect(session.getByRole('heading', { name: 'Add a rounding helper' })).toBeVisible();

  await session.getByRole('button', { name: 'Delete conversation' }).click();
  await expect(list).not.toContainText('Add a rounding helper');
  const notices = page.getByRole('region', { name: 'Notifications' });
  await notices.getByRole('button', { name: 'Undo' }).click();
  await expect(list).toContainText('Add a rounding helper');
  expect(calls.deleted).toEqual([]);
  await list.getByRole('button', { name: /Add a rounding helper/ }).click();
  await session.getByRole('button', { name: 'Delete conversation' }).click();
  await notices.getByRole('status').filter({ hasText: 'Chat deleted' }).getByRole('button', { name: 'Dismiss' }).click();
  await expect.poll(() => calls.deleted).toEqual(['one']);

  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search ERZA' });
  await search.fill('release 2.0');
  const option = page.getByRole('option', { name: /Release notes for 2.0/ });
  await expect(option).toContainText('Chat');
  await page.keyboard.press('Enter');
  await expect(session.getByRole('heading', { name: 'Release notes for 2.0' })).toBeVisible();

  await page.locator('body').press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden();
});

test('the palette hands a search to the Search screen, which lists each kind apart and searches files on request', async ({ page }) => {
  await page.goto('/#/home');
  await page.locator('body').press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox', { name: 'Search ERZA' }).fill('refund');
  await palette.getByRole('option', { name: /See all results for “refund”/ }).click();
  await expect(page.getByRole('heading', { name: 'Search', level: 1 })).toBeVisible();
  await expect(page.getByLabel('Search everything')).toHaveValue('refund');
  await expect(page.getByRole('region', { name: 'Messages' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Files' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Search files' }).click();
  await expect(page.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Files' })).toBeVisible();
});

test('the board holds numbered cards: added to To do, reviewed into Done, and removed without reusing numbers', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  const name = path.basename(fixtures().rich);
  const prefix = name.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4);
  await page.goto(`/#/work/${id}`);
  await expect(page.getByRole('heading', { name: 'Board', level: 1 })).toBeVisible();
  const box = page.getByLabel('New card');
  for (const text of ['Wire the refund rounding', 'Write the release notes']) {
    await box.fill(text);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('region', { name: 'To do' })).toContainText(text);
  }
  const todo = page.getByRole('region', { name: 'To do' });
  const first = todo.getByRole('listitem').filter({ hasText: 'Wire the refund rounding' });
  const number = (await first.locator('.font-mono').textContent())!.trim();
  expect(number).toMatch(new RegExp(`^${prefix}-[0-9]+$`));

  const items = ((await (await page.request.get('/api/projects', { headers: signedIn() })).json()) as { projects: { id: string; items: { id: string; text: string }[] }[] }).projects.find((p) => p.id === id)!.items;
  const card = items.find((i) => i.text === 'Wire the refund rounding')!;
  await page.request.patch(`/api/projects/${id}/items/${card.id}`, { headers: signedIn(), data: { status: 'in_review' } });
  await page.reload();
  const review = page.getByRole('region', { name: 'Review' });
  await expect(review).toContainText('Wire the refund rounding');
  await review.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByRole('region', { name: 'Done' })).toContainText('Wire the refund rounding');

  await page.getByRole('button', { name: `Remove ${number}` }).click();
  await expect(page.getByRole('region', { name: 'Done' })).not.toContainText('Wire the refund rounding');
  await box.fill('A third card');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(todo.getByRole('listitem').filter({ hasText: 'A third card' }).locator('.font-mono')).not.toHaveText(number);
});

test.describe('on a touch phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('every control on Home, the Inbox, Models and Settings is at least a finger wide and tall', async ({ page }) => {
    for (const url of ['/#/home', '/#/inbox', '/#/models', '/#/settings']) {
      await page.goto(url);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main button, main [role="tab"], main select, main summary, nav button')]
        // Layout size, not the painted box: a card still easing in is scaled for a moment.
        .map((el) => ({ el, r: { width: el.offsetWidth, height: el.offsetHeight } }))
        .filter(({ r }) => r.width > 0 && r.height > 0 && (r.width < 44 || r.height < 44))
        .map(({ el, r }) => `${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`));
      expect(small, url).toEqual([]);
    }
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';
import { openOptions, pickProject } from './project.ts';

// Change scenarios and layout resilience, against the real bridge with chosen responses rewritten in flight.
const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string; plain: string };

test.describe.configure({ mode: 'serial' });

// Through the request context, so the page itself first loads after the test has set its routes.
async function register(page: Page, folder: string): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: folder } });
  return ((await r.json()) as { project: { id: string } }).project.id;
}

// eslint-style any: the payloads are rewritten as plain JSON, on purpose outside the contract.
type Json = Record<string, any>;
async function rewrite(page: Page, url: RegExp | string, change: (body: Json) => unknown) {
  await page.route(url, async (route) => {
    try {
      const response = await route.fetch();
      await route.fulfill({ response, body: JSON.stringify(change(await response.json())) });
    } catch { /* the page moved on */ }
  });
}

// The button shows once the project has a conversation; before that the new chat is already open.
async function openNewChat(page: Page) {
  await expect(page.getByRole('region', { name: /^(New chat|Chat)$/ }).first()).toBeVisible();
  const button = page.getByRole('main').getByRole('button', { name: 'New chat' });
  if (await button.isVisible()) await button.click();
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const LONG = 'an-identifier-with-no-spaces-at-all-'.repeat(5);
const now = () => new Date().toISOString();

test('scenario A: a provider the web app has never heard of is offered with its own modes, caveat and capabilities', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await rewrite(page, '**/api/health', (h) => ({
    ...h,
    providers: [...h.providers, {
      id: 'echo', name: 'Echo Agent', defaultMode: 'default',
      modes: [{ value: 'default', label: 'Echo normally', note: 'Repeats the prompt once.' }, { value: 'careful', label: 'Echo carefully', note: 'Repeats it twice.' }],
      capabilities: { approvals: false, resume: false, cancel: true, hookEvents: false }, notes: [],
      notice: { title: 'Echo caveat', text: 'Echo is a test runtime.' }, executable: null, bundled: 'bundled with nothing', tool: { found: false, path: null, version: null },
    }],
  }));
  // The picker lists what the bridge offers as agents, so the unknown runtime is offered there too.
  await rewrite(page, '**/api/agents/choices', (r) => {
    const choices = (r as { choices: Json[] }).choices;
    const like = choices.find((c) => (c.profile as Json).builtin) as Json & { profile: Json };
    const echo = { ...like, profile: { ...like.profile, id: 'echo', runtime: 'echo', label: 'Echo Agent', model: null, modes: [{ value: 'default', label: 'Echo normally', note: 'Repeats the prompt once.' }, { value: 'careful', label: 'Echo carefully', note: 'Repeats it twice.' }] } };
    return { ...r, choices: [...choices, echo] };
  });
  let sent: unknown = null;
  await page.route('**/api/sessions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'This bridge has no runtime called echo.' }) });
  });
  await page.goto(`/#/sessions/${id}`);
  await openNewChat(page);
  await openOptions(page);
  await page.getByRole('button', { name: /^Agent:/ }).click();
  await page.getByRole('dialog', { name: 'Agent' }).getByRole('radio', { name: /^Echo Agent/ }).click();
  await page.getByRole('button', { name: /^Permissions:/ }).click();
  await page.getByRole('dialog', { name: 'Permissions' }).getByRole('radio', { name: /^Echo normally/ }).click();
  await expect(page.getByText('Echo caveat')).toBeVisible();
  await page.getByRole('button', { name: /^Permissions:/ }).click();
  await page.getByRole('dialog', { name: 'Permissions' }).getByRole('radio', { name: /^Echo carefully/ }).click();
  await page.getByRole('button', { name: 'About Echo Agent' }).click();
  const about = page.getByRole('dialog', { name: 'About Echo Agent' });
  await expect(about.getByText('Echo Agent cannot ask for approval here')).toBeVisible();
  await expect(about.getByText('Repeats it twice.')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByPlaceholder('Describe a task or ask a question').fill('hello');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('This bridge has no runtime called echo.')).toBeVisible();
  // skills: whatever this project has enabled at this point of the run; the shape is what matters here.
  expect(sent).toMatchObject({ projectId: id, provider: 'echo', prompt: 'hello', mode: 'careful' });
  expect(Array.isArray((sent as { skills?: unknown }).skills)).toBe(true);
  await expect(page.getByRole('navigation', { name: 'Main' })).toContainText('Echo Agent');
});

test('scenario D: extra fields are ignored, unknown states read as themselves, and a non-JSON answer is a contained error', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await rewrite(page, /\/api\/projects\/[^/]+\/(overview|report)$/, (o) => ({
    ...o,
    addedByALaterBridge: { nested: [1, 2, 3] },
    statuses: { ...o.statuses, doctor: 'half-baked', verification: 'quantum' },
    attention: [...o.attention, { severity: 'catastrophic', area: 'future', text: 'A severity this build has never seen' }],
    operations: [{ id: 'x', projectId: id, op: 'doctor', label: 'Run doctor', status: 'paused', message: 'Paused by a newer bridge.', startedAt: now(), endedAt: null, durationMs: null, exitCode: null, stdout: '', stderr: '', truncated: false, json: { errors: 'not a list' } }],
  }));
  await rewrite(page, /\/api\/sessions\?projectId=/, () => ({
    sessions: [{ id: 'ghost', provider: 'retired-runtime', projectId: id, projectName: 'x', root: 'x', title: 'From a newer bridge', status: 'hibernating', createdAt: now(), updatedAt: now(), providerSessionId: null, model: null, mode: 'm', turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0, extra: true }],
  }));
  await page.goto(`/#/overview/${id}`);
  const status = page.getByRole('region', { name: 'Status' });
  await expect(status.getByText('Half baked')).toBeVisible({ timeout: 60_000 });
  await expect(status.getByText('Quantum')).toBeVisible();
  await expect(page.getByText('A severity this build has never seen')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Catastrophic')).toBeVisible();
  await expect(page.getByText('Paused', { exact: true })).toBeVisible();

  await page.getByRole('region', { name: 'Current project' }).getByRole('button', { name: 'Chats', exact: true }).click();
  await expect(page.getByText('Hibernating')).toBeVisible();
  await expect(page.getByText('retired-runtime').first()).toBeVisible();

  await page.route(/\/api\/projects\/[^/]+\/tasks$/, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html>a proxy error page</html>' }));
  await page.getByRole('button', { name: 'Harness', exact: true }).click();
  await page.getByRole('tab', { name: /^Tasks/ }).click();
  await expect(page.getByText('The bridge answered with something that is not JSON.')).toBeVisible();
  await page.getByRole('button', { name: 'Knowledge', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Knowledge', level: 1 })).toBeVisible();
});

test('a health check that fails is reported where sessions are started, not left as "checking"', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await page.route('**/api/health', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Bridge error: probe failed' }) }));
  await page.goto(`/#/sessions/${id}`);
  await openNewChat(page);
  const problem = page.getByRole('region', { name: 'New chat' }).getByRole('alert');
  await expect(problem).toContainText('The agents could not be checked');
  await expect(problem).toContainText('Bridge error: probe failed');
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
});

test('scenario E: switching project while an answer is still on its way never shows the previous project', async ({ page }) => {
  const rich = await register(page, fixtures().rich);
  const plain = await register(page, fixtures().plain);
  let held = 0;
  await page.route(new RegExp(`/api/projects/${rich}/(overview|tasks|knowledge)$`), async (route) => {
    held++;
    await new Promise((r) => setTimeout(r, 2_500));
    try { await route.continue(); } catch { /* aborted by the switch */ }
  });
  for (const view of ['overview', 'tasks', 'knowledge']) {
    const before = held;
    await page.goto(`/#/${view}/${rich}`);
    // Screens load on demand: switch only once an answer is really on its way (Knowledge's search tab asks for none that is held).
    if (view !== 'knowledge') await expect.poll(() => held).toBeGreaterThan(before);
    await pickProject(page, path.basename(fixtures().plain));
    await page.waitForTimeout(3_500);
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Project', exact: true })).toContainText(path.basename(fixtures().plain));
    // The picker is closed, so the previous project's name shows nowhere on the page.
    // The new-chat box keeps every project's name in its closed list, so only what shows counts.
    await expect(page.getByText('checkout-service', { exact: true }).filter({ visible: true })).toHaveCount(0);
    await expect(page.getByText('Cart totals use the new tax table')).toHaveCount(0);
    await expect(page.getByText('confirm which tax table applies to gift cards')).toHaveCount(0);
  }
  await page.goto(`/#/overview/${plain}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('notes-site');
  expect(held).toBeGreaterThanOrEqual(2);
});

function stressTasks(n: number): Json[] {
  const states = ['active', 'review', 'blocked', 'draft', 'done', 'cancelled', 'claimed', 'teleporting'];
  const evidence = ['fresh', 'stale', 'failed', 'none', 'unknown', 'mysterious'];
  return Array.from({ length: n }, (_, i) => {
    const longest = i === 0;
    const id = `S-${900 + (i % 7)}/T-${String(i + 1).padStart(3, '0')}`;
    return {
      id, state: states[i % states.length], owner: longest ? `owner-${LONG}` : `owner-${i % 11}`,
      title: longest ? `${LONG} عنوان طويل جدا يختلط مع src/app/${LONG}/main.py ${LONG}` : `Task ${i + 1}: مهمة ${i} on src/module-${i}/index.ts`,
      evidence: { status: evidence[i % evidence.length], when: longest ? '2026-11-10 10:00' : null, recorded: longest ? 'f'.repeat(64) : null, current: longest ? 'e'.repeat(64) : null },
      tokens: longest ? 123_456_789 : i * 37, budget: longest ? 9_999_999_999 : 8_000,
      detail: {
        key: id, folder: `.agents/tasks/${LONG}/${id}`, fields: { worktree: `C:/${LONG}/${LONG}/worktree` },
        writes: [`src/${LONG}/**`, 'docs/a b.md'], needs: longest ? [`T-002: ${LONG}`, `S-999/T-404: missing`] : [], provides: [`api-${LONG}`], readsFirst: [],
        sections: [{ heading: `Goal ${LONG}`, text: `${LONG}\n${'سطر طويل '.repeat(40)}` }], accept: [`pwsh -File ${LONG}.ps1 -Arg ${LONG}`], reportSections: [],
      },
    };
  });
}

test('layout: long, mixed-direction and numerous content never forces sideways scrolling, at any width', async ({ page }) => {
  test.setTimeout(300_000);
  const rich = await register(page, fixtures().rich);
  await rewrite(page, /\/api\/projects\/[^/]+\/tasks$/, () => ({ reportAt: now(), tasks: stressTasks(300) }));
  await rewrite(page, /\/api\/projects\/[^/]+\/knowledge$/, (k) => ({
    ...k,
    handoff: Array.from({ length: 40 }, (_, i) => ({ id: `${LONG}${i}`, status: i % 4 === 0 ? 'archived-by-a-future-kit' : 'open', owner: `owner-${'x'.repeat(60)}`, next: `${i} قرار التقريب ${LONG} src/api/${LONG}/round.py`, updated: '2026-01-05', stale: i % 3 === 0 })),
  }));
  await rewrite(page, /\/api\/projects\/[^/]+\/(overview|report)$/, (o) => ({
    ...o,
    project: { ...o.project, name: `checkout-${LONG}`, path: `C:\\${LONG}\\${LONG}\\repo` },
    attention: Array.from({ length: 30 }, (_, i) => ({ severity: ['error', 'warning', 'info'][i % 3], area: `area-${LONG}`, text: `${LONG} ${i} مهمة متأخرة ${LONG}` })),
  }));
  const ready: Record<string, (p: Page) => Promise<void>> = {
    overview: (p) => expect(p.getByRole('heading', { name: 'Harness operations' })).toBeVisible({ timeout: 60_000 }),
    tasks: (p) => expect(p.getByRole('button', { name: /S-900\/T-001/ })).toBeVisible(),
    knowledge: async (p) => { await p.getByRole('tab', { name: 'Harness files' }).click(); await expect(p.getByRole('heading', { name: /^Handoff streams/ })).toBeVisible(); },
    sessions: (p) => expect(p.getByRole('region', { name: /^(New chat|Chat)$/ }).first()).toBeVisible(),
    projects: (p) => expect(p.getByRole('heading', { name: /^Your projects/ })).toBeVisible(),
  };
  for (const width of [320, 390, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [view, isReady] of Object.entries(ready)) {
      await page.goto(`/#/${view}/${rich}`);
      await isReady(page);
      expect(await sideways(page), `${view} at ${width}px`).toBeLessThanOrEqual(0);
    }
    await page.goto(`/#/tasks/${rich}`);
    await page.getByRole('button', { name: /S-900\/T-001/ }).click();
    const panel = page.getByRole('complementary', { name: 'Task S-900/T-001' });
    await expect(panel).toBeVisible();
    expect(await sideways(page), `task detail at ${width}px`).toBeLessThanOrEqual(0);
    // Nothing is cut for good: the full title is the strip's name and the panel's heading.
    await expect(panel.getByRole('heading', { level: 2 })).toContainText('عنوان طويل جدا');
    await expect(panel).toContainText('123456789 tokens of 9999999999');
  }
});

test('scale: a 5,000-event session opens with a bounded timeline, and 300 tasks render promptly', async ({ page }) => {
  test.setTimeout(180_000);
  const rich = await register(page, fixtures().rich);
  const at = now();
  const events: Json[] = [];
  for (let i = 0; events.length < 5_000; i++) {
    if (i % 3 === 0) { events.push({ kind: 'tool', phase: 'call', toolId: `t${i}`, name: 'Read', summary: `src/file-${i}.ts` }); events.push({ kind: 'tool', phase: 'result', toolId: `t${i}`, name: '', summary: '', output: 'x'.repeat(300) }); }
    else events.push({ kind: 'text', text: `step ${i}: ${'lorem ipsum '.repeat(30)}` });
  }
  events.push({ kind: 'result', ok: true, subtype: 'success', turns: 1 });
  events.forEach((e, i) => Object.assign(e, { seq: i + 1, at, turn: 1 }));
  const base = { provider: 'claude', projectId: rich, projectName: 'checkout-service', root: fixtures().rich, status: 'completed', createdAt: at, updatedAt: at, providerSessionId: 'p', model: null, mode: 'default', turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0 };
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: [{ ...base, id: 'small', title: 'Small session' }, { ...base, id: 'big', title: 'Big session' }] } }));
  await page.route('**/api/sessions/small', (route) => route.fulfill({ json: { session: { ...base, id: 'small', title: 'Small session', events: events.slice(-3) }, provider: null } }));
  await page.route('**/api/sessions/big', (route) => route.fulfill({ json: { session: { ...base, id: 'big', title: 'Big session', events }, provider: null } }));

  await page.goto(`/#/sessions/${rich}`);
  await expect(page.getByRole('heading', { name: 'Small session' })).toBeVisible();
  const entries = page.getByRole('list', { name: 'Chat events' }).locator(':scope > li');
  const opened = Date.now();
  await page.getByRole('button', { name: /Big session/ }).click();
  await expect(page.getByRole('heading', { name: 'Big session' })).toBeVisible();
  await expect(entries).toHaveCount(200);
  const openMs = Date.now() - opened;
  await page.getByRole('button', { name: /Show 200 earlier/ }).click();
  await expect(entries).toHaveCount(400);
  // Reference: rendering every entry at once, which is what the window avoids.
  const all = Date.now();
  while (await page.getByRole('button', { name: /earlier of/ }).count()) await page.getByRole('button', { name: /earlier of/ }).click();
  const total = await entries.count();
  const allMs = Date.now() - all;
  const heap = await page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0);

  await rewrite(page, /\/api\/projects\/[^/]+\/tasks$/, () => ({ reportAt: now(), tasks: stressTasks(300) }));
  const tasksStart = Date.now();
  await page.getByRole('button', { name: 'Harness', exact: true }).click();
  await page.getByRole('tab', { name: /^Tasks/ }).click();
  await expect(page.getByRole('button', { name: /S-905\/T-300/ })).toBeVisible();
  const tasksMs = Date.now() - tasksStart;
  const filterStart = Date.now();
  await page.getByPlaceholder('Search id, title, owner, paths').fill('مهمة 299');
  await expect(page.getByRole('button', { name: /T-300/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /T-150 / })).toHaveCount(0);
  const filterMs = Date.now() - filterStart;

  console.log(`PERF session 5001 events: first window of 200 entries in ${openMs} ms; all ${total} entries in ${allMs} ms (stepping by 200); JS heap ${Math.round(heap / 1e6)} MB`);
  console.log(`PERF tasks: 300 strips in ${tasksMs} ms; search filter in ${filterMs} ms`);
  expect(total).toBeGreaterThan(3_000);
  expect(openMs).toBeLessThan(3_000);
  expect(tasksMs).toBeLessThan(3_000);
});

test('projects are grouped by the area the person files them under, and back to one list when none has one', async ({ page }) => {
  const id = await register(page, fixtures().plain);
  const name = ((await (await page.request.get('/api/projects', { headers: signedIn() })).json()) as { projects: { id: string; name: string }[] }).projects.find((p) => p.id === id)!.name;
  await page.goto('/#/projects');
  await expect(page.getByRole('heading', { name: /^Your projects/ })).toBeVisible({ timeout: 60_000 });
  const edit = async (area: string) => {
    await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit project' });
    await dialog.getByLabel('Area').fill(area);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
  };
  await edit('Payments قسم');
  await expect(page.getByRole('heading', { name: /^Payments قسم/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Your projects/ })).toHaveCount(0);
  await edit('');
  await expect(page.getByRole('heading', { name: /^Your projects/ })).toBeVisible();
});

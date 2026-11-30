import fs from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { openOptions } from './project.ts';
import path from 'node:path';
import { signedIn } from './token.ts';
import { programsFound } from './health.ts';

// The chat flows of Sessions, against the real bridge with session data and the endpoints under test routed in flight.
const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string; plain: string };

test.describe.configure({ mode: 'serial' });
// A fake microphone, so recording runs without a device or a permission prompt.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['clipboard-read', 'clipboard-write', 'microphone'] });

async function register(page: Page, folder: string): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: folder } });
  return ((await r.json()) as { project: { id: string } }).project.id;
}

type Json = Record<string, any>;

async function mockSessions(page: Page, projectId: string, opts: { textEvents?: number } = {}) {
  const at = new Date().toISOString();
  let seq = 0;
  const ev = (e: Json) => ({ seq: ++seq, at, turn: 1, ...e });
  const filler = Array.from({ length: opts.textEvents ?? 0 }, (_, i) => ev({ kind: 'text', text: `Paragraph ${i}: ${'lorem ipsum '.repeat(30)}` }));
  const done = [
    ev({ kind: 'prompt', text: 'Add a rounding helper. استخدم التقريب المصرفي.' }),
    ev({ kind: 'tool', phase: 'call', toolId: 't1', name: 'Edit', summary: 'src/round.ts' }),
    ev({ kind: 'tool', phase: 'result', toolId: 't1', name: '', summary: '', output: 'ok' }),
    ...filler,
    ev({ kind: 'text', text: 'Done.\n\n```ts\nexport const round = (v: number) => Math.round(v * 100) / 100;\n```' }),
    ev({ kind: 'result', ok: true, subtype: 'success', turns: 2 }),
  ];
  const base = { provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0 };
  const sessions: Record<string, Json> = {
    done: { ...base, id: 'done', title: 'Add a rounding helper', status: 'completed', providerSessionId: 'p-done', mode: 'default', events: done },
    bypassed: { ...base, id: 'bypassed', title: 'Clean the build folder', status: 'running', providerSessionId: 'p-run', mode: 'bypassPermissions', dangerous: true, events: [ev({ kind: 'prompt', text: 'Clean the build folder' })] },
  };
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: Object.values(sessions).map(({ events, ...s }) => s) } }));
  await page.route(/\/api\/sessions\/(done|bypassed)$/, async (route) => {
    const id = route.request().url().split('/').pop()!;
    try {
      const health = await (await route.fetch({ url: new URL('/api/health', route.request().url()).href })).json();
      await route.fulfill({ json: { session: sessions[id], provider: health.providers.find((p: Json) => p.id === 'claude') ?? null } });
    } catch { /* a request the page dropped while it was in flight */ }
  });
  await page.route(/\/api\/sessions\/[^/]+\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }));
  const continued: Json[] = [];
  await page.route(/\/api\/sessions\/done\/continue$/, async (route) => {
    continued.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, json: { session: { ...sessions.done, events: [] } } });
  });
  return { continued };
}

test('a reply is sent with Enter, Shift+Enter breaks the line, and the last request can be edited and resent', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  const { continued } = await mockSessions(page, id);
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Add a rounding helper/ }).click();
  const session = page.getByRole('region', { name: 'Chat', exact: true });
  await expect(session.getByRole('heading', { name: 'Add a rounding helper' })).toBeVisible();

  const box = session.getByRole('form', { name: 'Message' }).locator('textarea');
  await box.fill('First line');
  await box.press('Shift+Enter');
  await box.pressSequentially('second line');
  await expect(box).toHaveValue('First line\nsecond line');
  await box.press('Enter');
  await expect.poll(() => continued.length).toBe(1);
  expect(continued[0]).toMatchObject({ prompt: 'First line\nsecond line' });
  await expect(box).toHaveValue('');

  await session.getByText('Add a rounding helper. استخدم التقريب المصرفي.').hover();
  await session.getByRole('button', { name: 'Edit & resend' }).click();
  const edited = session.getByRole('form', { name: 'Edit and resend' }).getByLabel('Edited request');
  await expect(edited).toHaveValue('Add a rounding helper. استخدم التقريب المصرفي.');
  await edited.fill('Add a rounding helper with tests');
  await edited.press('Enter');
  await expect.poll(() => continued.length).toBe(2);
  expect(continued[1]).toMatchObject({ prompt: 'Add a rounding helper with tests' });

  // Ctrl+Enter sends too.
  await box.fill('Third');
  // The resent turn reads as running until the session reloads; a reply can be sent once it has finished.
  await expect(session.getByRole('form', { name: 'Message' }).getByRole('button', { name: 'Send' })).toBeEnabled();
  await box.press('Control+Enter');
  await expect.poll(() => continued.length).toBe(3);
});

test('a running chat lists its events as list items only, its working line included', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id);
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('navigation', { name: 'Chats in this project' }).getByRole('button', { name: /Clean the build folder/ }).click();
  const events = page.getByRole('list', { name: 'Chat events' });
  await expect(events.getByRole('status').filter({ hasText: 'Working' })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include('[aria-label="Chat events"]').withRules(['list', 'listitem']).analyze();
  expect(violations).toEqual([]);
});

test('a reply and a code block copy their text', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id);
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Add a rounding helper/ }).click();
  const session = page.getByRole('region', { name: 'Chat', exact: true });
  await session.getByRole('button', { name: 'Copy code' }).click();
  await expect(session.getByRole('button', { name: 'Copy code' })).toContainText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('export const round = (v: number) => Math.round(v * 100) / 100;');
  await session.getByRole('button', { name: 'Copy reply' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Done.');
});

test('a long conversation opens at the latest message and offers a way back after scrolling up', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id, { textEvents: 40 });
  await page.goto(`/#/sessions/${id}`);
  // The newest conversation opens by itself; clicking it in the list would make Playwright scroll up to the button.
  await expect(page.getByRole('button', { name: /Add a rounding helper/ })).toHaveAttribute('aria-current', /.+/);
  const jump = page.getByRole('button', { name: 'Jump to latest' });
  await expect(page.getByRole('region', { name: 'Chat', exact: true }).getByText('Done', { exact: true })).toBeInViewport();
  await expect(jump).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(jump).toBeVisible();
  await jump.click();
  await expect(jump).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Chat', exact: true }).getByText('Done', { exact: true })).toBeInViewport();
});

test('a dangerous mode is marked, asks before sending, and a bypassed session carries a warning', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await programsFound(page);
  await mockSessions(page, id);
  let sent: Json | null = null;
  await page.route('**/api/sessions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 400, json: { error: 'Stopped by the test.' } });
  });
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('main').getByRole('button', { name: 'New chat' }).click();
  const chat = page.getByRole('region', { name: 'New chat' });
  await openOptions(page);
  // Auto picks the agent, and so its modes, only once the task is written.
  await expect(chat.getByRole('button', { name: 'Permissions follow the agent' })).toBeDisabled();
  // Auto's own pick is covered below; here the agent is chosen so the test does not lean on what routing finds.
  await openOptions(page);
  await chat.getByRole('button', { name: /^Agent:/ }).click();
  await page.getByRole('dialog', { name: 'Agent' }).getByRole('radio', { name: /^Claude Code/ }).click();
  await chat.getByRole('button', { name: /^Permissions:/ }).click();
  const modes = page.getByRole('dialog', { name: 'Permissions' });
  await expect(modes.getByRole('radio').last()).toHaveAccessibleName(/Bypass permissions/);
  await modes.getByRole('radio', { name: /Bypass permissions/ }).click();
  await expect(chat.getByText('Permissions bypassed', { exact: true }).first()).toBeVisible();
  await chat.getByPlaceholder('Describe a task or ask a question').fill('Delete the build folder');
  await page.keyboard.press('Enter');
  const confirm = page.getByRole('dialog', { name: 'Send with permissions bypassed?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  expect(sent).toBeNull();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Send with permissions bypassed?' }).getByRole('button', { name: 'Send anyway' }).click();
  await expect(page.getByText('Stopped by the test.')).toBeVisible();
  expect(sent).toMatchObject({ provider: 'claude', mode: 'bypassPermissions', prompt: 'Delete the build folder', confirmDangerous: true });
  await chat.getByPlaceholder('Describe a task or ask a question').fill('');

  await page.getByRole('button', { name: /Clean the build folder/ }).click();
  const session = page.getByRole('region', { name: 'Chat', exact: true });
  await expect(session.getByText('Permissions bypassed.')).toBeVisible();
  await expect(session.getByRole('button', { name: 'Stop' })).toBeVisible();
});

test('Auto shows its pick and why before sending, and the request goes to that agent', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id);
  let sent: Json | null = null;
  await page.route('**/api/sessions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 400, json: { error: 'Stopped by the test.' } });
  });
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('main').getByRole('button', { name: 'New chat' }).click();
  const chat = page.getByRole('region', { name: 'New chat' });
  await openOptions(page);
  await chat.getByRole('button', { name: /^Agent:/ }).click();
  const agents = page.getByRole('dialog', { name: 'Agent' });
  await expect(agents.getByRole('radio').first()).toHaveAccessibleName(/^Auto/);
  await agents.getByRole('radio', { name: /^Auto/ }).click();
  await chat.getByPlaceholder('Describe a task or ask a question').fill('how does the rounding helper work?');
  await expect(chat.getByRole('status').filter({ hasText: /^Auto: .+ (because|This reads as) / })).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Enter');
  await expect(page.getByText('Stopped by the test.')).toBeVisible();
  expect(sent).toMatchObject({ provider: 'claude', prompt: 'how does the rounding helper work?' });
  await chat.getByPlaceholder('Describe a task or ask a question').fill('');
});

test('Auto plus bypass permissions still asks before sending, and Enter while Auto decides is kept', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id);
  let sent: Json | null = null;
  await page.route('**/api/sessions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 400, json: { error: 'Stopped by the test.' } });
  });
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let hold = false;
  await page.route('**/api/agents/auto', async (route) => { if (hold) await held; await route.fallback(); });
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('main').getByRole('button', { name: 'New chat' }).click();
  const chat = page.getByRole('region', { name: 'New chat' });
  await openOptions(page);
  await chat.getByRole('button', { name: /^Agent:/ }).click();
  await page.getByRole('dialog', { name: 'Agent' }).getByRole('radio', { name: /^Auto/ }).click();
  // Auto picks the agent, and so its modes, only once a task is written.
  await chat.getByPlaceholder('Describe a task or ask a question').fill('Tidy the build folder');
  await chat.getByRole('button', { name: /^Permissions:/ }).click();
  await page.getByRole('dialog', { name: 'Permissions' }).getByRole('radio', { name: /Bypass permissions/ }).click();
  await expect(chat.getByText('Permissions bypassed', { exact: true }).first()).toBeVisible();
  hold = true;
  await chat.getByPlaceholder('Describe a task or ask a question').fill('Delete the build folder');
  await page.keyboard.press('Enter');
  await expect(chat.getByText(/Auto is choosing/)).toBeVisible();
  expect(sent).toBeNull();
  release();
  const confirm = page.getByRole('dialog', { name: 'Send with permissions bypassed?' });
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  expect(sent).toBeNull();
  await confirm.getByRole('button', { name: 'Send anyway' }).click();
  await expect(page.getByText('Stopped by the test.')).toBeVisible();
  expect(sent).toMatchObject({ mode: 'bypassPermissions', prompt: 'Delete the build folder', confirmDangerous: true });
  await chat.getByPlaceholder('Describe a task or ask a question').fill('');
});

test('the microphone records and reports a transcription service that is not set up, with a way to Models', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id);
  const status = (transcription: string) => page.route('**/api/voice/status', (route) => route.fulfill({ json: { whisper: { managed: false, model: null, models: [] }, piper: { bin: false, ar: false, en: false }, replyVoice: 'browser', transcription } }));
  await status('ready');
  let contentType = '';
  await page.route('**/api/voice/transcribe', async (route) => {
    contentType = route.request().headers()['content-type'] ?? '';
    await route.fulfill({ status: 503, json: { error: 'No speech-to-text model is set up.' } });
  });
  // A steady tone stands in for a voice: a silent recording is never sent, and the fake device is nearly silent.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.5;
      const out = ctx.createMediaStreamDestination();
      tone.connect(gain).connect(out);
      tone.start();
      return out.stream;
    };
  });
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('main').getByRole('button', { name: 'New chat' }).click();
  const chat = page.getByRole('region', { name: 'New chat' });
  await chat.getByRole('button', { name: 'Speak a message' }).click();
  await expect(chat.getByRole('button', { name: /Stop recording/ })).toBeVisible();
  await page.waitForTimeout(1_200);
  await chat.getByRole('button', { name: /Stop recording/ }).click();
  await expect(chat.getByRole('form', { name: 'Message' }).getByRole('alert')).toContainText('No speech-to-text model is set up.');
  expect(contentType).toMatch(/^audio\//);
  await chat.getByRole('button', { name: 'Open Models' }).click();
  await expect(page.getByRole('heading', { name: 'Models', level: 1 })).toBeVisible();
});

test('the microphone does not record while speech-to-text is not set up, and says so with a way to Models', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id);
  let uploads = 0;
  await page.route('**/api/voice/status', (route) => route.fulfill({ json: { whisper: { managed: false, model: null, models: [] }, piper: { bin: false, ar: false, en: false }, replyVoice: 'browser', transcription: 'not-set-up' } }));
  await page.route('**/api/voice/transcribe', (route) => { uploads++; return route.fulfill({ status: 503, json: { error: 'x' } }); });
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('main').getByRole('button', { name: 'New chat' }).click();
  const chat = page.getByRole('region', { name: 'New chat' });
  const mic = chat.getByRole('button', { name: 'Speak a message' });
  await expect(mic).toHaveAttribute('title', 'Speech-to-text is not set up yet. Set it up in Models.');
  await mic.click();
  await expect(chat.getByRole('form', { name: 'Message' }).getByRole('alert')).toContainText('Speech-to-text is not set up yet. Set it up in Models.');
  await expect(chat.getByRole('button', { name: /Stop recording/ })).toHaveCount(0);
  expect(uploads).toBe(0);
  await chat.getByRole('button', { name: 'Open Models' }).click();
  await expect(page.getByRole('heading', { name: 'Models', level: 1 })).toBeVisible();
});

test('the microphone says the service is starting when the managed speech-to-text is unreachable', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id);
  await page.route('**/api/voice/status', (route) => route.fulfill({ json: { whisper: { managed: true, model: null, models: [] }, piper: { bin: false, ar: false, en: false }, replyVoice: 'browser', transcription: 'unreachable' } }));
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('main').getByRole('button', { name: 'New chat' }).click();
  const chat = page.getByRole('region', { name: 'New chat' });
  await chat.getByRole('button', { name: 'Speak a message' }).click();
  await expect(chat.getByRole('form', { name: 'Message' }).getByRole('alert')).toContainText('Speech-to-text is starting or stopped; try again in a moment.');
});

test('the microphone offers to set up speech-to-text, asks once, and shows progress', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id);
  let phase = 'offer';
  let percent = 0;
  let posts = 0;
  const speech = () => ({ phase, percent, bytes: 583_000_000, error: null });
  await page.route('**/api/voice/status', (route) => route.fulfill({ json: { whisper: { managed: false, model: null, models: [] }, piper: { bin: false, ar: false, en: false }, replyVoice: 'browser', transcription: phase === 'ready' ? 'ready' : phase === 'offer' ? 'not-set-up' : 'preparing', speech: speech() } }));
  await page.route('**/api/voice/speech/setup', (route) => { posts++; phase = 'downloading'; percent = 45; return route.fulfill({ json: speech() }); });
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('main').getByRole('button', { name: 'New chat' }).click();
  const chat = page.getByRole('region', { name: 'New chat' });
  await chat.getByRole('button', { name: 'Speak a message' }).click();
  const notice = chat.getByRole('form', { name: 'Message' }).getByRole('alert');
  await expect(notice).toContainText('a one-time download of about 583 MB');
  expect(posts).toBe(0);
  await notice.getByRole('button', { name: 'Set up' }).click();
  await expect(notice).toContainText('Getting speech-to-text ready: 45%');
  phase = 'ready';
  await expect(notice).toContainText('Speech-to-text is ready', { timeout: 10_000 });
  expect(posts).toBe(1);
});

test('a finished conversation switches to the other runtime and opens the new session', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id);
  let body: Json | null = null;
  let answer: 'missing' | 'ok' = 'missing';
  await page.route(/\/api\/sessions\/done\/handoff$/, async (route) => {
    body = route.request().postDataJSON();
    if (answer === 'missing') return route.fulfill({ status: 404, json: { error: 'Not found' } });
    await route.fulfill({ status: 201, json: { session: { id: 'done', provider: 'codex', title: 'Switched' } } });
  });
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Add a rounding helper/ }).click();
  const session = page.getByRole('region', { name: 'Chat', exact: true });
  await session.getByRole('form', { name: 'Message' }).locator('textarea').fill('Carry on with the tests');
  await session.getByRole('button', { name: 'Switch to Codex' }).click();
  const dialog = page.getByRole('dialog', { name: 'Continue in Codex' });
  await expect(dialog).toContainText('Carry on with the tests');
  await dialog.getByRole('button', { name: 'Switch', exact: true }).click();
  await expect(dialog).toContainText('This bridge cannot switch a chat to another agent yet.');
  answer = 'ok';
  await dialog.getByRole('button', { name: 'Switch', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(body).toMatchObject({ provider: 'codex', prompt: 'Carry on with the tests' });
});

test('messages written while a turn runs wait above the box and go as one reply when it completes, or stay when it fails', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  await mockSessions(page, id);
  const at = new Date().toISOString();
  const base = { provider: 'claude', projectId: id, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0, mode: 'default' };
  const status: Record<string, string> = { working: 'running', failing: 'running' };
  const make = (sid: string, title: string) => ({ ...base, id: sid, title, status: status[sid], providerSessionId: `p-${sid}`, events: [{ seq: 1, at, turn: 1, kind: 'prompt', text: title }] });
  const gates: Record<string, () => void> = {};
  const opened = { working: new Promise<void>((r) => { gates.working = r; }), failing: new Promise<void>((r) => { gates.failing = r; }) };
  const continued: Json[] = [];
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: [make('working', 'Finish the report'), make('failing', 'Fix the build')].map(({ events, ...s }) => s) } }));
  await page.route(/\/api\/sessions\/(working|failing)$/, async (route) => {
    const sid = route.request().url().split('/').pop()!;
    try {
      const health = await (await route.fetch({ url: new URL('/api/health', route.request().url()).href })).json();
      await route.fulfill({ json: { session: make(sid, sid === 'working' ? 'Finish the report' : 'Fix the build'), provider: health.providers.find((p: Json) => p.id === 'claude') ?? null } });
    } catch { /* dropped by the page */ }
  });
  await page.route(/\/api\/sessions\/(working|failing)\/stream/, async (route) => {
    const sid = /sessions\/(\w+)\/stream/.exec(route.request().url())![1] as 'working' | 'failing';
    if (status[sid] !== 'running') return route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' });
    await opened[sid];
    status[sid] = sid === 'working' ? 'completed' : 'failed';
    await route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: `${JSON.stringify({ seq: 2, at, turn: 1, kind: 'status', status: status[sid] })}\n` }).catch(() => {});
  });
  await page.route(/\/api\/sessions\/(working|failing)\/continue$/, async (route) => {
    continued.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, json: { session: {} } });
  });

  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Finish the report/ }).click();
  const session = page.getByRole('region', { name: 'Chat', exact: true });
  const composer = session.getByRole('form', { name: 'Message' });
  const box = composer.locator('textarea');
  const queued = composer.getByRole('list', { name: 'Queued messages' });
  await expect(composer.getByRole('button', { name: 'Stop' })).toBeVisible();

  await box.fill('Also add tests');
  await box.press('Enter');
  await box.fill('ثم سجل التغييرات');
  await composer.getByRole('button', { name: 'Send' }).click();
  await expect(queued.getByRole('listitem')).toHaveText(['Edit queued message: Also add tests', 'Edit queued message: ثم سجل التغييرات']);
  await expect(composer.getByText('Queued — sends when this turn ends')).toBeVisible();
  await expect(box).toHaveValue('');

  await queued.getByRole('button', { name: /Also add tests/ }).click();
  await expect(box).toHaveValue('Also add tests');
  await expect(box).toBeFocused();
  await box.press('Enter');
  await queued.getByRole('button', { name: 'Remove queued message 1' }).focus();
  await page.keyboard.press('Enter');
  await expect(queued.getByRole('listitem')).toHaveText(['Edit queued message: Also add tests']);
  await box.fill('Then update the changelog');
  await box.press('Enter');

  await page.reload();
  await page.getByRole('button', { name: /Finish the report/ }).click();
  await expect(queued.getByRole('listitem')).toHaveCount(2);
  expect(continued).toHaveLength(0);
  gates.working!();
  await expect.poll(() => continued.length).toBe(1);
  expect(continued[0]).toMatchObject({ prompt: 'Also add tests\n\nThen update the changelog' });
  await expect(queued).toBeHidden();

  await page.getByRole('button', { name: /Fix the build/ }).click();
  await box.fill('Try the other fix');
  await box.press('Enter');
  gates.failing!();
  await expect(composer.getByText('The turn failed, so this was not sent.')).toBeVisible();
  await expect(queued.getByRole('listitem')).toHaveCount(1);
  expect(continued).toHaveLength(1);
  await composer.getByRole('button', { name: 'Send now' }).click();
  await expect.poll(() => continued.length).toBe(2);
  expect(continued[1]).toMatchObject({ prompt: 'Try the other fix' });
  await expect(queued).toBeHidden();
});

test('files are attached in place from the paperclip or @, shown as chips, and listed under the message that is sent', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  const { continued } = await mockSessions(page, id);
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Add a rounding helper/ }).click();
  const session = page.getByRole('region', { name: 'Chat', exact: true });
  const composer = session.getByRole('form', { name: 'Message' });
  const box = composer.locator('textarea');
  await box.fill('Compare these');

  await composer.getByRole('button', { name: 'Attach files' }).click();
  const picker = page.getByRole('dialog', { name: 'Attach files' });
  const find = picker.getByRole('combobox', { name: 'Find a file in this project' });
  await expect(find).toBeFocused();
  await find.fill('README');
  const readme = picker.getByRole('option', { name: /^README\.md/ });
  await expect(readme).toBeVisible({ timeout: 60_000 });
  await readme.click();
  await expect(readme).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('Compare these');
  const chips = composer.getByRole('list', { name: 'Attached files' });
  await expect(chips.getByRole('listitem')).toHaveCount(1);
  await expect(page.url()).toContain('#/sessions/');

  await box.press('End');
  await box.pressSequentially(' @');
  await expect(picker).toBeVisible();
  await find.fill('fixture');
  await expect(picker.getByRole('option').first()).toBeVisible({ timeout: 30_000 });
  await expect(picker.getByRole('option', { name: /^README\.md/ })).toContainText('attached');
  const other = picker.getByRole('option').filter({ hasNotText: /^README\.md/ }).first();
  await other.click();
  await expect(other).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(box).toHaveValue('Compare these ');
  await expect(chips.getByRole('listitem')).toHaveCount(2);
  await chips.getByRole('button', { name: /^Remove / }).nth(1).click();

  await box.press('Enter');
  await expect.poll(() => continued.length).toBe(1);
  expect(continued[0].prompt).toBe('Compare these\n\nSources to read (open these files yourself; nothing is pasted here):\n- README.md\n');
  await expect(chips).toBeHidden();
});

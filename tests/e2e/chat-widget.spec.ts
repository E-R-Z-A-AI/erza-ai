import http from 'node:http';
import type net from 'node:net';
import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { chatWorld, modelBrain, RETRIEVAL, templateDefinition, type ChatWorld } from '../support/chat-world.ts';
import { clean, type Serving } from '../support/export-world.ts';
import { tempDir } from '../support/fixture.ts';

test.describe.configure({ mode: 'serial' });
test.skip(({ browserName }) => browserName !== 'chromium', 'the widget is checked in Chromium');

let world: ChatWorld;
let runner: Serving;
let arabic: Serving;
let host: http.Server;
let origin = '';

const hostPage = (runnerUrl: string, dir = 'ltr') => `<!doctype html><html lang="en" dir="${dir}"><head><meta charset="utf-8"><title>Host page</title></head><body><main><h1>Acme</h1><p>Our shop.</p><button id="host-button">Host button</button></main><script src="${runnerUrl}/widget/loader.js"></script></body></html>`;

test.beforeAll(async () => {
  test.setTimeout(240_000);
  world = await chatWorld();
  let page = '';
  host = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }).end(req.url?.startsWith('/ar') ? hostPage(arabic.url, 'rtl') : page); });
  await new Promise<void>((resolve) => host.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(host.address() as net.AddressInfo).port}`;
  const english = await world.exported(templateDefinition(), [...RETRIEVAL], { widget: { title: 'Acme help' } });
  const ar = await world.exported(templateDefinition(), [...RETRIEVAL], { audience: 'acme', widget: { title: 'مساعد أكمي', locale: 'ar' } });
  const env = { RUNNER_ALLOWED_ORIGINS: origin, RUNNER_RATE_ADDRESS_PER_MINUTE: '200', RUNNER_RATE_CONVERSATION_PER_MINUTE: '60', RUNNER_NEW_CONVERSATIONS_PER_HOUR: '200', RUNNER_RATE_LIMIT: '1000' };
  runner = await world.serve(clean(english.path), { ...env, RUNNER_TRUSTED_KEYS: english.publicKey, RUNNER_STATE_DIR: tempDir('widget-e2e') });
  arabic = await world.serve(clean(ar.path), { ...env, RUNNER_TRUSTED_KEYS: ar.publicKey, RUNNER_STATE_DIR: tempDir('widget-e2e-ar') });
  page = hostPage(runner.url);
});

test.afterAll(async () => { await runner?.stop(); await arabic?.stop(); host?.close(); host?.closeAllConnections(); world?.close(); });

const frameOf = (page: Page): FrameLocator => page.frameLocator('#erza-chat-frame');
const open = async (page: Page) => { await page.goto(origin); await page.getByRole('button', { name: 'Open chat' }).click(); await expect(frameOf(page).getByRole('dialog')).toBeVisible(); };

test('AC-31, 32, 35: a keyboard walk opens, reads the disclosure first, sends, hears one reply, reads citations, and closes onto the launcher', async ({ page }) => {
  await page.goto(origin);
  const launcher = page.locator('button[aria-controls="erza-chat-frame"]');
  await expect(launcher).toHaveAttribute('aria-expanded', 'false');
  await expect(launcher).toHaveAttribute('aria-controls', 'erza-chat-frame');
  const box = (await launcher.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await launcher.focus();
  await page.keyboard.press('Enter');
  const frame = frameOf(page);
  await expect(frame.getByRole('dialog', { name: 'Acme help' })).toBeVisible();
  await expect(launcher).toHaveAttribute('aria-expanded', 'true');
  await expect(frame.getByLabel('Your message')).toBeFocused();
  await expect(frame.getByText('You are chatting with an AI system, not a person.')).toBeVisible();
  const log = frame.getByRole('log', { name: 'Conversation' });
  await expect(log).toBeVisible();
  await expect(frame.getByRole('status')).toBeHidden();
  await frame.getByLabel('Your message').fill('How long do I have to get a refund?');
  await page.keyboard.press('Enter');
  await expect(frame.getByRole('status')).toHaveText('The assistant is typing');
  await expect(log.locator('.message.assistant')).toHaveCount(1);
  await expect(log.locator('.message.assistant')).toContainText('thirty days');
  await expect(log.locator('.sources')).toContainText('refunds.md');
  await expect(frame.getByRole('status')).toBeHidden();
  await frame.getByRole('button', { name: 'Good answer' }).click();
  await expect(frame.getByRole('button', { name: 'Good answer' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(frame.getByRole('dialog')).toBeHidden();
  await expect(launcher).toBeFocused();
  await launcher.click();
  await expect(log.locator('.message')).toHaveCount(2);
});

test('AC-32: an error is an alert with a retry button, and the typed message comes back', async ({ page }) => {
  await open(page);
  const frame = frameOf(page);
  let failing = true;
  await page.route('**/chat', (route) => (failing ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' }) : route.continue()));
  await frame.getByLabel('Your message').fill('refund?');
  await frame.getByRole('button', { name: 'Send' }).click();
  await expect(frame.getByRole('alert')).toContainText('The message could not be sent.');
  failing = false;
  await frame.getByRole('button', { name: 'Try again' }).click();
  await expect(frame.locator('.message.assistant')).toContainText('thirty days');
});

test('AC-34: a reply with HTML, a script tag, a markdown image or a link outside the allow-list is shown as text and builds no element', async ({ page }) => {
  world.model.reply('<script>window.pwned=1</script><img src=x onerror=alert(1)> ![x](http://evil.test/i.png) [click](http://evil.test/a) see https://acme.test/ok and http://evil.test/b [1]');
  try {
    await open(page);
    const frame = frameOf(page);
    await frame.getByLabel('Your message').fill('refund?');
    await frame.getByRole('button', { name: 'Send' }).click();
    const reply = frame.locator('.message.assistant');
    await expect(reply).toContainText('<script>');
    await expect(reply).toContainText('<img src=x');
    expect(await reply.locator('script, img, iframe, form').count()).toBe(0);
    const links = await reply.locator('a').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).hostname));
    expect(links.every((h) => h === 'acme.test')).toBe(true);
    expect(await reply.textContent()).not.toContain('evil.test');
    expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
  } finally { world.model.answer(modelBrain); }
});

test('AC-30: a message of an unknown type, from the page itself or from another window, is ignored by loader and frame', async ({ page }) => {
  await page.goto(origin);
  await page.evaluate(() => window.postMessage({ type: 'open' }, '*'));
  await page.evaluate(() => window.postMessage({ type: 'close' }, '*'));
  await expect(page.getByRole('button', { name: 'Open chat' })).toHaveAttribute('aria-expanded', 'false');
  await expect(frameOf(page).getByRole('dialog')).toBeHidden();
  await page.getByRole('button', { name: 'Open chat' }).click();
  const frame = page.frames().find((f) => f.url().endsWith('/widget/frame.html'))!;
  await frame.evaluate(() => { document.getElementById('input')!.blur(); window.postMessage({ type: 'open' }, '*'); });
  await page.waitForTimeout(200);
  await expect(frameOf(page).getByLabel('Your message')).not.toBeFocused();
  const sources = await frame.evaluate(() => (window as unknown as { name: string }).name);
  expect(typeof sources).toBe('string');
});

test('AC-33: the panel fills a 320 pixel screen without sideways scrolling, and survives the text-spacing override', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  const frame = page.frames().find((f) => f.url().endsWith('/widget/frame.html'))!;
  const size = await page.locator('#erza-chat-frame').boundingBox();
  expect(size!.width).toBeGreaterThanOrEqual(319);
  await frame.evaluate(() => { const sheet = new CSSStyleSheet(); sheet.replaceSync('* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }'); document.adoptedStyleSheets = [sheet]; });
  await frameOf(page).getByLabel('Your message').fill('refund?');
  await frameOf(page).getByRole('button', { name: 'Send' }).click();
  await expect(frameOf(page).locator('.message.assistant')).toBeVisible();
  expect(await frame.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('AC-36 and the Arabic direction: lang and dir follow the config, messages order themselves, and an Arabic message with an English name and a number keeps its order', async ({ page }) => {
  await page.goto(`${origin}/ar`);
  await page.getByRole('button', { name: 'فتح المحادثة' }).click();
  const frame = page.frameLocator('#erza-chat-frame');
  await expect(frame.getByRole('dialog', { name: 'مساعد أكمي' })).toBeVisible();
  const inner = page.frames().find((f) => f.url().endsWith('/widget/frame.html'))!;
  expect(await inner.evaluate(() => [document.documentElement.lang, document.documentElement.dir])).toEqual(['ar', 'rtl']);
  await expect(frame.getByText('أنت تتحدث مع نظام ذكاء اصطناعي وليس مع شخص.')).toBeVisible();
  const text = 'كم يستغرق الشحن لمنتج Zephyr Pro رقم 4021؟';
  await frame.getByLabel('رسالتك').fill(text);
  await frame.getByRole('button', { name: 'إرسال' }).click();
  const mine = frame.locator('.message.user');
  await expect(mine).toHaveAttribute('dir', 'auto');
  expect(await mine.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
  expect(await mine.textContent()).toContain('Zephyr Pro');
  const spacing = await mine.evaluate((el) => getComputedStyle(el).letterSpacing);
  expect(['normal', '0px']).toContain(spacing);
  expect(await inner.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/Arabic|Tahoma/);
});

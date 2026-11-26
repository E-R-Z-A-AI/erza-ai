import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const PROVIDER = { id: 'ollama-here', label: 'Ollama here', protocol: 'ollama', implicit: null, models: ['llama3.2', 'qwen3'] };

async function mockModels(page: Page, ready: boolean) {
  const puts: unknown[] = [];
  const base = await (await page.request.get('/api/models')).json();
  const shape = () => {
    const body = structuredClone(base);
    for (const c of body.categories) if (c.category === 'chat') {
      Object.assign(c, { ready, host: ready ? 'localhost' : null, protocols: ['ollama'], avoid: [], subscriptions: ready ? [{ runtime: 'claude', label: 'Claude subscription' }] : [] });
      Object.assign(c.settings, ready ? { providerId: PROVIDER.id, model: 'llama3.2', adapter: 'ollama' } : { providerId: '', model: '' });
    }
    return body;
  };
  await page.route('**/api/models', async (route) => (route.request().method() === 'GET' ? route.fulfill({ json: shape() }) : route.fallback()));
  await page.route('**/api/models/chat', async (route) => {
    puts.push({ method: route.request().method(), body: route.request().postDataJSON() });
    await route.fulfill({ json: shape() });
  });
  await page.route('**/api/providers', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const body = ready ? { providers: [PROVIDER], presets: [], storedKeys: false } : { providers: [], presets: [], storedKeys: false };
    await route.fulfill({ json: body });
  });
  return puts;
}

async function speechOn(page: Page) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.removeItem('acc-told-speak-hint'); localStorage.removeItem('acc-speak-answers'); }
    localStorage.setItem('acc-first-run-skipped', '1');
    (window as any).SpeechSynthesisUtterance ??= class {};
    (window as any).speechSynthesis ??= { getVoices: () => [], speak() {}, cancel() {}, addEventListener() {}, removeEventListener() {} };
  });
}

test('the Home composer shows the chat model and switches it through the Models route', async ({ page }) => {
  await speechOn(page);
  const puts = await mockModels(page, true);
  await page.goto('/#/home');
  const control = page.getByRole('button', { name: 'Chat model: llama3.2' });
  await expect(control).toBeVisible();
  await control.click();
  const pop = page.getByRole('dialog', { name: 'Choose the chat model' });
  await pop.getByRole('button', { name: 'qwen3' }).click();
  await expect.poll(() => puts).toEqual([{ method: 'PUT', body: { providerId: 'ollama-here', model: 'qwen3' } }]);
  await control.click();
  await pop.getByRole('button', { name: 'Claude subscription' }).click();
  await expect.poll(() => puts.length).toBe(2);
  expect((puts[1] as any).body).toEqual({ adapter: 'subscription', url: 'cli://claude', providerId: '', keyEnv: '' });
});

test('with no chat model the control offers Set up a model, which opens Models', async ({ page }) => {
  await speechOn(page);
  await mockModels(page, false);
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Chat model: not set up' }).click();
  await page.getByRole('dialog', { name: 'Choose the chat model' }).getByRole('button', { name: 'Set up a model' }).click();
  await expect(page).toHaveURL(/#\/models/);
});

test('the speaker says what it does, and the first typed message gets a one-time hint', async ({ page }) => {
  await speechOn(page);
  await mockModels(page, true);
  await page.route('**/api/assistant/route', (route) => route.fulfill({ json: { decision: { route: 'answer', confidence: 0.9, reason: 'hi' }, answer: { text: 'Hello.', sources: [] } } }));
  await page.goto('/#/home');
  const speaker = page.getByRole('button', { name: 'Read answers aloud: off' });
  await speaker.hover();
  await expect(page.getByText('Read answers aloud: off', { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Turn this on to hear ERZA's answers")).toHaveCount(0);
  const box = page.getByLabel('Ask ERZA');
  await box.fill('hi'); await box.press('Enter');
  const hint = page.getByText("Turn this on to hear ERZA's answers");
  await expect(hint).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss the hint' }).click();
  await expect(hint).toHaveCount(0);
  await box.fill('again'); await box.press('Enter');
  await expect(page.getByRole('list', { name: 'Your conversation with ERZA' })).toContainText('again');
  await expect(hint).toHaveCount(0);
  await page.reload();
  await box.fill('third'); await box.press('Enter');
  await expect(hint).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Read answers aloud: off' })).toHaveAttribute('aria-pressed', 'false');
});

test('axe finds nothing serious on Home with the control and the hint open, at desktop and phone width', async ({ page }) => {
  await speechOn(page);
  await mockModels(page, true);
  await page.route('**/api/assistant/route', (route) => route.fulfill({ json: { decision: { route: 'answer', confidence: 0.9, reason: 'hi' }, answer: { text: 'Hello.', sources: [] } } }));
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 780 }]) {
    await page.setViewportSize(size);
    await page.goto('/#/home');
    await page.evaluate(() => { localStorage.removeItem('acc-told-speak-hint'); });
    await page.reload();
    const box = page.getByLabel('Ask ERZA');
    await box.fill('hi'); await box.press('Enter');
    const hint = page.getByText("Turn this on to hear ERZA's answers");
    await expect(hint).toBeVisible();
    const bounds = await hint.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(size.width);
    const control = page.getByRole('button', { name: /^Chat model:/ });
    await expect(control).toBeVisible();
    const c = await control.boundingBox();
    expect(c!.x + c!.width).toBeLessThanOrEqual(size.width);
    await control.click();
    await expect(page.getByRole('dialog', { name: 'Choose the chat model' })).toBeVisible();
    await page.waitForTimeout(600);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
  }
});

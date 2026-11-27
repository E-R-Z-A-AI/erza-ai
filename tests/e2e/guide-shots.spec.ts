import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { seedDashboardHistory } from '../support/dashboard-history.ts';
import { removeTree } from '../support/fixture.ts';
import { stdioFixture, writeClaudeConfig } from '../support/library.ts';
import { launchServer, type ServerProcess } from '../support/server-process.ts';
import { pickProject } from './project.ts';
import { pairPage } from './token.ts';

const ON = process.env.ACC_GUIDE_SHOTS === '1';
const OUT = process.env.ACC_GUIDE_SHOTS_OUT ?? path.join(import.meta.dirname, '..', '..', 'docs', 'assets');
const scratch = path.join(import.meta.dirname, '..', '..', '.acc-test', `e2e-guide-shots`);
const WIDE = { width: 1600, height: 1000 };
const DASHBOARD = { width: 1440, height: 900 };

const MASKS: [RegExp, string][] = [
  [/[A-Za-z]:[\\/][^\s"'<>]*?seed-projects[\\/]/g, 'C:\\work\\'],
  [/[A-Za-z]:[\\/](?:Users[\\/][^\\/\s"'<>]+|erza|repos)[^\s"'<>]*/gi, 'C:\\work\\project'],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, 'alex@example.com'],
  [/\b(?:acc|sk|ghp|xox[bp])[-_][A-Za-z0-9_-]{16,}\b/g, 'sk-example'],
  [/\b[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b/g, 'XXXX-XXXX-XXXX'],
];

let server: ServerProcess;
let notes = '';
test.skip(!ON, 'ACC_GUIDE_SHOTS is not 1');
test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  removeTree(scratch);
  const history = seedDashboardHistory(path.join(scratch, 'data'));
  notes = path.join(history.dataDir, 'projects-home', 'seed-projects', 'notes');
  const docs: Record<string, string> = {
    'weekly-sync-2026-11-09.md': '# Weekly sync, 9 November\n\nDecision: the checkout rollout moves to Thursday so support can prepare.\nAction items: Sara updates the runbook, Omar checks the refund rounding rule.\n',
    'refund-policy.md': '# Refund policy\n\nRefunds are issued to the original payment method within five working days. Amounts are rounded half-up to the cent.\n',
    'onboarding-guide.md': '# Onboarding guide\n\nNew teammates get repository access on day one. The rollout checklist lives in the runbook.\n',
    'تقرير-المبيعات.md': '# تقرير المبيعات الشهري\n\nارتفعت المبيعات هذا الشهر بنسبة ثمانية في المئة، وقرار الاسترداد ما زال قيد المراجعة.\n',
  };
  for (const [name, text] of Object.entries(docs)) fs.writeFileSync(path.join(notes, name), text);
  const config = path.join(scratch, 'claude.json');
  writeClaudeConfig(config, { 'docs-search': stdioFixture('docs'), 'issue-tracker': stdioFixture('issues') });
  const claude = path.join(scratch, 'bin', 'claude.cmd');
  fs.mkdirSync(path.dirname(claude), { recursive: true });
  fs.writeFileSync(claude, '@echo 2.1.0 (Claude Code)');
  const codex = path.join(scratch, 'bin', 'codex.cmd');
  fs.writeFileSync(codex, '@echo codex-cli 0.50.0');
  server = await launchServer(history.dataDir, { ...Object.fromEntries(Object.entries(history.env).filter(([k]) => k !== 'ACC_PORT')), ACC_CLAUDE_CONFIG: config, ACC_CLAUDE_PATH: claude, ACC_CODEX_PATH: codex, ACC_DOCUMENTS_EMBED_URL: 'http://127.0.0.1:9', ACC_DOCUMENTS_RERANK: '0', ACC_SKILL_ROOTS: history.skillRoot });
  await server.ready();
});
test.afterAll(async () => { await server?.stop(); removeTree(scratch); });

async function page_(browser: import('@playwright/test').Browser, size: { width: number; height: number }, scale: number): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [{ origin: `http://127.0.0.1:${server.port}`, localStorage: [{ name: 'acc-rail-compact', value: '0' }] }] }, viewport: size, deviceScaleFactor: scale, colorScheme: 'dark' });
  const page = await context.newPage();
  await page.addInitScript((masks: [string, string, string][]) => {
    const rules = masks.map(([src, flags, to]) => [new RegExp(src, flags), to] as const);
    const clean = (s: string) => rules.reduce((t, [re, to]) => t.replace(re, to), s);
    const sweep = (root: Node) => {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) { const c = clean(n.nodeValue ?? ''); if (c !== n.nodeValue) n.nodeValue = c; }
      if (root instanceof Element) root.querySelectorAll('input,textarea').forEach((e) => { const i = e as HTMLInputElement; const c = clean(i.value); if (c !== i.value) i.value = c; });
    };
    new MutationObserver(() => sweep(document.body)).observe(document, { subtree: true, childList: true, characterData: true });
    setInterval(() => document.body && sweep(document.body), 200);
  }, MASKS.map(([re, to]) => [re.source, re.flags, to] as [string, string, string]));
  await pairPage(page, `http://127.0.0.1:${server.port}`);
  return page;
}

async function capture(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(2, 2);
  await page.addStyleTag({ content: '[data-rail-update]{display:none!important}' });
  await page.waitForTimeout(900);
  await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll<HTMLElement>('*').forEach((n) => { if (n.scrollTop) n.scrollTop = 0; }); });
  await page.waitForTimeout(300);
  const png = await page.screenshot();
  fs.mkdirSync(OUT, { recursive: true });
  await sharp(png).webp({ quality: 82 }).toFile(path.join(OUT, `${name}.webp`));
}

const go = async (page: Page, hash: string, heading: RegExp | string) => {
  await page.goto(`http://127.0.0.1:${server.port}/#/${hash}`);
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible({ timeout: 30_000 });
};

test('home', async ({ browser }) => {
  const page = await page_(browser, WIDE, 2);
  await go(page, 'home', 'ERZA');
  await page.getByRole('heading', { name: /^Getting started/ }).evaluate((h) => (h.closest('section') ?? h.parentElement)!.setAttribute('hidden', ''));
  await capture(page, 'home');
});

test('dashboard', async ({ browser }) => {
  const page = await page_(browser, DASHBOARD, 1);
  await go(page, 'dashboard', 'Dashboard');
  await capture(page, 'dashboard');
});

test('memory', async ({ browser }) => {
  const page = await page_(browser, WIDE, 2);
  await go(page, 'memory', 'Memory');
  await capture(page, 'memory');
});

test('mcp', async ({ browser }) => {
  const page = await page_(browser, WIDE, 2);
  await go(page, 'mcp', /MCP/);
  for (const [i, name] of ['docs-search', 'issue-tracker'].entries()) {
    await page.getByRole('button', { name: `Test ${name}` }).click();
    await expect(page.getByText('Connected', { exact: true })).toHaveCount(i + 1, { timeout: 60_000 });
  }
  await capture(page, 'mcp');
});

test('skills', async ({ browser }) => {
  const page = await page_(browser, WIDE, 2);
  await go(page, 'skills', 'Skills');
  await page.getByRole('button', { name: /^Skill code-review/ }).click();
  await page.waitForTimeout(500);
  await capture(page, 'skills');
});

test('knowledge', async ({ browser }) => {
  const page = await page_(browser, WIDE, 2);
  await go(page, 'home', 'ERZA');
  await pickProject(page, 'Notes');
  await go(page, 'knowledge', /Knowledge/);
  await page.getByRole('textbox', { name: "Search the project's documents" }).fill('refund');
  await page.keyboard.press('Enter');
  await expect(page.getByText('refund-policy.md').first()).toBeVisible({ timeout: 30_000 });
  await capture(page, 'knowledge');
});

test('guide', async ({ browser }) => {
  const page = await page_(browser, WIDE, 2);
  await go(page, 'guide', /Guide/);
  await capture(page, 'guide');
});

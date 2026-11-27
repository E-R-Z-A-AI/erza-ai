import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUNDLED_KIT_DIR } from '../../server/src/shared/config.ts';

// The kit is only read and its installer pointed at throwaway folders; ACC_TEST_KIT points the tests at a kit checkout.
export const KIT = path.resolve(process.env.ACC_TEST_KIT ?? BUNDLED_KIT_DIR);

export const createdTempDirs: string[] = [];

// On Windows the temp folder lies in LOCALAPPDATA, which a code step may never read; allow-list tests read temp folders.
export function readableTemp<T extends { codeReadDeny: string[] }>(config: T): T {
  const same = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  const tmp = same(os.tmpdir());
  return { ...config, codeReadDeny: config.codeReadDeny.filter((d) => { const r = path.relative(same(d), tmp); return r.startsWith('..') || path.isAbsolute(r); }) };
}

export function tempDir(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `acc-${prefix}-`)));
  createdTempDirs.push(dir);
  return dir;
}

// Git must never climb from a fixture into the checkout around it (fixtures can live under it) and commit there.
const fenced = (root: string) => ({ ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(path.resolve(root)) });

export function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: fenced(root) });
}

export function kit(root: string, ...args: string[]): { status: number; stdout: string } {
  try {
    const stdout = execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', path.join(root, '.claude/scripts/workflow/workflow.ps1'), ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: fenced(root) });
    return { status: 0, stdout };
  } catch (error) {
    const e = error as { status?: number; stdout?: string };
    return { status: e.status ?? 1, stdout: e.stdout ?? '' };
  }
}

const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

// A name gives the repository a stable folder name (inside a fresh temp folder), so screens that show it are comparable.
export function plainRepo(prefix = 'plain', name?: string): string {
  const root = name ? path.join(tempDir(prefix), name) : tempDir(prefix);
  fs.mkdirSync(root, { recursive: true });
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'user.name', 'fixture');
  write(path.join(root, 'README.md'), '# fixture\n');
  write(path.join(root, 'src/app/main.py'), 'print(1)\n');
  write(path.join(root, 'src/api/server.py'), 'print(2)\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'fixture');
  return root;
}

export function harnessRepo(prefix = 'harness', name?: string): string {
  const root = plainRepo(prefix, name);
  execFileSync('pwsh', ['-NoProfile', '-File', path.join(KIT, 'install.ps1'), '-Target', root], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(root, 'add', '-A');
  kit(root, 'build-index');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'install harness');
  return root;
}

export function contract(root: string, folder: string, front: Record<string, string>, accept = 'git --version'): string {
  const dir = path.join(root, '.agents/tasks', folder);
  const lines = Object.entries(front).map(([k, v]) => `${k}: ${v}`).join('\n');
  write(path.join(dir, 'PROMPT.md'), 'fixture\n');
  write(path.join(dir, 'CONTRACT.md'), `---\n${lines}\n---\n\n## Goal\nFixture task.\n\n## Acceptance\n- the command passes\n\n\`\`\`accept\n${accept}\n\`\`\`\n`);
  return dir;
}

export function handoff(root: string, id: string, f: { status: string; owner: string; paths: string; next: string; updated: string; body?: string }): void {
  write(path.join(root, '.agents/handoff', `${id}.md`), `---\nstatus: ${f.status}\nowner: ${f.owner}\npaths: ${f.paths}\nnext: ${f.next}\nupdated: ${f.updated}\n---\n${f.body ?? 'Fixture stream.'}\n`);
}

export function setScopes(root: string): void {
  const file = path.join(root, '.agents/harness/scopes.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  config.commands = { check: { operation: 'build', command: 'git --version', workingDirectory: '.' } };
  config.scopes = [
    { id: 'app', title: 'App', kind: 'code', paths: ['src/app'], context: [], verification: ['check'], dependsOn: [] },
    { id: 'api', title: 'API', kind: 'code', paths: ['src/api'], context: [], verification: ['check'], dependsOn: ['app'] },
  ];
  fs.writeFileSync(file, JSON.stringify(config, null, 2));
}

// Tasks in every state the screens distinguish: in progress, fresh, stale, failed, blocked, not started.
export function richRepo(prefix = 'rich', name?: string): string {
  const root = harnessRepo(prefix, name);
  setScopes(root);
  const today = new Date().toISOString().slice(0, 10);
  contract(root, 'S-001-checkout/T-001-cart', { id: 'T-001', scope: 'S-001', title: 'Cart totals use the new tax table', state: 'active', owner: 'sara', worktree: root.replace(/\\/g, '/'), writes: '[src/app/**]', provides: '[cart-api]' });
  contract(root, 'S-001-checkout/T-002-receipt', { id: 'T-002', scope: 'S-001', title: 'Receipt shows the tax lines', state: 'active', owner: 'omar', worktree: root.replace(/\\/g, '/'), writes: '[src/api/receipt/**]', needs: '["T-001: cart-api"]' });
  contract(root, 'S-001-checkout/T-003-refund', { id: 'T-003', scope: 'S-001', title: 'استرداد المبلغ يحترم قاعدة التقريب', state: 'active', owner: 'noor', worktree: root.replace(/\\/g, '/'), writes: '[src/api/refund/**]' });
  contract(root, 'S-002-ops/T-001-alerts', { id: 'T-001', scope: 'S-002', title: 'Alert routing waits on the on-call decision', state: 'blocked', owner: 'lena', writes: '[ops/alerts/**]' });
  contract(root, 'S-002-ops/T-002-runbook', { id: 'T-002', scope: 'S-002', title: 'Runbook for the payment gateway outage', state: 'draft', owner: 'lena', writes: '[docs/runbooks/**]' });
  write(path.join(root, 'src/api/receipt/lines.py'), 'lines = []\n');
  write(path.join(root, 'src/api/refund/round.py'), 'rounding = "bankers"\n');
  handoff(root, 'checkout-tax', { status: 'waiting-owner', owner: 'sara', paths: '[src/app/**]', next: 'confirm which tax table applies to gift cards', updated: today, body: 'The cart starts in src/app/main.py.' });
  handoff(root, 'refund-rounding', { status: 'open', owner: 'noor', paths: '[src/api/refund/**]', next: 'قرار التقريب: bankers أم half-up في src/api/refund/round.py', updated: today });
  handoff(root, 'legacy-export', { status: 'blocked', owner: 'omar', paths: '[src/api/**]', next: 'export job still reads the old columns', updated: '2026-01-05' });
  git(root, 'add', '-A');
  // The orchestrator's setup: kit 2.0 refuses it from a task's own worktree, which these tasks name, by design.
  git(root, 'commit', '--no-verify', '-qm', 'fixture tasks');
  kit(root, 'tasks', 'accept', 'S-001/T-002');
  kit(root, 'tasks', 'accept', 'S-001/T-003');
  write(path.join(root, 'src/api/refund/round.py'), 'rounding = "half-up"\n');
  contract(root, 'S-001-checkout/T-004-fail', { id: 'T-004', scope: 'S-001', title: 'Coupon stacking limit', state: 'active', owner: 'omar', worktree: root.replace(/\\/g, '/'), writes: '[src/api/coupon/**]' }, 'exit 3');
  git(root, 'add', '-A');
  kit(root, 'tasks', 'accept', 'S-001/T-004');
  const report = path.join(root, '.agents/tasks/S-001-checkout/T-004-fail/CONTRACT.md');
  fs.writeFileSync(report, fs.readFileSync(report, 'utf8').replace('state: active', 'state: review'));
  git(root, 'add', '-A');
  kit(root, 'build-index');
  git(root, 'add', '-A');
  git(root, 'commit', '--no-verify', '-qm', 'fixture evidence');
  write(path.join(root, 'src/app/main.py'), 'print("changed")\n');
  kit(root, 'verify', 'src/app/main.py', '-Execute');
  return root;
}

const append = (file: string, text: string) => { const now = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, `${now.endsWith('\n') ? now : `${now}\n`}${text}`); };
const lines = (...l: string[]) => `${l.join('\n')}\n`;

// The .agents/ records the kit defines, in its own shapes: specs with README and SPEC-INDEX rows, decisions with the
// bold Decided/Status/Spec line, a learn chapter, a brief, and task contracts that read them.
export function harnessRecords(root: string): void {
  const a = (rel: string) => path.join(root, '.agents', rel);
  write(a('specs/01-checkout-tax.md'), lines('# 01 — Checkout tax', '', '## 1. The decision', '', 'Tax is computed per line from the tax table, never on the order total.', '',
    '## 2. The contract', '', '```python', 'def line_tax(amount: Decimal, table: TaxTable) -> Decimal: ...', '```', '',
    '## 4. Data model', '', '| Field | Type | Rule |', '|---|---|---|', '| `rate` | decimal | from the active table |', '| `rounding` | enum | half-up per line |', '',
    '## 6. Acceptance criteria', '', '- `pytest tests/tax` passes', '- A receipt lists one tax line per rate'));
  write(a('specs/02-refunds.md'), lines('# 02 — Refund rounding', '', '**Depends on:** [01](01-checkout-tax.md) · **Plan:** none · **Decisions:** none', '', '## 1. The decision', '', 'قرار التقريب مفتوح: refunds follow the rounding the decision record settles.', '', '## 6. Acceptance criteria', '', '- **AC-1** A refund never exceeds the charged total', '- **AC-2** A refund is rounded once, at the end'));
  append(a('specs/README.md'), lines('| 01 | [01-checkout-tax.md](01-checkout-tax.md) | cart and receipt tax lines | built |', '| 02 | `02-refunds.md` | refund rounding | draft (OD-12 open, S02-AC7 re-run pending) |'));
  append(a('specs/SPEC-INDEX.md'), lines('| 01 | 01-checkout-tax.md | 1 | shared | cart done, receipt open |', '| 02 | 02-refunds.md | 2 | src/api/refund | not built |'));
  write(a('decisions/gift-card-tax.md'), lines('# Gift cards use the standard tax table', '', '**Decided:** 2026-11-02 · **Status:** SETTLED by sara, 2026-11-03 · **Spec:** 01', '',
    '> **A gift card is taxed when it is spent, at the standard table.** Do not re-litigate; reopen only when the trigger below fires.', '',
    '## The claim', '', 'Gift cards look like prepaid goods.', '', '## What would change this', '', '- A jurisdiction taxes the card at sale.'));
  write(a('decisions/refund-rounding.md'), lines('# Refunds round half-up per line', '', '**Decided:** 2026-11-09 · **Status:** OPEN · **Spec:** 02', '',
    '> **التقريب: bankers أم half-up؟** Half-up per line is proposed; the owner has not settled it.', '', '## What would change this', '', '- The payment provider rounds differently.'));
  append(a('decisions/README.md'), lines('| `gift-card-tax.md` | gift cards use the standard table | settled |', '| `refund-rounding.md` | refunds round half-up | open |'));
  write(a('learn/01-tax-tables.md'), lines('# 01 — Tax tables', '', '## 1. What is it', '', 'A tax table maps a product class to a rate for a period.', '', '## 2. Why does this project use it', '', 'Rates change by date.', '',
    '## 3. Where is it in this repo', '', '`src/app/tax/`', '', '## 6. Mistakes people make', '', '- Rounding the order total instead of each line.'));
  // Kit 2.0 has no learn/; the records reader still reads one an older kit left.
  if (!fs.existsSync(a('learn/README.md'))) write(a('learn/README.md'), lines('# learn/', '', '| Chapter | Teaches |', '|---|---|'));
  append(a('learn/README.md'), lines('| `01-tax-tables.md` | how rates are looked up by date |'));
  write(a('briefs/receipt-lines.md'), lines('# Receipt tax lines', '', 'Deliverable: one line per rate on the receipt.'));
  contract(root, 'S-001-checkout/T-005-tax-table', { id: 'T-005', scope: 'S-001', title: 'Gift card tax follows the standard table', state: 'ready', owner: 'sara', writes: '[src/app/tax/**]', reads_first: '[.agents/specs/01-checkout-tax.md §2. The contract, .agents/decisions/gift-card-tax.md]' });
  contract(root, 'S-001-checkout/T-006-refund-round', { id: 'T-006', scope: 'S-001', title: 'Refund rounding per the open decision', state: 'draft', owner: 'noor', writes: '[src/api/refund/rules/**]', reads_first: '[.agents/specs/02-refunds.md#AC-1, .agents/decisions/refund-rounding.md]' });
}

export function recordsRepo(prefix = 'records', name?: string): string {
  const root = richRepo(prefix, name);
  harnessRecords(root);
  git(root, 'add', '-A');
  git(root, 'commit', '--no-verify', '-qm', 'fixture records');
  return root;
}

export function removeTree(dir: string): void {
  // A cancelled runtime releases its handles a couple of seconds after the abort.
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}

export const testCodexPolicy = () => ({ home: tempDir('codex-policy'), places: { host: '127.0.0.1', port: 4517, dataDir: tempDir('codex-data') }, workspaceNetwork: false, pathLimit: 400 });

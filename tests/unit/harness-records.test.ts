import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TaskDetail } from '../../contracts/api.ts';
import { stampCommit, updatePlan } from '../../server/src/features/harness/kit-changes.ts';
import { factsOf, readWorkspace, tableRows } from '../../server/src/features/knowledge/records.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { harnessRecords, KIT, tempDir } from '../support/fixture.ts';

const LIMIT = 200_000;

// The kit's own .agents skeleton, copied (never written in place), plus the records the kit's templates define.
function kitLayout(): string {
  const root = tempDir('records');
  fs.cpSync(path.join(KIT, 'kit', '.agents'), path.join(root, '.agents'), { recursive: true });
  harnessRecords(root);
  return root;
}

const task = (key: string, readsFirst: string[]): TaskDetail => ({ key, folder: '', fields: {}, writes: [], needs: [], provides: [], readsFirst, sections: [], accept: [], reportSections: [], reason: null, instructions: '' });

describe('harness records, read in the kit\'s own shapes', () => {
  it('reads table rows by their header and drops links and code marks', () => {
    expect(tableRows('| # | File | Status |\n|---|---|---|\n| 01 | [01-a.md](01-a.md) | `built` |\n')).toEqual([{ '#': '01', File: '01-a.md', Status: 'built' }]);
    expect(tableRows('no table here')).toEqual([]);
  });

  it('reads the bold Decided / Status / Spec line of a decision', () => {
    expect(factsOf('# R\n\n**Decided:** 2026-11-02 · **Status:** SETTLED by sara, 2026-11-03 · **Spec:** 01, 03\n')).toEqual({ Decided: '2026-11-02', Status: 'SETTLED by sara, 2026-11-03', Spec: '01, 03' });
    expect(factsOf('# R\nno facts\n')).toEqual({});
  });

  it('links specs, decisions and tasks only through what the files name', () => {
    const root = kitLayout();
    fs.writeFileSync(path.join(root, '.agents', 'specs', 'sources', 'PRD-shop.md'), '# PRD — Shop\n');
    const ws = readWorkspace(root, [task('S-001/T-005', ['.agents/specs/01-checkout-tax.md §2', '.agents/decisions/gift-card-tax.md']), task('S-001/T-009', ['src/**'])], new Map([['x', true]]), LIMIT, 500);
    expect(ws.specs.map((s) => [s.number, s.title])).toEqual([['01', 'Checkout tax'], ['02', 'Refund rounding']]);
    const tax = ws.specs[0];
    expect(tax.listed).toMatchObject({ Status: 'built', Covers: 'cart and receipt tax lines' });
    expect(tax.indexed).toMatchObject({ Built: 'cart done, receipt open' });
    expect(tax.tasks).toEqual(['S-001/T-005']);
    expect(tax.decisions).toEqual(['.agents/decisions/gift-card-tax.md']);
    expect(ws.decisions.map((d) => d.facts.Decided)).toEqual(['2026-11-09', '2026-11-02']);
    expect(ws.decisions[1]).toMatchObject({ specs: ['.agents/specs/01-checkout-tax.md'], tasks: ['S-001/T-005'] });
    expect(ws.decisions[1].standing).toMatch(/^A gift card is taxed when it is spent/);
    expect(ws.lessons[0]).toMatchObject({ listed: { Teaches: 'how rates are looked up by date' }, summary: 'A tax table maps a product class to a rate for a period.' });
    expect(ws.shelves.find((s) => s.folder === 'briefs')?.docs.map((d) => d.title)).toEqual(['Receipt tax lines']);
    expect(ws.truncated).toEqual([]);
  });

  it('lists no template or README as a record in the real kit layout', () => {
    const ws = readWorkspace(path.join(KIT, 'kit'), [], new Map(), LIMIT, 500);
    expect([...ws.specs, ...ws.decisions, ...ws.lessons, ...ws.shelves.flatMap((s) => s.docs)]).toEqual([]);
    expect(ws.handoffs).toEqual([]);
  });

  it('caps each folder at the record limit and hides credentials', () => {
    const root = kitLayout();
    fs.writeFileSync(path.join(root, '.agents/learn/02-keys.md'), '# 02 — Keys\n\n## 1. What is it\n\nThe key is AKIAIOSFODNN7EXAMPLE here.\n');
    const ws = readWorkspace(root, [], new Map(), LIMIT, 1);
    expect(ws.truncated).toContain('specs');
    expect(ws.specs).toHaveLength(1);
    const all = readWorkspace(root, [], new Map(), LIMIT, 500);
    expect(all.lessons.find((l) => l.path.endsWith('02-keys.md'))?.summary).not.toContain('AKIAIOSFODNN7EXAMPLE');
  });

  it('reads handoff streams from their frontmatter, latest first, with the report\'s stale flag', () => {
    const root = kitLayout();
    fs.writeFileSync(path.join(root, '.agents/handoff/old.md'), '---\nstatus: blocked\nowner: omar\npaths: [src/**]\nnext: wait\nupdated: 2026-01-05\n---\nBody.\n');
    fs.writeFileSync(path.join(root, '.agents/handoff/new.md'), '---\nstatus: open\nowner: noor\npaths: [a/**, b/**]\nnext: go\nupdated: 2026-11-10\n---\n');
    const ws = readWorkspace(root, [], new Map([['old', true]]), LIMIT, 500);
    expect(ws.handoffs.map((h) => [h.id, h.stale, h.paths])).toEqual([['new', null, ['a/**', 'b/**']], ['old', true, ['src/**']]]);
  });
});

describe('the kit update plan', () => {
  const config = loadConfig({ ...isolatedEnv(tempDir('plan-data')), ACC_KIT_DIR: KIT });

  it('takes the commit out of a version stamp', () => {
    expect(stampCommit('45d1184 2026-11-10')).toBe('45d1184');
    expect(stampCommit('45d1184-dirty 2026-11-10')).toBe('45d1184');
    expect(stampCommit('v1.2-3-gabcdef12')).toBe('abcdef12');
    expect(stampCommit('unknown 2026-11-10')).toBeNull();
    expect(stampCommit(null)).toBeNull();
  });

  it('follows the installer: engine files replaced only when they differ, the repository\'s files kept, wiring merged', () => {
    const root = tempDir('plan');
    const empty = updatePlan(config, root);
    expect(empty.known).toBe(true);
    expect(new Set(empty.files.map((f) => f.action))).toEqual(new Set(['add', 'merge']));
    expect(empty.files.filter((f) => f.action === 'merge').map((f) => f.path).sort()).toEqual(['.claude/settings.json', '.codex/hooks.json']);

    fs.cpSync(path.join(KIT, 'kit'), root, { recursive: true });
    fs.writeFileSync(path.join(root, '.agents/HARNESS.md'), 'changed\n');
    const plan = new Map(updatePlan(config, root).files.map((f) => [f.path, f.action]));
    expect(plan.get('.agents/HARNESS.md')).toBe('replace');
    expect(plan.get('AGENTS.md')).toBe('keep');
    expect([...plan.entries()].filter(([p]) => p.startsWith('.claude/hooks/')).every(([, a]) => a === 'same')).toBe(true);
  });

  it('says the plan is unknown when the installer is not there', () => {
    const plan = updatePlan(loadConfig({ ...isolatedEnv(tempDir('plan-data')), ACC_KIT_DIR: tempDir('no-kit') }), tempDir('plan'));
    expect(plan).toMatchObject({ known: false, files: [] });
    expect(plan.reason).toMatch(/installer/);
  });
});

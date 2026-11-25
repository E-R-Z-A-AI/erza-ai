import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { KitDocDraft, KitProposal, SessionEvent } from '../../contracts/api.ts';
import { afterChange, kitChecks } from '../../server/src/features/evidence/after-change.ts';
import { kitProposals } from '../../server/src/features/inbox/sources.ts';
import { claudeFolderOf, parseCcusage, SessionPlaces } from '../../server/src/features/kit-numbers/cost.ts';
import { findingsByDoc, unfenced } from '../../server/src/features/kit-numbers/drafts.ts';
import { waitingProposals } from '../../server/src/features/kit-numbers/proposals.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { lineDiff } from '../../web/src/features/kit-numbers/lineDiff.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

let seq = 0;
const ev = (body: Record<string, unknown>, at: string): SessionEvent => ({ seq: seq++, at, turn: 1, ...body }) as SessionEvent;
const edit = (file: string, at: string) => [ev({ kind: 'tool', phase: 'call', toolId: `e${seq}`, name: 'Edit', summary: file, paths: [file] }, at), ev({ kind: 'tool', phase: 'result', toolId: `e${seq - 1}`, name: 'Edit', summary: '', paths: [file] }, at)];
const shell = (command: string, at: string, isError = false) => [ev({ kind: 'tool', phase: 'call', toolId: `s${seq}`, name: 'Bash', summary: command }, at), ev({ kind: 'tool', phase: 'result', toolId: `s${seq - 1}`, name: 'Bash', summary: '', isError }, at)];
const metrics = (root: string, lines: object[]) => {
  fs.mkdirSync(path.join(root, '.agents/metrics'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agents/metrics/events.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
};

describe('kit numbers', () => {
  it('reads ccusage session JSON and keeps only well-formed rows', () => {
    const out = JSON.stringify({ session: [
      { agent: 'claude', period: 'abc', totalCost: 1.5, inputTokens: 10, outputTokens: 20, cacheReadTokens: 30, cacheCreationTokens: 40, modelsUsed: ['m'], metadata: { lastActivity: '2026-11-13T10:00:00Z' } },
      { agent: 'codex' },
    ], totals: {} });
    expect(parseCcusage(out)).toEqual([{ id: 'abc', agent: 'claude', lastActivity: '2026-11-13T10:00:00Z', costUsd: 1.5, inputTokens: 10, outputTokens: 20, cacheReadTokens: 30, cacheCreationTokens: 40, models: ['m'] }]);
    expect(() => parseCcusage('not json')).toThrow();
  });

  it('places a Claude session by its folder and a Codex session by its first line, longest project first', () => {
    const dir = tempDir('places');
    const config = loadConfig({ ...isolatedEnv(dir), ACC_CLAUDE_PROJECTS_DIR: path.join(dir, 'claude'), ACC_CODEX_SESSIONS_DIR: path.join(dir, 'codex') });
    const outer = 'D:\\work\\app';
    const inner = 'D:\\work\\app\\web';
    expect(claudeFolderOf('d:\\work\\agent-notes-kit')).toBe('d--work-agent-notes-kit');
    for (const [folder, id] of [[claudeFolderOf(inner), 'c1'], [claudeFolderOf(outer), 'c2'], [`${claudeFolderOf(outer)}-docs`, 'c3'], ['elsewhere', 'c4']]) {
      fs.mkdirSync(path.join(dir, 'claude', folder), { recursive: true });
      fs.writeFileSync(path.join(dir, 'claude', folder, `${id}.jsonl`), '');
    }
    fs.mkdirSync(path.join(dir, 'codex/2026/11/10'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'codex/2026/11/10/rollout-1.jsonl'), `${JSON.stringify({ type: 'session_meta', payload: { cwd: inner } })}\n{"more":1}\n`);
    const row = (id: string, agent: string) => ({ id, agent, lastActivity: '', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, models: [] });
    const places = new SessionPlaces(config).assign([row('c1', 'claude'), row('c2', 'claude'), row('c3', 'claude'), row('c4', 'claude'), row('2026/11/10/rollout-1', 'codex'), row('../escape', 'codex')], [{ id: 'outer', path: outer }, { id: 'inner', path: inner }]);
    expect(Object.fromEntries(places)).toEqual({ c1: 'inner', c2: 'outer', c3: 'outer', ...(process.platform === 'win32' ? { '2026/11/10/rollout-1': 'inner' } : {}) });
  });

  it('groups drift findings by the doc they open with and unwraps a fenced reply', () => {
    const found = findingsByDoc(['`docs/a.md` (scope `api`) last changed never.', '`AGENTS.md:12` names `src/x.ts`, which does not exist.', '`docs/a.md` is named by scope `web` and does not exist.', 'no doc here']);
    expect([...found.keys()]).toEqual(['docs/a.md', 'AGENTS.md']);
    expect(found.get('docs/a.md')).toHaveLength(2);
    expect(unfenced('```markdown\n# A\ntext\n```')).toBe('# A\ntext');
    expect(unfenced('# A\n```js\nx\n```\nafter')).toBe('# A\n```js\nx\n```\nafter');
  });

  it('diffs a doc by lines with context, marking far-apart changes', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].join('\n');
    const after = ['a', 'B', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'].join('\n');
    expect(lineDiff(before, after, 1)).toBe(['a', '-b', '+B', 'c', '@@', 'j', '+k'].map((l) => (/^[-+@]/.test(l) ? l : ` ${l}`)).join('\n'));
    expect(lineDiff('same\n', 'same\n')).toBe('');
  });

  it('says whether a check ran after the last change: the kit\'s record first, then the session\'s own', () => {
    const root = tempDir('after');
    const changed = edit('src/a.ts', '2026-11-13T10:00:00.000Z');
    expect(afterChange([...shell('npm test', '2026-11-13T09:00:00.000Z')], { extra: [], root, complete: true })).toBeNull();
    expect(afterChange(changed, { extra: [], root, complete: true })).toMatchObject({ ran: 'no' });
    expect(afterChange(changed, { extra: [], root, complete: false })).toMatchObject({ ran: 'unknown' });
    expect(afterChange([...changed, ...shell('npm test', '2026-11-13T10:05:00.000Z', true)], { extra: [], root, complete: true })).toMatchObject({ ran: 'yes', source: 'session', passed: false, exit: null });
    expect(afterChange([...changed, ...shell('npm test | tail -5', '2026-11-13T10:05:00.000Z')], { extra: [], root, complete: true })).toMatchObject({ ran: 'unknown', source: 'session' });
    metrics(root, [
      { time: '2026-11-13T09:59:00.000Z', hook: 'check', decision: 'passed', command: 'npm run old', exit: 0 },
      { time: '2026-11-13T10:01:00.000Z', hook: 'check', decision: 'failed', command: 'npm test token=sk-ant-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', exit: 1 },
      { time: '2026-11-13T10:02:00.000Z', hook: 'guard-edits', decision: 'warn' },
    ]);
    expect(kitChecks(root)).toHaveLength(2);
    const kit = afterChange(changed, { extra: [], root, complete: true });
    expect(kit).toMatchObject({ ran: 'yes', source: 'kit', exit: 1, passed: false });
    expect(kit?.command).not.toContain('sk-ant-');
  });

  it('lists kit proposals from their files, and shows a drafted drift report as its drafts', () => {
    const root = tempDir('proposals');
    const inbox = path.join(root, '.agents/proposals/inbox');
    fs.mkdirSync(inbox, { recursive: true });
    fs.writeFileSync(path.join(inbox, '20261113T100000-keep-tests-local.md'), '---\nsession: s-1\ncreated: 2026-11-13T10:00:00Z\ntool: claude-code\nstatus: proposed\n---\nKeep the tests local.\nWhy: CI is slow.\n');
    fs.writeFileSync(path.join(inbox, 'drift-2026-11-13.md'), '# Drift report 2026-11-13\n\n- `AGENTS.md:3` names `src/gone.ts`, which does not exist.\n');
    const proposals: KitProposal[] = waitingProposals('p1', root, 2000);
    expect(proposals.map((p) => [p.first, p.session, p.drift])).toEqual([['Keep the tests local.', 's-1', false], ['Drift report 2026-11-13', null, true]]);
    const ctx = { name: () => 'Project', recent: () => true };
    const plain = kitProposals(proposals, [], ctx);
    expect(plain.map((i) => i.action?.path)).toEqual(['/api/projects/p1/kit-proposals/accept', '/api/projects/p1/kit-proposals/accept']);
    expect(plain[1].title).toMatch(/^Docs that may no longer match the code/);
    const draft: KitDocDraft = { id: 'd1', projectId: 'p1', doc: 'AGENTS.md', findings: ['`AGENTS.md:3` names `src/gone.ts`'], proposalFile: '.agents/proposals/inbox/drift-2026-11-13.md', createdAt: '2026-11-13T11:00:00Z', before: 'a', after: 'b', state: 'waiting' };
    const withDraft = kitProposals(proposals, [draft], ctx);
    expect(withDraft.map((i) => i.open.focus ?? i.title)).toEqual(['kitdraft:d1', 'Keep the tests local.']);
    expect(withDraft[0]).toMatchObject({ action: null, dismiss: { path: '/api/kit-drafts/d1/reject' } });
    // Once its drafts are decided the report shows again if the kit still holds it, so a failed close is not hidden.
    expect(kitProposals(proposals, [{ ...draft, state: 'applied' }], ctx).map((i) => i.title)).toContain('Docs that may no longer match the code: Drift report 2026-11-13');
  });
});

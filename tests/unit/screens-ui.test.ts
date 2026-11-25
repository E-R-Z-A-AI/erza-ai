import { describe, expect, it } from 'vitest';
import type { AuditRow, SessionEvent } from '../../contracts/api.ts';
import { inRange, sentenceOf } from '../../web/src/features/audit/activityText.ts';
import { outlineOf } from '../../web/src/features/guide/outline.ts';
import { openingTab } from '../../web/src/features/harness/openingTab.ts';
import { cleanSnippet } from '../../web/src/features/knowledge/snippet.ts';
import { dateGroup, groupConversations } from '../../web/src/features/sessions/listGroups.ts';
import { starters } from '../../web/src/features/sessions/starters.ts';
import { recentOrder } from '../../web/src/features/sessions/attachOrder.ts';
import { toConversation, toTimeline, turnEnds, turnsOf } from '../../web/src/features/sessions/timeline.ts';

let seq = 0;
const at = '2026-11-11T10:00:00.000Z';
const prompt = (text: string) => ({ seq: ++seq, at, turn: 1, kind: 'prompt', text }) as SessionEvent;
const text = (t: string) => ({ seq: ++seq, at, turn: 1, kind: 'text', text: t }) as SessionEvent;
const tool = (id: string) => [
  { seq: ++seq, at, turn: 1, kind: 'tool', phase: 'call', toolId: id, name: 'Read', summary: 'a.ts' },
  { seq: ++seq, at, turn: 1, kind: 'tool', phase: 'result', toolId: id, name: '', summary: '', output: 'ok' },
] as SessionEvent[];

describe('the conversation timeline', () => {
  it('folds short narration between runs of work into one work line, and keeps the last reply open', () => {
    const events = [prompt('Audit'), text('Step 0'), ...tool('a'), text('Step 3'), ...tool('b'), text('Step 6'), text('Step 7'), ...tool('c'), text('All done.')];
    const entries = toConversation(toTimeline(events), 40);
    expect(entries.map((e) => (e.type === 'work' ? 'work' : e.type === 'event' ? e.event.kind : e.type))).toEqual(['prompt', 'text', 'work', 'text']);
    const work = entries[2];
    expect(work.type === 'work' && work.steps.map((s) => s.type)).toEqual(['tool', 'note', 'tool', 'note', 'note', 'tool']);
  });

  it('keeps a short last reply open when only a quiet hook follows it', () => {
    const hook = { seq: ++seq, at, turn: 1, kind: 'hook', event: 'Stop', name: 'stop', outcome: 'ok', exitCode: 0, output: '' } as SessionEvent;
    const entries = toConversation(toTimeline([prompt('Go'), ...tool('a'), text('Done.'), hook]), 40);
    expect(entries.map((e) => (e.type === 'work' ? 'work' : e.type === 'event' ? e.event.kind : e.type))).toEqual(['prompt', 'work', 'text', 'work']);
  });

  it('leaves a long reply between runs of work in the open, and folds nothing when switched off', () => {
    const events = [prompt('Go'), ...tool('a'), text('x'.repeat(50)), ...tool('b'), text('end')];
    expect(toConversation(toTimeline(events), 40).filter((e) => e.type === 'work')).toHaveLength(2);
    expect(toConversation(toTimeline([prompt('Go'), ...tool('a'), text('hi'), ...tool('b')])).filter((e) => e.type === 'work')).toHaveLength(2);
  });

  it('marks the last reply of each turn and lists the turns', () => {
    const entries = toConversation(toTimeline([prompt('One'), text('a'), text('b'), prompt('Two'), text('c')]));
    const keys = entries.map((e) => e.key);
    expect([...turnEnds(entries)]).toEqual([keys[4], keys[2]]);
    expect(turnsOf(entries).map((t) => t.text)).toEqual(['One', 'Two']);
  });
});

describe('files offered to attach', () => {
  it("puts this conversation's files first and the harness's own files last", () => {
    const row = (path: string, mine = false) => ({ path, at: '2026-11-11T10:00:00.000Z', mine });
    const order = recentOrder([row('.agents/tasks/T-1/REPORT.md', true), row('src/a.ts'), row('docs/plan.md', true), row('artifacts/workflow-runs/x/verification.json')], ['.agents/', 'artifacts/workflow-runs/']);
    expect(order.map((r) => r.path)).toEqual(['docs/plan.md', 'src/a.ts', '.agents/tasks/T-1/REPORT.md', 'artifacts/workflow-runs/x/verification.json']);
  });
});

describe('the conversation list', () => {
  const now = new Date(2026, 10, 11, 15, 0);
  it('groups by calendar day in local time', () => {
    expect(dateGroup(new Date(2026, 10, 11, 0, 5).toISOString(), now)).toBe('Today');
    expect(dateGroup(new Date(2026, 10, 10, 23, 59).toISOString(), now)).toBe('Yesterday');
    expect(dateGroup(new Date(2026, 10, 6).toISOString(), now)).toBe('Previous 7 days');
    expect(dateGroup(new Date(2026, 9, 20).toISOString(), now)).toBe('Previous 30 days');
    expect(dateGroup(new Date(2026, 5, 1).toISOString(), now)).toBe('Older');
  });

  it('puts pinned first, then running, then finished by day', () => {
    const s = (id: string, status: 'running' | 'completed', d: Date) => ({ id, status, updatedAt: d.toISOString() });
    const groups = groupConversations([s('a', 'completed', new Date(2026, 5, 1)), s('b', 'running', now), s('c', 'completed', now), s('d', 'completed', new Date(2026, 5, 1))], new Set(['d']), now);
    expect(groups.map((g) => [g.title, g.sessions.map((x) => x.id)])).toEqual([['Pinned', ['d']], ['Running', ['b']], ['Today', ['c']], ['Older', ['a']]]);
  });

  it('puts a chat waiting for a decision under Needs me, never under Running', () => {
    const at = now.toISOString();
    const groups = groupConversations([{ id: 'w', status: 'awaiting-approval' as const, updatedAt: at }, { id: 'r', status: 'running' as const, updatedAt: at }], new Set(), now);
    expect(groups.map((g) => [g.title, g.sessions.map((x) => x.id)])).toEqual([['Needs me', ['w']], ['Running', ['r']]]);
  });
});

describe('new chat suggestions', () => {
  it('takes an open item and a skill in turn, and fills with a plain opener', () => {
    const items = [{ id: '1', text: 'Fix refunds', done: false, createdAt: at }, { id: '2', text: 'Old', done: true, createdAt: at }];
    const got = starters({ kind: 'software', items }, [{ name: 'report-writer', description: 'Short reports' }], 3);
    expect(got.map((g) => g.label)).toEqual(['Fix refunds', 'Use report-writer: Short reports', 'Explain how this repository is put together']);
    expect(got[1].prompt).toBe('Use the report-writer skill to ');
    expect(starters({ kind: 'general', items: [] }, [], 3).map((g) => g.label)).toEqual(['Tell me what is in this folder', 'Suggest what to do next here']);
    expect(starters({ kind: 'software', items: [], changedFiles: 2 }, [], 3)[0].label).toBe('Review my 2 uncommitted changes');
  });
});

describe('knowledge snippets', () => {
  it('drops markdown syntax and keeps each highlight on its words', () => {
    const raw = '## Refund rounding\n| Case | Rule |\n|---|---|\n| gift card | **half-up** |';
    const at = raw.indexOf('half-up');
    const { text, marks } = cleanSnippet(raw, [[at, at + 'half-up'.length]]);
    expect(text).toBe('Refund rounding Case · Rule · gift card · half-up');
    expect(text.slice(marks[0][0], marks[0][1])).toBe('half-up');
  });

  it('cleans a passage whose lines the index already joined', () => {
    expect(cleanSnippet('01 — Tax tables ## 1. What is it | Field | Type | |---|---| | rate | decimal | --- id: T-1', []).text).toBe('01 — Tax tables 1. What is it · Field · Type · rate · decimal · id: T-1');
  });

  it('keeps link text and drops the target', () => {
    expect(cleanSnippet('See [the spec](docs/spec.md) first', []).text).toBe('See the spec first');
  });
});

describe('the Harness opening tab', () => {
  const counts = { specs: 0, tasks: 6, decisions: 1, handoffs: 0, lessons: 0, more: 0 };
  it('follows the address, then the last tab used, then the first tab with something in it', () => {
    expect(openingTab('lessons', 'decisions', counts)).toBe('lessons');
    expect(openingTab(null, 'decisions', counts)).toBe('decisions');
    expect(openingTab(null, null, counts)).toBe('tasks');
    expect(openingTab(null, null, { ...counts, tasks: undefined })).toBeNull();
    expect(openingTab(null, null, { specs: 0, tasks: 0, decisions: 0, handoffs: 0, lessons: 0, more: 0 })).toBe('specs');
  });
});

describe('activity rows', () => {
  it('reads as one sentence and adds the result only when it tells something new', () => {
    expect(sentenceOf({ action: 'approval decided', outcome: 'allow' } as AuditRow, 'checkout-service')).toBe('Approval decided in checkout-service: allow.');
    expect(sentenceOf({ action: 'project registered', outcome: 'registered' } as AuditRow, null)).toBe('Project added.');
    expect(sentenceOf({ action: 'delivery.feedback-imported', outcome: 'ok' } as AuditRow, null)).toBe('Delivery feedback imported.');
    expect(sentenceOf({ action: 'agents.change', outcome: 'ok' } as AuditRow, null)).toBe('Agents changed.');
    expect(sentenceOf({ action: 'session deleted', outcome: 'ok' } as AuditRow, null)).toBe('Chat deleted.');
    expect(sentenceOf({ action: 'project registered', outcome: 'already registered' } as AuditRow, 'shop')).toBe('Project added in shop: already added.');
  });

  it('filters by local day ranges', () => {
    const now = new Date(2026, 10, 11, 9);
    expect(inRange(new Date(2026, 10, 11, 0, 1).toISOString(), 'today', now)).toBe(true);
    expect(inRange(new Date(2026, 10, 10, 23).toISOString(), 'today', now)).toBe(false);
    expect(inRange(new Date(2026, 10, 5).toISOString(), 'week', now)).toBe(true);
    expect(inRange(new Date(2020, 0, 1).toISOString(), '', now)).toBe(true);
  });
});

describe('the guide outline', () => {
  it('lists second and third level headings with the anchors Markdown gives them, skipping code', () => {
    const body = '## Start\ntext\n```\n## not a heading\n```\n### Detail\n## Start\n#### Deep';
    expect(outlineOf(body)).toEqual([
      { title: 'Start', anchor: 'start', level: 2 },
      { title: 'Detail', anchor: 'detail', level: 3 },
      { title: 'Start', anchor: 'start-1', level: 2 },
    ]);
  });
});

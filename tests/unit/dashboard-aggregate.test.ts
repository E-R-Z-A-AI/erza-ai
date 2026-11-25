import { describe, expect, it } from 'vitest';
import type { SessionEvent, SessionEventBody, SessionRecord, SessionStatus } from '../../contracts/api.ts';
import { approvalsSection } from '../../server/src/features/dashboard/approvals.ts';
import { bucketOf, rangeBuckets } from '../../server/src/features/dashboard/buckets.ts';
import { agentCarriers, projectCarriers } from '../../server/src/features/dashboard/carriers.ts';
import { Digests, digestSession } from '../../server/src/features/dashboard/digest.ts';
import { drill } from '../../server/src/features/dashboard/drill.ts';
import { memorySection, skillsSection } from '../../server/src/features/dashboard/knowing.ts';
import { nowSection } from '../../server/src/features/dashboard/now.ts';
import { outcomesSection } from '../../server/src/features/dashboard/outcomes.ts';
import { spread } from '../../server/src/features/dashboard/spread.ts';
import { usageSection } from '../../server/src/features/dashboard/usage.ts';

// Local-day bucketing is checked in a zone with a clock change; the zone is set before any fixture date is made.
process.env.TZ = 'Europe/Berlin';

const HOUR = 3_600_000;
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

describe('dashboard buckets', () => {
  it('a day across the autumn clock change has 25 hourly buckets, each an hour apart, ending at the next local midnight', () => {
    const day = local(2026, 10, 25, 15);
    expect(local(2026, 10, 26).getTime() - local(2026, 10, 25).getTime()).toBe(25 * HOUR);
    const b = rangeBuckets('today', day);
    expect(b.unit).toBe('hour');
    expect(b.starts).toHaveLength(25);
    expect(b.starts[0]).toBe(local(2026, 10, 25).getTime());
    expect(b.end).toBe(local(2026, 10, 26).getTime());
    for (let i = 1; i < b.starts.length; i++) expect(b.starts[i] - b.starts[i - 1]).toBe(HOUR);
  });

  it('the spring clock change leaves 23 hourly buckets', () => {
    expect(rangeBuckets('today', local(2026, 3, 29, 12)).starts).toHaveLength(23);
  });

  it('daily buckets are local midnights across a short month end and across a clock change', () => {
    const label = (t: number) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
    const feb = rangeBuckets('30d', local(2026, 3, 15, 9));
    expect(feb.starts).toHaveLength(30);
    expect(feb.starts.map(label).slice(13, 17)).toEqual(['2/27', '2/28', '3/1', '3/2']);
    const spring = rangeBuckets('30d', local(2026, 4, 2, 9));
    expect(spring.starts.every((t) => new Date(t).getHours() === 0)).toBe(true);
    const i = spring.starts.findIndex((t) => label(t) === '3/29');
    expect(spring.starts[i + 1] - spring.starts[i]).toBe(23 * HOUR);
    expect(spring.end).toBe(local(2026, 4, 3).getTime());
    expect(rangeBuckets('7d', local(2026, 3, 2, 8)).starts.map((t) => new Date(t).getDate())).toEqual([24, 25, 26, 27, 28, 1, 2]);
  });

  it('weekly buckets start on Mondays and the last one holds today', () => {
    const now = local(2026, 11, 11, 10);
    const b = rangeBuckets('90d', now);
    expect(b.unit).toBe('week');
    expect(b.starts).toHaveLength(13);
    expect(b.starts.every((t) => new Date(t).getDay() === 1)).toBe(true);
    expect(bucketOf(b, now.getTime())).toBe(12);
  });

  it('places a moment in its bucket by local time, and nothing outside the range', () => {
    const b = rangeBuckets('7d', local(2026, 11, 11, 10));
    expect(bucketOf(b, local(2026, 11, 11, 0, 0).getTime())).toBe(6);
    expect(bucketOf(b, local(2026, 11, 10, 23, 59).getTime())).toBe(5);
    expect(bucketOf(b, local(2026, 11, 4, 23, 59).getTime())).toBe(-1);
    expect(bucketOf(b, local(2026, 11, 12, 0, 0).getTime())).toBe(-1);
  });

  it('spread is nearest-rank median and 90th percentile', () => {
    expect(spread([])).toEqual({ count: 0, median: null, p90: null });
    expect(spread([5, 1, 3])).toEqual({ count: 3, median: 3, p90: 5 });
    expect(spread([1, 2, 3, 4, 5, 6, 7, 8, 9, 100])).toEqual({ count: 10, median: 5, p90: 9 });
  });
});

let seq = 0;
function session(o: { id: string; provider: string; model?: string | null; projectId?: string; status: SessionStatus; events: (SessionEventBody & { at: Date; turn?: number })[]; skills?: { id: string; name: string; path: string }[] }): SessionRecord {
  const events = o.events.map(({ at, turn, ...body }) => ({ ...body, at: at.toISOString(), seq: ++seq, turn: turn ?? 1 }) as SessionEvent);
  return {
    id: o.id, provider: o.provider, projectId: o.projectId ?? 'p1', projectName: o.projectId ?? 'p1', root: '/r', title: o.id, status: o.status,
    createdAt: events[0].at, updatedAt: events.at(-1)!.at, providerSessionId: 'x', model: o.model ?? null, mode: 'default', turn: 1, droppedEvents: 0,
    ...(o.skills ? { capabilities: { context: false, skills: o.skills, mcp: [], mcpSkipped: null } } : {}), events,
  };
}

const at = (h: number, m = 0) => local(2026, 11, 10, h, m);
const NOW = local(2026, 11, 11, 12);
const opts = { checkCommands: [], commandChars: 40 };

// Claude reports cost and splits cached input; Codex reports tokens only; an ACP agent reports neither.
const claude = session({ id: 'c1', provider: 'claude', model: 'opus', status: 'completed', skills: [{ id: 's1', name: 'code-review', path: '/skills/code-review/SKILL.md' }], events: [
  { kind: 'status', status: 'starting', at: at(9) },
  { kind: 'tool', phase: 'call', toolId: 'r', name: 'Read', summary: 'skills/code-review/SKILL.md', at: at(9, 1) },
  { kind: 'approval', approvalId: 'a1', tool: 'Bash', summary: 'git push origin HEAD', state: 'pending', tier: 'shell', at: at(9, 2) },
  { kind: 'approval', approvalId: 'a1', tool: 'Bash', summary: 'git push origin HEAD', state: 'allowed', tier: 'shell', at: at(9, 3) },
  { kind: 'approval', approvalId: 'a2', tool: 'Bash', summary: 'npm test', state: 'allowed', tier: 'shell', decidedBy: 'rule', at: at(9, 4) },
  { kind: 'tool', phase: 'call', toolId: 'e', name: 'Edit', summary: 'src/a.ts', paths: ['src/a.ts'], at: at(9, 5) },
  { kind: 'tool', phase: 'result', toolId: 'e', name: 'Edit', summary: '', paths: ['src/a.ts'], at: at(9, 6) },
  { kind: 'result', ok: true, subtype: 'success', costUsd: 1.5, usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 50 }, at: at(9, 10) },
  { kind: 'status', status: 'completed', at: at(9, 10) },
] });
const codex = session({ id: 'x1', provider: 'codex', model: 'gpt-5', status: 'failed', events: [
  { kind: 'status', status: 'starting', at: at(14) },
  { kind: 'tool', phase: 'call', toolId: 't', name: 'command', summary: 'npm test', at: at(14, 1) },
  { kind: 'tool', phase: 'result', toolId: 't', name: 'command', summary: '', isError: true, at: at(14, 2) },
  { kind: 'result', ok: false, subtype: 'failed', usage: { input_tokens: 400, cached_input_tokens: 100, output_tokens: 20 }, at: at(14, 5) },
  { kind: 'status', status: 'failed', at: at(14, 5) },
] });
const acp = session({ id: 'z1', provider: 'acp', status: 'completed', projectId: 'p2', events: [
  { kind: 'status', status: 'starting', at: at(16) },
  { kind: 'approval', approvalId: 'a3', tool: 'Bash', summary: 'rm -rf dist', state: 'pending', tier: 'shell', at: at(16, 1) },
  { kind: 'approval', approvalId: 'a3', tool: 'Bash', summary: 'rm -rf dist', state: 'expired', tier: 'shell', at: at(16, 11) },
  { kind: 'result', ok: true, subtype: 'success', at: at(16, 20) },
  { kind: 'status', status: 'completed', at: at(16, 20) },
] });
const running = session({ id: 'live', provider: 'claude', model: 'opus', status: 'awaiting-approval', events: [
  { kind: 'status', status: 'running', at: local(2026, 11, 11, 11, 50) },
  { kind: 'approval', approvalId: 'a4', tool: 'Bash', summary: 'docker compose up', state: 'pending', tier: 'shell', danger: 'starts containers', at: local(2026, 11, 11, 11, 55) },
] });

describe('dashboard aggregates', () => {
  const digests = [claude, codex, acp, running].map((r) => digestSession(r, opts));
  const b = rangeBuckets('7d', NOW);
  const nov10 = 5;

  it('reads a session once into its digest: turn time, fresh and cached tokens, approvals, evidence and skills opened', () => {
    const d = digests[0];
    expect(d.turns).toEqual([{ end: at(9, 10).getTime(), workMs: 10 * 60_000, result: true, costUsd: 1.5, fresh: 200, cached: 800, output: 50 }]);
    expect(d.approvals).toEqual([
      { askedAt: at(9, 2).getTime(), decidedAt: at(9, 3).getTime(), by: 'person', allowed: true, tier: 'shell', dangerous: false, command: 'git push origin HEAD' },
      { askedAt: null, decidedAt: at(9, 4).getTime(), by: 'rule', allowed: true, tier: 'shell', dangerous: false, command: 'npm test' },
    ]);
    expect(d.unchecked).toBe(true);
    expect(d.commands).toBe('pass');
    expect(d.skills).toEqual(['code-review']);
    expect(digests[1].commands).toBe('block');
    expect(digests[2].turns[0]).toMatchObject({ result: true, costUsd: null, fresh: null });
  });

  it('usage keeps cost apart per runtime and model, never draws a missing cost as zero, and names who reported none', () => {
    const u = usageSection(digests, b, 4);
    const by = (p: string) => u.series.find((s) => s.provider === p)!;
    expect(by('claude')).toMatchObject({ model: 'opus', costReported: true, tokensReported: true });
    expect(by('claude').cost[nov10]).toBe(1.5);
    expect(by('claude').fresh[nov10]).toBe(200);
    expect(by('claude').cached[nov10]).toBe(800);
    expect(by('codex').cost[nov10]).toBeNull();
    expect(by('codex')).toMatchObject({ costReported: false, tokensReported: true });
    expect(by('codex').fresh[nov10]).toBe(300);
    expect(u.costMissing).toEqual(['acp', 'codex']);
    expect(u.tokensMissing).toEqual(['acp']);
    expect(usageSection(digests, b, 2).series.map((s) => s.provider)).toEqual(['codex', '']);
  });

  it('counts how sessions ended, their turn time and their evidence, with "changed and not checked" only in software projects', () => {
    const o = outcomesSection(digests, b, new Set(['p1']));
    expect(o.ended.completed[nov10]).toBe(2);
    expect(o.ended.failed[nov10]).toBe(1);
    expect(o.work).toEqual({ count: 3, median: 10 * 60_000, p90: 20 * 60_000 });
    expect(o.evidence).toEqual({ finished: 3, warned: 2, failedCommand: 1, checked: 2, unchecked: 1 });
    expect(outcomesSection(digests, b, new Set()).evidence).toMatchObject({ checked: 0, unchecked: 0, warned: 1 });
  });

  it('approvals: by who decided, the wait for a person, a rule never counted as asked, and the commands asked most', () => {
    const p = approvalsSection(digests, b, 5);
    expect(p.decided.person[nov10]).toBe(1);
    expect(p.decided.rule[nov10]).toBe(1);
    expect(p.decided.timeout[nov10]).toBe(1);
    expect(p.tiers.shell).toBe(3);
    expect(p.wait).toEqual({ count: 1, median: 60_000, p90: 60_000 });
    expect(p.commands).toEqual([
      { command: 'git push origin HEAD', projectId: 'p1', asked: 1, allowed: 1 },
      { command: 'rm -rf dist', projectId: 'p2', asked: 1, allowed: 0 },
    ]);
  });

  it('now: what runs and how long the oldest request has waited, dangerous or not; a chat waiting on a person is not running', () => {
    expect(nowSection(digests)).toEqual({ running: 0, waiting: 1, waitingSince: local(2026, 11, 11, 11, 55).toISOString(), projects: [] });
  });

  it('ranks projects and agents by sessions, with cost null where none was reported', () => {
    const projects = projectCarriers(digests, b, 5, (id) => id.toUpperCase());
    expect(projects.map((c) => [c.label, c.sessions, c.costUsd])).toEqual([['P1', 3, 1.5], ['P2', 1, null]]);
    const agents = agentCarriers(digests, b, 5);
    expect(agents.find((c) => c.provider === 'acp')).toMatchObject({ tokens: null, costUsd: null });
    expect(agents.find((c) => c.provider === 'codex')).toMatchObject({ tokens: 320, cached: 100, costUsd: null });
  });

  it('memory counts what was held before the range and what each bucket added; skills count sessions that opened them', () => {
    const entries = [
      { id: '1', kind: 'fact' as const, text: 'a', projectId: null, createdAt: local(2026, 10, 1).toISOString() },
      { id: '2', kind: 'fact' as const, text: 'b', projectId: 'p1', createdAt: at(10).toISOString() },
      { id: '3', kind: 'fact' as const, text: 'c', projectId: 'p2', createdAt: at(11).toISOString() },
    ];
    expect(memorySection(entries, [], b, null)).toMatchObject({ total: 3, before: 1, waiting: 0 });
    const scoped = memorySection(entries, [], b, 'p1');
    expect(scoped.total).toBe(2);
    expect(scoped.added[nov10]).toBe(1);
    expect(skillsSection(digests, b, 3, 5)).toEqual({ enabled: 3, opened: [{ name: 'code-review', sessions: 1, wentWrong: 0 }] });
  });

  it('skills count the sessions that opened them and went wrong: failed, limited or a failing last command, not cancelled', () => {
    const skill = [{ id: 's1', name: 'code-review', path: '/skills/code-review/SKILL.md' }];
    const opened = { kind: 'tool' as const, phase: 'call' as const, toolId: 'r', name: 'Read', summary: 'skills/code-review/SKILL.md', at: at(10, 1) };
    const failed = session({ id: 'f1', provider: 'claude', status: 'failed', skills: skill, events: [{ kind: 'status', status: 'starting', at: at(10) }, opened] });
    const cancelled = session({ id: 'k1', provider: 'claude', status: 'cancelled', skills: skill, events: [{ kind: 'status', status: 'starting', at: at(11) }, { ...opened, at: at(11, 1) }] });
    const lastFailed = session({ id: 'l1', provider: 'codex', status: 'completed', skills: skill, events: [
      { kind: 'status', status: 'starting', at: at(12) }, { ...opened, at: at(12, 1) },
      { kind: 'tool', phase: 'call', toolId: 't', name: 'command', summary: 'npm test', at: at(12, 2) },
      { kind: 'tool', phase: 'result', toolId: 't', name: 'command', summary: '', isError: true, at: at(12, 3) },
    ] });
    const all = [claude, failed, cancelled, lastFailed].map((r) => digestSession(r, opts));
    expect(skillsSection(all, b, 1, 5).opened).toEqual([{ name: 'code-review', sessions: 4, wentWrong: 2 }]);
  });

  it('drills into the sessions behind a bar, by outcome or by usage, and by runtime and model', () => {
    const window = { from: b.starts[nov10], to: b.starts[nov10 + 1] };
    const name = (id: string, f: string) => f;
    expect(drill(digests, { kind: 'ended', ...window, status: 'failed', provider: null, model: null }, 10, name, new Set(['p1'])).rows.map((r) => [r.id, r.warning])).toEqual([['x1', 'failed-command']]);
    const usage = drill(digests, { kind: 'usage', ...window, status: null, provider: 'claude', model: 'opus' }, 10, name, new Set(['p1']));
    expect(usage).toMatchObject({ total: 1, rows: [{ id: 'c1', costUsd: 1.5, tokens: 250, cached: 800, warning: 'unchecked' }] });
    expect(drill(digests, { kind: 'ended', ...window, status: null, provider: null, model: null }, 2, name, new Set()).total).toBe(3);
  });

  it('the digest cache reads a record again only when it changed', () => {
    const cache = new Digests(opts);
    const r = structuredClone(codex);
    cache.of(r); cache.of(r);
    expect(cache.reads).toBe(1);
    r.events.push({ kind: 'log', text: 'more', at: at(15).toISOString(), seq: 99, turn: 1 });
    r.updatedAt = at(15).toISOString();
    cache.of(r);
    expect(cache.reads).toBe(2);
  });
});

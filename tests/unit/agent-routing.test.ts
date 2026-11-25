import { describe, expect, it } from 'vitest';
import type { AgentProfile, AgentState, SessionSummary, TaskKind } from '../../contracts/api.ts';
import { stateOf } from '../../server/src/features/routing/choices.ts';
import { AutoDecisions } from '../../server/src/features/routing/decisions.ts';
import { classifyTask } from '../../server/src/features/routing/kinds.ts';
import { lastLimit, limitEnds } from '../../server/src/features/routing/limits.ts';
import { resolveAgent, type AutoSettings, type Candidate } from '../../server/src/features/routing/resolve.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const words = loadConfig({ ACC_DATA_DIR: '.' }).autoWords;

describe('reading the kind of work from the request', () => {
  const rows: [string, TaskKind][] = [
    ['how does the session manager start a turn?', 'question'],
    ['What is in README.md', 'question'],
    ['can you fix the login bug?', 'change'],
    ['Please add a dark mode toggle', 'change'],
    ['summarize the meeting notes in notes.md', 'summary'],
    ['translate this paragraph into English', 'summary'],
    ['review the last commit for security problems', 'review'],
    ['plan the migration to the new API', 'plan'],
    ['draft an email to the team about the release', 'write'],
    ['compare the latest vector databases', 'research'],
    ['the build is red again?', 'question'],
    ['hello there', 'unknown'],
    ['', 'unknown'],
    ['كيف يعمل هذا الملف؟', 'question'],
    ['لخص هذا التقرير', 'summary'],
    ['أصلح الخطأ في صفحة الدخول', 'change'],
    ['explain the login flow and fix the redirect bug', 'question'],
  ];
  it.each(rows)('%s -> %s', (text, kind) => expect(classifyTask(text, null, words).kind).toBe(kind));

  it('takes the kind of work the person chose over any word', () => {
    expect(classifyTask('what does this do?', 'build', words)).toEqual({ kind: 'change', why: 'you chose the kind of work "build"' });
  });

  it('names the word that decided', () => expect(classifyTask('please refactor the parser', null, words).why).toBe('it says "refactor"'));
});

const ready: AgentState = { kind: 'ready', detail: 'ok', until: null };
const claude: Candidate = { id: 'claude', label: 'Claude Code', model: null, group: 'subscription', state: ready, probeMs: null, context: null };
const codex: Candidate = { id: 'codex', label: 'Codex', model: null, group: 'subscription', state: ready, probeMs: null, context: null };
const small: Candidate = { id: 'local:ollama:small', label: 'small', model: 'small', group: 'local', state: ready, probeMs: 900, context: 32_768 };
const big: Candidate = { id: 'local:ollama:big', label: 'big', model: 'big', group: 'local', state: ready, probeMs: 4_000, context: 32_768 };
const settings: AutoSettings = { order: ['claude', 'codex', 'local'], local: true, localKinds: ['question'], localModels: [], localMaxChars: 200 };
const localFirst: Partial<AutoSettings> = { order: ['local', 'claude', 'codex'] };
const limited = (c: Candidate): Candidate => ({ ...c, state: { kind: 'limited', detail: 'Usage limit reached; it resets 16 Nov, 14:53.', until: '2026-11-16T11:53:00Z' } });
const question = classifyTask('how does it work?', null, words);
const change = classifyTask('fix the bug', null, words);

describe('Auto picks an agent by rules', () => {
  const rows: { name: string; prompt?: string; kind: ReturnType<typeof classifyTask>; candidates: Candidate[]; s?: Partial<AutoSettings>; pick: string | null; skipped?: string[] }[] = [
    { name: 'first in the order when it is ready', kind: change, candidates: [claude, codex, small], pick: 'claude' },
    { name: 'skips an agent at its limit', kind: change, candidates: [limited(claude), codex], pick: 'codex', skipped: ['claude'] },
    { name: 'skips an agent that is not signed in', kind: change, candidates: [{ ...claude, state: { kind: 'signed-out', detail: 'no', until: null } }, codex], pick: 'codex', skipped: ['claude'] },
    { name: 'finds none when every agent is out', kind: change, candidates: [limited(claude), limited(codex)], s: { local: false }, pick: null },
    { name: 'keeps the person’s order over a local model allowed the work', kind: question, candidates: [claude, codex, small], pick: 'claude' },
    { name: 'falls back to a local model for a question when the subscriptions are out', kind: question, candidates: [limited(claude), limited(codex), small], pick: 'local:ollama:small', skipped: ['claude', 'codex'] },
    { name: 'a local model first when the person put it first', kind: question, candidates: [claude, codex, small], s: localFirst, pick: 'local:ollama:small' },
    { name: 'never a local model for a change', kind: change, candidates: [limited(claude), limited(codex), small], pick: null, skipped: ['claude', 'codex', 'local:ollama:small'] },
    { name: 'never a local model when local is off', kind: question, candidates: [claude, small], s: { ...localFirst, local: false }, pick: 'claude', skipped: ['local:ollama:small'] },
    { name: 'never an untested local model', kind: question, candidates: [{ ...small, state: { kind: 'untested', detail: '', until: null } }, claude], s: localFirst, pick: 'claude', skipped: ['local:ollama:small'] },
    { name: 'never a local model that failed its test', kind: question, candidates: [{ ...small, state: { kind: 'test-failed', detail: '', until: null } }, claude], s: localFirst, pick: 'claude', skipped: ['local:ollama:small'] },
    { name: 'never a local model for a long request', prompt: 'how '.repeat(80), kind: question, candidates: [small, claude], s: { order: ['local', 'claude'] }, pick: 'claude', skipped: ['local:ollama:small'] },
    { name: 'never a local model whose context its server does not report', kind: question, candidates: [{ ...small, context: null }, claude], s: localFirst, pick: 'claude', skipped: ['local:ollama:small'] },
    { name: 'the fastest tested local model first', kind: question, candidates: [big, small, claude], s: localFirst, pick: 'local:ollama:small' },
    { name: 'a local model the person named before a faster one', kind: question, candidates: [big, small, claude], s: { ...localFirst, localModels: ['big'] }, pick: 'local:ollama:big' },
    { name: 'the person’s order between subscriptions', kind: change, candidates: [claude, codex], s: { order: ['codex', 'claude'] }, pick: 'codex' },
    { name: 'never an agent missing from the order', kind: change, candidates: [claude, codex], s: { order: ['codex'] }, pick: 'codex' },
    { name: 'a change goes to a local model only when the person allowed changes', kind: change, candidates: [small, claude], s: { localKinds: ['question', 'change'], order: ['local', 'claude'] }, pick: 'local:ollama:small' },
  ];
  it.each(rows)('$name', ({ prompt, kind, candidates, s, pick, skipped }) => {
    const d = resolveAgent({ prompt: prompt ?? 'how does it work?', classified: kind, candidates, settings: { ...settings, ...s } });
    expect(d.agentId).toBe(pick);
    expect(d.reason).not.toBe('');
    if (skipped) expect(d.skipped.map((x) => x.agentId)).toEqual(skipped);
  });

  it('says why it skipped an agent at its limit and when the limit ends', () => {
    const d = resolveAgent({ prompt: 'fix', classified: change, candidates: [limited(claude), codex], settings });
    expect(d.skipped[0].reason).toContain('16 Nov');
    expect(d.reason).toBe('it is the first agent in your order that can take this');
  });

  it('says plainly that a local model was chosen for the kind of work', () => {
    expect(resolveAgent({ prompt: 'how does it work?', classified: question, candidates: [small, claude], settings: { ...settings, ...localFirst } }).reason).toMatch(/question work .* local model/);
  });

  it('gives the same answer for the same input', () => {
    const input = { prompt: 'how does it work?', classified: question, candidates: [big, small, claude, codex], settings };
    expect(resolveAgent(input)).toEqual(resolveAgent(input));
  });
});

describe('when a usage limit ends', () => {
  const at = new Date('2026-11-11T10:00:00Z');
  it.each([
    ['Claude AI usage limit reached|1794830013', '2026-11-16T11:53:33.000Z'],
    ["You've hit your usage limit. Try again in 2 hours 30 minutes.", '2026-11-11T12:30:00.000Z'],
    ['You have hit your usage limit, try again in 4 days', '2026-11-15T10:00:00.000Z'],
  ])('%s', (text, iso) => expect(limitEnds(text, at)?.toISOString()).toBe(iso));

  it('reads a full date', () => expect(limitEnds('Usage limit reached. Try again at Nov 16th, 2026 9:41 AM.', at)?.getFullYear()).toBe(2026));
  it('reads a time alone as the next one', () => {
    const end = limitEnds('limit reached, resets 3pm', at)!;
    expect(end > at && end.getHours() === 15).toBe(true);
  });
  it('says nothing when the message names no end', () => expect(limitEnds('usage limit reached', at)).toBeNull());
});

describe('the last session’s limit', () => {
  const now = new Date('2026-11-11T12:00:00Z');
  const isLimit = (t: string) => /limit/i.test(t);
  const summary = (over: Partial<SessionSummary>): SessionSummary => ({ id: 'x', provider: 'claude', status: 'failed', updatedAt: '2026-11-11T11:00:00Z', failure: 'usage limit reached', ...over }) as SessionSummary;

  it('holds a limit that names no end for the configured time', () => {
    expect(lastLimit([summary({})], 'claude', isLimit, now, 3_600_000 * 5)).toEqual({ until: new Date('2026-11-11T16:00:00Z'), assumed: true });
  });
  it('is cleared by a later success', () => {
    expect(lastLimit([summary({}), summary({ id: 'y', status: 'completed', failure: null, updatedAt: '2026-11-11T11:30:00Z' })], 'claude', isLimit, now, 18_000_000)).toBeNull();
  });
  it('ignores a session on a profile with its own endpoint', () => {
    expect(lastLimit([summary({ profileId: 'agent-1' })], 'claude', isLimit, now, 18_000_000)).toBeNull();
  });
  it('is over once its end has passed', () => {
    expect(lastLimit([summary({ failure: 'usage limit reached|1762858800' })], 'claude', isLimit, now, 18_000_000)).toBeNull();
  });
});

describe('each agent’s state', () => {
  const base: AgentProfile = { id: 'claude', label: 'Claude Code', runtime: 'claude', model: null, local: false, service: null, description: '', modes: [], available: true, problem: null, builtin: true };
  const inputs = { account: () => null, sessions: [], isLimit: () => false, now: new Date(), holdMs: 1, minContext: 32_768 };
  it('a runtime reporting its limit', () => {
    expect(stateOf(base, { ...inputs, account: () => ({ signedIn: true, limited: true, until: '2026-11-16T11:53:33Z', detail: 'x' }) }).kind).toBe('limited');
  });
  it('a runtime not signed in', () => expect(stateOf(base, { ...inputs, account: () => ({ signedIn: false, limited: false, until: null, detail: 'x' }) }).kind).toBe('signed-out'));
  it('a runtime not read yet is unknown, not ready', () => expect(stateOf(base, inputs).kind).toBe('unknown'));
  const local = { ...base, id: 'local:ollama:m', runtime: 'codex' as const, model: 'm', local: true, builtin: false, discovered: true };
  it('a local model never tested', () => expect(stateOf(local, inputs).kind).toBe('untested'));
  it('a local model that passed, said honestly', () => {
    const s = stateOf({ ...local, probe: { ok: true, detail: '', ms: 1, at: '2026-11-11T10:00:00Z' } }, inputs);
    expect([s.kind, s.detail.includes('not that it can do real work')]).toEqual(['ready', true]);
  });
  it('a local model with too little context cannot run, and says where to change it', () => {
    const s = stateOf({ ...local, service: 'Ollama', probe: { ok: true, detail: '', ms: 1, at: '2026-11-11T10:00:00Z', context: 4_096 } }, inputs);
    expect(s.kind).toBe('unavailable');
    expect(s.detail).toMatch(/4k tokens .* at least 32k/);
    expect(s.detail).toContain('Context length');
  });
  it('a local model with enough context is ready', () => {
    expect(stateOf({ ...local, probe: { ok: true, detail: '', ms: 1, at: '2026-11-11T10:00:00Z', context: 32_768 } }, inputs).kind).toBe('ready');
    expect(stateOf({ ...local, probe: { ok: true, detail: '', ms: 1, at: '2026-11-11T10:00:00Z', context: 16_384 } }, inputs).kind).toBe('unavailable');
  });
  it('an unavailable profile keeps its reason', () => expect(stateOf({ ...base, available: false, problem: 'gone' }, inputs)).toEqual({ kind: 'unavailable', detail: 'gone', until: null }));
});

describe('the decision kept for the session', () => {
  const decision = { agentId: 'claude', label: 'Claude Code', kind: 'change' as const, reason: 'it is first in your order', skipped: [] };
  it('marks a start on another agent as overridden, and is taken once', () => {
    const d = new AutoDecisions(60_000);
    d.remember('p', decision);
    expect(d.take('p', 'codex')).toEqual({ agentId: 'claude', kind: 'change', reason: 'it is first in your order', chosen: 'codex', overridden: true });
    expect(d.take('p', 'codex')).toBeNull();
  });
  it('marks the same agent as kept', () => {
    const d = new AutoDecisions(60_000);
    d.remember('p', decision);
    expect(d.take('p', 'claude')?.overridden).toBe(false);
  });
});

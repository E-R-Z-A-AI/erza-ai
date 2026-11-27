import { describe, expect, it } from 'vitest';
import type { RuntimeStepHandle, RuntimeStepRequest } from '../../server/src/features/workflows/engine/port.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { continueFromIssue } from '../../server/src/features/workflows/continue-checks.ts';
import { sdlcItemDefinition } from '../../server/src/features/workflows/templates/sdlc.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';

const result = (turn: number, costUsd: number, input: number) => ({ kind: 'result', turn, ok: true, costUsd, usage: { input_tokens: input, output_tokens: 10 } });
const built = () => ({ id: 's1', status: 'completed', turn: 1, provider: 'claude', projectId: 'proj', origin: 'workflow', profileId: 'a', persona: { id: 'p' }, unattended: true, root: '/copy', providerSessionId: 'x', events: [{ kind: 'text', turn: 1, text: 'built' }, result(1, 1, 1000)] });

function rig(over: { prior?: Record<string, unknown>; cont?: 'ok' | 'throw' | 'dead'; hasContinue?: boolean; cwd?: string; reused?: boolean }) {
  const prior = { ...built(), ...over.prior } as ReturnType<typeof built> & Record<string, unknown>;
  const fresh = { id: 's2', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'fresh' }, result(1, 0.5, 4000)] };
  const calls = { create: 0, continue: [] as unknown[][] };
  const sessions = {
    create: (() => { calls.create++; return fresh; }) as never,
    get: ((id: string) => (id === 's1' ? prior : fresh)) as never,
    cancel: (() => true) as never,
    ...(over.hasContinue === false ? {} : {
      continue: ((...a: unknown[]) => {
        calls.continue.push(a);
        if (over.cont === 'throw') throw new Error('Codex sessions cannot be continued.');
        prior.status = 'completed'; prior.turn = 2;
        if (over.cont === 'dead') { prior.status = 'failed'; prior.events.push({ kind: 'error', turn: 2, message: 'sandbox' } as never); return prior; }
        prior.events.push({ kind: 'text', turn: 2, text: 'fixed' } as never, result(2, 0.25, 1500) as never);
        return prior;
      }) as never,
    }),
  };
  const run = sessionStep({
    labelChars: 120, pollMs: 1,
    spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
    sessions, projects: { get: () => ({ id: 'proj', path: '/p' }) as never },
    personas: { open: async () => ({ session: { id: 'p', name: 'Builder', denies: [] }, text: 'build', profileId: 'a' }) as never },
    copy: async () => ({ cwd: over.cwd ?? '/copy', ...(over.reused === false ? { id: 'copy1' } : {}) }),
    earlier: async () => 's1',
  });
  const handles: RuntimeStepHandle[] = [];
  const go = () => run({
    projectId: 'proj', personaId: 'p', prompt: 'fix', nodeId: 'fix', runId: 'r', continueFrom: 'build', attended: false, signal: new AbortController().signal,
    handoff: [{ key: 'built', from: ['build'], text: 'REPORT', truncated: false }, { key: 'review', from: ['review'], text: 'FINDINGS', truncated: false }],
    item: { index: 0, label: 'P-1', parallel: false, cardId: 'c1' }, onHandle: (h: RuntimeStepHandle) => { handles.push(h); },
  } as unknown as RuntimeStepRequest);
  return { go, calls, handles };
}

describe('a step with continueFrom', () => {
  it('continues the earlier session with the same attendance, sends only what it has not seen, and counts only its own turn', async () => {
    const r = rig({});
    const out = await r.go();
    expect(r.calls.create).toBe(0);
    const [id, prompt, , , , , as] = r.calls.continue[0] as [string, string, unknown, unknown, unknown, unknown, { unattended: boolean }];
    expect(id).toBe('s1');
    expect(prompt).toContain('FINDINGS');
    expect(prompt).not.toContain('REPORT');
    expect(as.unattended).toBe(true);
    expect(out.text).toBe('fixed');
    expect(out.costUsd).toBeCloseTo(0.25);
    expect(out.tokens).toEqual({ inputTokens: 1500, outputTokens: 10 });
    expect(r.handles.at(-1)).toMatchObject({ sessionId: 's1', resumed: true });
  });

  it.each([
    ['the agent cannot resume', { cont: 'throw' as const }],
    ['the host cannot continue sessions', { hasContinue: false }],
    ['the earlier session ran on another agent profile', { prior: { profileId: 'b' } }],
    ['the earlier session was attended', { prior: { unattended: false } }],
    ['the item copy is not the one it worked in', { cwd: '/elsewhere' }],
    ['the item copy was made new', { reused: false }],
    ['the earlier session did not end cleanly', { prior: { status: 'failed' } }],
    ['the continued turn dies before it starts (sandbox could not be reattached)', { cont: 'dead' as const }],
  ])('starts fresh when %s', async (_why, over) => {
    const r = rig(over);
    const out = await r.go();
    expect(r.calls.create).toBe(1);
    expect(out.text).toBe('fresh');
    expect(r.handles.at(-1)).toMatchObject({ sessionId: 's2', resumed: false });
  });
});

describe('continueFrom validation', () => {
  const def = sdlcItemDefinition({ personas: { builder: 'b', reviewer: 'r' }, projectId: 'p', kit: false });
  const withFrom = (id: string, from: string): WorkflowDefinition => ({ ...def, nodes: def.nodes.map((n) => (n.id === id ? { ...n, config: { ...(n.config as object), continueFrom: from } } : n)) });
  it('accepts the template, which continues build in fix', () => {
    expect((def.nodes.find((n) => n.id === 'fix')!.config as { continueFrom?: string }).continueFrom).toBe('build');
    expect(continueFromIssue(def, 'fix')).toBeNull();
  });
  it('refuses a missing step, itself, a non-persona step, another persona and a step that does not run earlier', () => {
    expect(continueFromIssue(withFrom('fix', 'nope'), 'fix')).toMatch(/not a step/);
    expect(continueFromIssue(withFrom('fix', 'fix'), 'fix')).toMatch(/itself/);
    expect(continueFromIssue(withFrom('fix', 'tellclean'), 'fix')).toMatch(/not a persona step/);
    expect(continueFromIssue(withFrom('fix', 'review'), 'fix')).toMatch(/another persona/);
    expect(continueFromIssue(withFrom('build', 'fix'), 'build')).toMatch(/does not run before/);
  });
});

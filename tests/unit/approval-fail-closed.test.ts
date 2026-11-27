import { describe, expect, it } from 'vitest';
import type { SessionEventBody, SessionRecord } from '../../contracts/api.ts';
import { ApprovalCoordinator, QUESTION_UNANSWERED, type TurnGate } from '../../server/src/features/sessions/approval-coordinator.ts';
import type { CommandRules } from '../../server/src/features/sessions/command-rules.ts';
import type { Live } from '../../server/src/features/sessions/live.ts';
import { WrittenPaths } from '../../server/src/features/sessions/written-paths.ts';
import type { DataGuard } from '../../server/src/features/data-guard/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const boom = () => { throw new Error('boom'); };
function setup(over: { policy?: () => never; match?: () => never; screen?: () => never; timeoutMs?: string; questionMs?: string } = {}) {
  const config = loadConfig({ ...isolatedEnv(tempDir('fail-closed')), ACC_APPROVAL_TIMEOUT_MS: over.timeoutMs ?? '600000', ACC_QUESTION_TIMEOUT_MS: over.questionMs ?? '14400000', ACC_GUARD_BREAKER_REFUSALS: '0' });
  const events: SessionEventBody[] = [];
  const live = {
    record: { id: 's1', projectId: 'p1', root: tempDir('fail-closed-root'), status: 'running', events: [], turn: 1 } as unknown as SessionRecord,
    abort: new AbortController(), approvals: new Map(), listeners: new Set(), grants: new Set(), written: new WrittenPaths(),
    guard: { screen: over.screen ?? (() => null) } as unknown as DataGuard,
  } as Live;
  const rules = { match: over.match ?? (() => null), used: () => {}, offer: () => null } as unknown as CommandRules;
  const coordinator = new ApprovalCoordinator({ config, audit: () => {}, policy: over.policy ?? (() => undefined), trusted: () => false, runUnreadable: () => false, rules, emit: (_l, body) => events.push(body), asks: () => true, breaker: () => {} });
  const gate: TurnGate = { unattended: false, servers: [], signal: new AbortController().signal, open: () => true, runtime: { name: 'Test', approvals: true }, policy: { deniedTiers: [], dataGuard: { on: true, mode: 'block' } } };
  return { coordinator, live, gate, events };
}

describe('every guard on the request path refuses when it cannot decide (AC-6)', () => {
  it('decideRequest failing: the project policy cannot be read', async () => {
    const { coordinator, live, gate } = setup({ policy: boom });
    expect(await coordinator.request(live, gate)('Bash', 'npm test', new AbortController().signal, undefined, { command: 'npm test' })).toEqual({ allow: false, reason: 'ERZA could not check this request, so it was refused: boom' });
  });

  it('decideRequest failing: a command rule cannot be matched', async () => {
    const { coordinator, live, gate } = setup({ match: boom });
    expect((await coordinator.request(live, gate)('Bash', 'npm test', new AbortController().signal, undefined, { command: 'npm test' })).allow).toBe(false);
  });

  it('the floor and the data guard failing: the call is refused, and said in the conversation', () => {
    const { coordinator, live, gate, events } = setup({ screen: boom });
    expect(coordinator.floor(live, gate)('Bash', 'curl https://example.test', { command: 'curl https://example.test' })).toBe('ERZA could not check this call, so it was refused: boom');
    expect(events.at(-1)).toMatchObject({ kind: 'approval', state: 'denied', decidedBy: 'error' });
  });

  it('the persona gate on the floor: a denied tier is refused whatever else allows it', () => {
    const { coordinator, live, gate } = setup();
    expect(coordinator.floor(live, { ...gate, policy: { ...gate.policy, deniedTiers: ['shell'] } })('Bash', 'ls')).toMatch(/may not use shell tools/);
  });

  it('the floor refuses a write outside a task\'s scope when the mode never asks, and leaves it to the person when it does', () => {
    const { coordinator, live, gate } = setup();
    live.record.teamWrites = ['src/**'];
    const outside = { paths: [`${live.record.root}/docs/x.md`] };
    expect(coordinator.floor(live, gate)('Write', 'docs/x.md', outside)).toBeNull();
    const closed = new ApprovalCoordinator({ config: loadConfig({ ...isolatedEnv(tempDir('scope-floor')) }), audit: () => {}, policy: () => undefined, trusted: () => false, runUnreadable: () => false, rules: {} as CommandRules, emit: () => 0, asks: () => false, breaker: () => {} });
    expect(closed.floor(live, gate)('Write', 'docs/x.md', outside)).toMatch(/outside the files the lead gave this task \(src\/\*\*\)/);
    expect(closed.floor(live, gate)('Write', 'src/a.ts', { paths: [`${live.record.root}/src/a.ts`] })).toBeNull();
  });

  it('an approval nobody answers is refused when its time runs out', async () => {
    const { coordinator, live, gate } = setup({ timeoutMs: '20' });
    expect(await coordinator.request(live, gate)('Write', 'notes.md', new AbortController().signal)).toEqual({ allow: false, reason: 'No decision within the approval time limit.' });
  });

  it('a question to the person outlasts the approval time, and unanswered tells the agent not to guess', async () => {
    const { coordinator, live, gate } = setup({ timeoutMs: '20', questionMs: '80' });
    const questions = [{ question: 'Which branch model?', header: 'Branch', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }];
    const began = Date.now();
    const out = await coordinator.request(live, gate)('AskUserQuestion', 'Which branch model?', new AbortController().signal, undefined, { questions });
    expect(Date.now() - began).toBeGreaterThanOrEqual(70);
    expect(out).toEqual({ allow: false, reason: QUESTION_UNANSWERED });
  });
});

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProviderDescriptor, SessionEventBody, SessionRecord } from '../../contracts/api.ts';
import { approvalRequiredFor, resolvePolicy, type Policy } from '../../server/src/features/access/index.ts';
import { PersonaDirectory, PersonaPlacements, PersonaStore } from '../../server/src/features/personas/index.ts';
import { fieldsFromV1 } from '../../server/src/features/personas/legacy.ts';
import { ApprovalCoordinator, type TurnGate } from '../../server/src/features/sessions/approval-coordinator.ts';
import type { CommandRules } from '../../server/src/features/sessions/command-rules.ts';
import type { Live } from '../../server/src/features/sessions/live.ts';
import { approvalUnheld } from '../../server/src/features/sessions/persona-gate.ts';
import { codexDescriptor } from '../../server/src/features/sessions/providers/codex.ts';
import { WrittenPaths } from '../../server/src/features/sessions/written-paths.ts';
import type { DataGuard } from '../../server/src/features/data-guard/index.ts';
import { policyAsk } from '../../server/src/features/workflows/engine/policy-gate.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

function personaWorld(env: Record<string, string> = {}) {
  const dir = tempDir('guard-persona');
  const config = loadConfig({ ACC_DATA_DIR: path.join(dir, 'data'), ...env });
  const store = new PersonaStore(new Store(config.dataDir), config);
  const directory = new PersonaDirectory(store, config, new PersonaPlacements(new Store(config.dataDir)));
  const created: unknown[] = [];
  const run = sessionStep({
    labelChars: 120,
    spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
    sessions: { create: ((...args: unknown[]) => { created.push(args); throw new Error('a session started'); }) as never, get: () => undefined as never, cancel: () => true as never },
    projects: { get: () => ({ id: 'proj' }) as never }, personas: directory, pollMs: 1,
  });
  const step = (personaId: string) => run({ projectId: 'proj', personaId, prompt: 'go', nodeId: 'n', onHandle: () => {}, signal: new AbortController().signal } as never);
  return { store, directory, created, step };
}

describe('the persona gate fails closed: nothing runs (spec 04 AC-6)', () => {
  it('an unknown persona starts no session', async () => {
    const w = personaWorld();
    await expect(w.directory.open('no-such-persona')).rejects.toMatchObject({ status: 404 });
    await expect(w.step('no-such-persona')).rejects.toThrow(/no persona "no-such-persona"/);
    expect(w.created).toEqual([]);
  });

  it('a persona that does not compile starts no session', async () => {
    const w = personaWorld({ ACC_PERSONA_COMPILED_CHARS: '200' });
    const made = w.store.create(fieldsFromV1({ name: 'Wordy', instructions: 'x'.repeat(500), instructionsFile: null, profileId: 'claude', denies: [], budgetUsdPerMonth: null, next: null }));
    await expect(w.directory.open(made.id)).rejects.toMatchObject({ status: 409 });
    await expect(w.step(made.id)).rejects.toThrow(/over the limit|longer than/);
    expect(w.created).toEqual([]);
  });
});

function coordinatorWorld(policy: Partial<TurnGate['policy']>, unattended = false) {
  const config = loadConfig({ ...isolatedEnv(tempDir('required')), ACC_GUARD_BREAKER_REFUSALS: '0' });
  const events: SessionEventBody[] = [];
  const live = {
    record: { id: 's1', projectId: 'p1', root: tempDir('required-root'), status: 'running', events: [], turn: 1 } as unknown as SessionRecord,
    abort: new AbortController(), approvals: new Map(), listeners: new Set(), grants: new Set(), written: new WrittenPaths(),
    guard: { screen: () => null } as unknown as DataGuard,
  } as Live;
  const rules = { match: () => ({ id: 'r1', pattern: 'git push' }), used: () => {}, offer: () => null, kindOf: () => null, matchKind: () => null } as unknown as CommandRules;
  const allowAll = { read: 'allow-logged', write: 'allow-logged', shell: 'allow-logged', network: 'allow-logged', external: 'allow-logged' } as const;
  const coordinator = new ApprovalCoordinator({ config, audit: () => {}, policy: () => allowAll, trusted: () => true, runUnreadable: () => false, rules, emit: (_l, body) => events.push(body), asks: () => true, breaker: () => {} });
  const gate: TurnGate = { unattended, servers: [], signal: new AbortController().signal, open: () => true, runtime: { name: 'Test', approvals: true }, policy: { deniedTiers: [], dataGuard: { on: false, mode: 'warn' }, ...policy } };
  return { coordinator, live, gate, events };
}

describe('approvalRequired in sessions', () => {
  it('matches a tool, a tier, or a program and its subcommand, not a word anywhere in the command', () => {
    expect(approvalRequiredFor(['Write'], ['write', 'write'])).toBe('Write');
    expect(approvalRequiredFor([], ['Bash'])).toBeNull();
    const ask = (required: string[], command: string) => { const w = coordinatorWorld({ approvalRequired: required }); return w.coordinator.mustAsk(w.live, w.gate)('Bash', command, { command }); };
    expect(ask(['push'], 'git push origin feature')).toBe(true);
    expect(ask(['push'], 'git -C repo push')).toBe(true);
    expect(ask(['git push'], 'git push')).toBe(true);
    expect(ask(['npm publish'], 'cd x && npm publish --tag next')).toBe(true);
    expect(ask(['shell'], 'ls')).toBe(true);
    expect(ask(['push'], 'echo push')).toBe(false);
    expect(ask(['npm publish'], 'npm test')).toBe(false);
  });

  it('finds the subcommand past option values, aliases and a third word', () => {
    const ask = (required: string[], command: string) => { const w = coordinatorWorld({ approvalRequired: required }); return w.coordinator.mustAsk(w.live, w.gate)('Bash', command, { command }); };
    expect(ask(['npm publish'], 'npm --workspace x publish')).toBe(true);
    expect(ask(['publish'], 'npm --workspace x publish')).toBe(true);
    expect(ask(['kubectl delete'], 'kubectl --context prod delete pod a')).toBe(true);
    expect(ask(['gh pr merge'], 'gh -R o/r pr merge 12')).toBe(true);
    expect(ask(['pr merge'], 'gh -R o/r pr merge 12')).toBe(true);
    expect(ask(['dotnet nuget push'], 'dotnet nuget push pkg.nupkg')).toBe(true);
    expect(ask(['push'], 'dotnet nuget push pkg.nupkg')).toBe(true);
    expect(ask(['push'], 'git -c alias.p=push p')).toBe(true);
    expect(ask(['deploy'], 'git -c alias.x=status x')).toBe(true);
    expect(ask(['push'], 'npm run push')).toBe(true);
    expect(ask(['kubectl delete'], 'kubectl get pods')).toBe(false);
    expect(ask(['gh pr merge'], 'gh pr view 12')).toBe(false);
  });

  it('names git commit, though a commit message is data', () => {
    const ask = (required: string[], command: string) => { const w = coordinatorWorld({ approvalRequired: required }); return w.coordinator.mustAsk(w.live, w.gate)('Bash', command, { command }); };
    expect(ask(['commit'], 'git commit -m x')).toBe(true);
    expect(ask(['git commit'], 'git commit -m x')).toBe(true);
    expect(ask(['push'], 'git commit -m push')).toBe(false);
    expect(ask(['push'], 'git log --grep push')).toBe(false);
  });

  it('brings a named call to the person even where a rule, the project policy and a trusted project would allow it, and offers no session grant', async () => {
    const { coordinator, live, gate, events } = coordinatorWorld({ approvalRequired: ['push'] });
    const pending = coordinator.request(live, gate)('Bash', 'git push', new AbortController().signal, { covers: 'git push', keys: ['git push'] }, { command: 'git push' });
    const asked = events.find((e) => e.kind === 'approval');
    expect(asked).toMatchObject({ state: 'pending' });
    expect(asked).not.toHaveProperty('scope');
    expect(coordinator.mustAsk(live, gate)('Bash', 'git push', { command: 'git push' })).toBe(true);
    expect(coordinator.mustAsk(live, gate)('Bash', 'npm test', { command: 'npm test' })).toBe(false);
    for (const [, held] of live.approvals) held.resolve({ allow: false, reason: 'done' });
    await pending;
  });

  it('leaves routine work as it was: an unnamed call is still allowed by the rule', async () => {
    const { coordinator, live, gate } = coordinatorWorld({ approvalRequired: ['push'] });
    expect(await coordinator.request(live, gate)('Bash', 'npm test', new AbortController().signal, undefined, { command: 'npm test' })).toMatchObject({ allow: true });
  });

  it('refuses a named call in an unattended run, where nobody can be asked', async () => {
    const { coordinator, live, gate } = coordinatorWorld({ approvalRequired: ['push'] }, true);
    expect(await coordinator.request(live, gate)('Bash', 'git push', new AbortController().signal, undefined, { command: 'git push' })).toMatchObject({ allow: false });
  });

  it('starts no turn on a runtime or mode that could act without asking', () => {
    const d = (over: Partial<ProviderDescriptor['capabilities']>, asks: boolean) => ({ name: 'R', capabilities: { approvals: true, ...over }, modes: [{ value: 'm', label: 'M', note: '', asks }] }) as unknown as ProviderDescriptor;
    expect(approvalUnheld(d({}, true), 'm', [])).toBeNull();
    expect(approvalUnheld(d({}, true), 'm', ['push'])).toBeNull();
    expect(approvalUnheld(d({ forcesAsk: true }, false), 'm', ['push'])).toBeNull();
    expect(approvalUnheld(d({}, false), 'm', ['push'])).toMatch(/asks the person before push/);
    expect(approvalUnheld(d({ approvals: false }, true), 'm', ['push'])).toMatch(/can act without asking/);
  });

  it('lets a Codex turn start in a mode that asks, and otherwise says why and what to choose instead', () => {
    const codex = codexDescriptor('app-server');
    expect(approvalUnheld(codex, 'read-only', ['push'])).toBeNull();
    const refused = approvalUnheld(codex, 'workspace-write', ['push', 'deploy']);
    expect(refused).toMatch(/asks the person before push, deploy/);
    expect(refused).toMatch(/"Workspace write sandbox" mode/);
    expect(refused).toMatch(/cannot be known before the turn/);
    expect(refused).toMatch(/"Read-only sandbox"/);
    expect(refused).toMatch(/Claude Code/);
    expect(approvalUnheld(codexDescriptor('sdk'), 'read-only', ['push'])).toMatch(/does not send its tool calls to ERZA.*Claude Code/);
  });
});

describe('approvalRequired in workflows', () => {
  const req = { kind: 'http', runId: 'r', nodeId: 'call', scope: { kind: 'personal' }, projectId: 'p' } as never;
  const with_ = (p: Partial<Policy>) => policyAsk({ policies: { effective: async () => ({ ...resolvePolicy([]), ...p }) } });

  it('asks before a step kind or an agent tool the policy names, and not otherwise', async () => {
    expect(await with_({ approvalRequired: ['http'] })(req)).toMatch(/policy asks the person before http/);
    expect(await with_({ approvalRequired: ['send_mail'] })({ ...(req as object), kind: 'tool', tool: 'send_mail', toolKey: 'mail:send_mail' } as never)).toMatch(/agent's tool mail:send_mail/);
    expect(await with_({ approvalRequired: ['notify'] })(req)).toBeNull();
    expect(await with_({})(req)).toBeNull();
  });

  it('holds one MCP tool entry in sessions and workflows alike', async () => {
    const w = coordinatorWorld({ approvalRequired: ['create_issue'] });
    expect(w.coordinator.mustAsk(w.live, w.gate)('mcp__github__create_issue', 'create', {})).toBe(true);
    expect(w.coordinator.mustAsk(w.live, w.gate)('github/create_issue', 'create', {})).toBe(true);
    expect(w.coordinator.mustAsk(w.live, w.gate)('mcp__github__list_issues', 'list', {})).toBe(false);
    const call = { ...(req as object), kind: 'tool', tool: 'GitHub/create_issue', toolKey: 'mcp:c1/create_issue' } as never;
    expect(await with_({ approvalRequired: ['create_issue'] })(call)).toMatch(/policy asks the person before create_issue/);
    expect(await with_({ approvalRequired: ['list_issues'] })(call)).toBeNull();
  });

  it('asks when the policy cannot be read', async () => {
    expect(await policyAsk({ policies: { effective: async () => { throw new Error('down'); } } })(req)).toMatch(/could not be read/);
  });
});

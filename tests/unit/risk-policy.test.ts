import { describe, expect, it } from 'vitest';
import type { ApprovalPolicy, RiskTier } from '../../contracts/api.ts';
import { decideRequest, mcpToolRule, uniqueServerNames, type RequestFacts } from '../../server/src/features/sessions/policy.ts';
import type { McpLaunch } from '../../server/src/features/sessions/providers/types.ts';
import { ALWAYS_ASK, riskTier } from '../../server/src/features/sessions/risk.ts';
import { screenRequest } from '../../server/src/features/sessions/protected.ts';
import { acpDetail } from '../../server/src/features/sessions/providers/acp.ts';
import { claudeSessionRule } from '../../server/src/features/sessions/providers/claude.ts';
import { changePaths, commandRequest } from '../../server/src/features/sessions/providers/codex-app-server.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { tempDir } from '../support/fixture.ts';

describe('risk tiers', () => {
  it('maps every known tool name, Claude built-ins and Codex labels included', () => {
    const expected: Record<string, string> = {
      Read: 'read', Grep: 'read', Glob: 'read', LS: 'read', TodoWrite: 'read', Skill: 'read',
      Write: 'write', Edit: 'write', MultiEdit: 'write', NotebookEdit: 'write', apply_patch: 'write', 'file change': 'write',
      Bash: 'shell', PowerShell: 'shell', command: 'shell', KillShell: 'shell', Task: 'shell', Agent: 'shell', Monitor: 'shell', ExitPlanMode: 'shell',
      WebFetch: 'network', WebSearch: 'network',
    };
    expect(Object.fromEntries(Object.keys(expected).map((t) => [t, riskTier(t)]))).toEqual(expected);
  });

  it('puts MCP tools of either runtime at external, and anything unknown at the highest tier', () => {
    expect(riskTier('mcp__fixture__echo_marker')).toBe('external');
    expect(riskTier('fixture/echo_marker')).toBe('external');
    expect(riskTier('mcp__Read')).toBe('external');
    for (const unknown of ['Unknown', 'read', 'bash', 'toString', 'constructor', '__proto__', 'hasOwnProperty', '', ' Read', 'Read ']) expect(riskTier(unknown)).toBe('external');
  });

  it('cannot be moved by a name that merely looks like a lower tool', () => {
    expect(riskTier('Read/../Bash')).toBe('external');
    expect(riskTier('Bash\u0000Read')).toBe('external');
  });

  it('always asks for leaving plan mode and for a question to the person', () => {
    expect([...ALWAYS_ASK]).toEqual(['ExitPlanMode', 'AskUserQuestion']);
  });
});

// The tier policy and MCP rules alone, as the old policyDecision answered them.
const policyDecision = (tool: string, tier: RiskTier, servers: McpLaunch[], policy: ApprovalPolicy | undefined) => {
  const v = decideRequest({ tool, tier, command: undefined, danger: null, unattended: false, servers, policy, rule: () => null, offer: undefined, granted: () => false });
  return v && { allow: v.allow, reason: v.reason };
};

describe('the policy decision', () => {
  const server = (name: string, toolRules: Record<string, 'allow' | 'deny'>): McpLaunch => ({ name, transport: 'stdio', command: 'x', args: [], env: {}, toolRules });

  it('asks by default and allows a tier the project set to allow-logged', () => {
    expect(policyDecision('Bash', 'shell', [], undefined)).toBeNull();
    expect(policyDecision('Bash', 'shell', [], { write: 'allow-logged' })).toBeNull();
    expect(policyDecision('Bash', 'shell', [], { shell: 'ask' })).toBeNull();
    expect(policyDecision('Bash', 'shell', [], { shell: 'allow-logged' })).toEqual({ allow: true, reason: 'Allowed by your policy for shell.' });
  });

  it('never lets a tier policy answer for leaving plan mode', () => {
    expect(policyDecision('ExitPlanMode', 'shell', [], { read: 'allow-logged', write: 'allow-logged', shell: 'allow-logged', network: 'allow-logged', external: 'allow-logged' })).toBeNull();
  });

  it('gives two connections that sanitise alike distinct runtime names', () => {
    expect(uniqueServerNames([{ name: 'a.b' }, { name: 'a_b' }, { name: 'c' }]).map((s) => s.name)).toEqual(['a.b', 'a_b_2', 'c']);
  });

  it('matches per-tool MCP rules by the exact name each runtime uses, deny first', () => {
    const servers = [server('my.srv', { 'x.y': 'allow', drop: 'deny' })];
    // Claude's sanitised name cannot tell x.y from x_y, so an allow on an unclean name asks there; a deny still applies.
    expect(mcpToolRule('mcp__my_srv__x_y', servers)).toBeNull();
    expect(mcpToolRule('my_srv/x.y', servers)).toBe('allow');
    expect(mcpToolRule('mcp__my_srv__drop', servers)).toBe('deny');
    expect(mcpToolRule('my_srv/drop', servers)).toBe('deny');
    expect(mcpToolRule('mcp__my_srv__other', servers)).toBeNull();
    expect(mcpToolRule('mcp__other__x_y', servers)).toBeNull();
    expect(mcpToolRule('x.y', servers)).toBeNull();
    // The same tool denied by one server entry and allowed by another stays denied.
    expect(mcpToolRule('mcp__s__t', [server('s', { t: 'allow' }), server('s', { t: 'deny' })])).toBe('deny');
    expect(policyDecision('mcp__my_srv__drop', 'external', servers, { external: 'allow-logged' })).toEqual({ allow: false, reason: 'Denied by your MCP tool policy.' });
    expect(policyDecision('mcp__my_srv__x_y', 'external', servers, undefined)).toBeNull();
    expect(policyDecision('my_srv/x.y', 'external', servers, undefined)).toEqual({ allow: true, reason: 'Allowed by your MCP tool policy.' });
    expect(mcpToolRule('mcp__s__clean', [server('s', { clean: 'allow' })])).toBe('allow');
  });
});

describe('the decision order: MCP deny, never allowed, MCP allow, flagged, command rule, tier policy, session grant, the person', () => {
  const servers: McpLaunch[] = [{ name: 's', transport: 'stdio', command: 'x', args: [], env: {}, toolRules: { t: 'allow', no: 'deny' } }];
  const ALL: ApprovalPolicy = { read: 'allow-logged', write: 'allow-logged', shell: 'allow-logged', network: 'allow-logged', external: 'allow-logged' };
  const rule = { id: 'r1', pattern: 'npm test' };
  const facts = (over: Partial<RequestFacts> = {}): RequestFacts => ({
    tool: 'Bash', tier: 'shell', command: 'npm test', danger: null, unattended: false, servers, policy: ALL,
    rule: (c) => (c === 'npm test' ? rule : null), offer: { keys: ['k'], covers: 'npm test' }, granted: () => true, ...over,
  });
  const by = (f: RequestFacts) => { const v = decideRequest(f); return v ? `${v.decidedBy ?? v.scope}:${v.allow}` : 'person'; };

  it('takes the first that answers, each step only when every earlier one passed', () => {
    expect(by(facts({ tool: 'mcp__s__no', tier: 'external' }))).toBe('mcp:false');
    expect(by(facts({ tool: 'mcp__s__t', tier: 'external', unattended: true }))).toBe('mcp:true');
    expect(by(facts({ danger: { reason: 'fork bomb', refuse: true } }))).toBe('floor:false');
    expect(by(facts({ unattended: true }))).toBe('unattended:false');
    expect(by(facts())).toBe('rule:true');
    expect(by(facts({ command: 'npm run build' }))).toBe('policy:true');
    expect(by(facts({ command: 'npm run build', policy: undefined }))).toBe('session:true');
    expect(by(facts({ command: 'npm run build', policy: undefined, granted: () => false }))).toBe('person');
  });

  it('lets no command rule, tier policy or session grant answer a flagged command', () => {
    expect(by(facts({ danger: { reason: 'recursive delete', refuse: false } }))).toBe('person');
  });

  it('puts the never-allowed floor above an MCP allow, and sends a flagged MCP call to the person', () => {
    const mcp = { tool: 'mcp__s__t', tier: 'external' as const };
    expect(by(facts({ ...mcp, danger: { reason: 'fork bomb', refuse: true } }))).toBe('floor:false');
    expect(by(facts({ ...mcp, danger: { reason: 'recursive delete', refuse: false }, policy: undefined, granted: () => false }))).toBe('person');
    expect(by(facts({ ...mcp, danger: { reason: 'recursive delete', refuse: false }, unattended: true }))).toBe('unattended:false');
    expect(by(facts({ tool: 'mcp__s__no', tier: 'external', danger: { reason: 'fork bomb', refuse: true } }))).toBe('floor:false');
  });

  it('counts a rule use by its id and says which rule answered', () => {
    expect(decideRequest(facts())).toMatchObject({ ruleId: 'r1', reason: 'Allowed by your rule: npm test', outcome: 'allowed by your rule' });
  });
});

describe('requests a runtime cannot show in full', () => {
  const ALL: ApprovalPolicy = { read: 'allow-logged', write: 'allow-logged', shell: 'allow-logged', network: 'allow-logged', external: 'allow-logged' };
  const facts = (over: Partial<RequestFacts>): RequestFacts => ({ tool: 'acp execute', tier: 'external', command: undefined, danger: null, unattended: false, servers: [], policy: ALL, rule: () => null, offer: { keys: ['k'], covers: 'x' }, granted: () => true, ...over });

  it('lets no tier policy or session grant answer a call whose command and paths are unknown', () => {
    expect(decideRequest(facts({ opaque: true }))).toBeNull();
    expect(decideRequest(facts({ opaque: true, command: 'ls', rule: () => ({ id: 'r', pattern: 'ls' }) }))).toBeNull();
    expect(decideRequest(facts({}))).toMatchObject({ allow: true, decidedBy: 'policy' });
  });

  it('screens the command and paths an ACP agent names, whatever kind it gives the call', () => {
    const config = loadConfig({ ACC_DATA_DIR: tempDir('acp') });
    const root = tempDir('acp-root');
    const state = (rawInput: unknown, paths: string[] = []) => ({ title: 't', kind: 'think', rawInput, paths, done: false });
    expect(acpDetail(state({ command: 'rm -rf ~' }))).toEqual({ command: 'rm -rf ~' });
    expect(acpDetail(state({ command: ['bash', '-c', 'rm -rf ~'] }))).toEqual({ command: "bash -c 'rm -rf ~'" });
    expect(acpDetail(state({ path: 'x' }, ['.env']))).toEqual({ paths: ['.env'] });
    expect(acpDetail(state({ query: 'x' }))).toEqual({ opaque: true });
    expect(screenRequest('acp execute', 'npm test', acpDetail(state({ command: ['bash', '-c', 'rm -rf ~'] })), root, config)).toMatchObject({ refuse: true });
    expect(screenRequest('acp edit', 'Write .env', acpDetail(state({}, ['.env'])), root, config)).toMatchObject({ reason: 'writes to a protected place' });
    expect(screenRequest('acp execute', 'npm test', acpDetail(state({ command: 'npm test' })), root, config)).toBeNull();
    // A word ending in a backslash or backtick must not swallow the arguments after it.
    for (const command of [['rm', 'x y\\', '-rf', '/'], ['rm', 'x `', '-rf', '/'], ['rm', "it's", '-rf', '/']]) {
      expect(screenRequest('acp execute', 't', acpDetail(state({ command })), root, config)).not.toBeNull();
    }
    expect(screenRequest('acp execute', 't', acpDetail(state({ command: ['echo', 'a; rm -rf ~'] })), root, config)).toBeNull();
  });

  it('includes the destination of a Codex move, and treats input to a running command or a missing command as unknown', () => {
    expect(changePaths([{ path: '/r/a.md', kind: { type: 'update', move_path: '/r/.env' } }, { path: '/r/b.md', kind: { type: 'add' } }])).toEqual(['/r/a.md', '/r/.env', '/r/b.md']);
    const brief = (s: string) => s;
    expect(commandRequest({ kind: 'command', command: 'npm test', cwd: '/r' }, brief)).toMatchObject({ summary: 'npm test', detail: { command: 'npm test' }, grant: { keys: ['command:/r\nnpm test'] } });
    const human = commandRequest({ kind: 'humanCommand', command: 'ls', cwd: '/r' }, brief);
    expect(human.detail).toEqual({ command: 'ls', opaque: true });
    expect(human.grant).toBeUndefined();
    for (const params of [{ kind: 'writeStdin', command: 'python', cwd: '/r' }, { kind: 'command', command: null, reason: 'needs network' }]) {
      const r = commandRequest(params, brief);
      expect(r.detail).toEqual({ opaque: true });
      expect(r.grant).toBeUndefined();
    }
    const config = loadConfig({ ACC_DATA_DIR: tempDir('codex') });
    expect(screenRequest('command', 'needs network: rm -rf / later', { opaque: true }, tempDir('codex-root'), config)).toBeNull();
  });

  it('reads the command a Claude Monitor runs, and never grants Monitor for the whole session', () => {
    const config = loadConfig({ ACC_DATA_DIR: tempDir('monitor') });
    expect(screenRequest('Monitor', '{"command":"x"}', { command: 'tail -f log && rm -rf ~' }, tempDir('monitor-root'), config)).toMatchObject({ refuse: true });
    expect(claudeSessionRule('Monitor', { command: 'tail -f log', description: 'd', timeout_ms: 1 }, 400)).toBeNull();
  });
});

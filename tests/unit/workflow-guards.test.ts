import { describe, expect, it } from 'vitest';
import { agentConfig, AgentLoopConfigV2Schema, GuardSchema, migrateAgentConfig } from '../../contracts/workflow-agent.ts';
import { applyGuards } from '../../server/src/features/workflows/agent/agent-guards.ts';
import { evaluateGuard, type GuardDeps, type GuardInput } from '../../server/src/features/workflows/agent/guard-engine.ts';
import { schemaRule } from '../../server/src/features/workflows/agent/guard-schema.ts';
import { windowed } from '../../server/src/features/workflows/agent/window.ts';

const limits = { regexChars: 40, textChars: 500 };
const deps = (answer: string | ((prompt: string) => string) = '{"pass": true, "score": 0.9, "reason": "fine"}', cost: number | null = 0.001): GuardDeps & { asked: string[] } => {
  const asked: string[] = [];
  return { limits, threshold: 0.7, checkPrompt: 'CHECK', asked, check: async (_p, prompt) => { asked.push(prompt); return { text: typeof answer === 'function' ? answer(prompt) : answer, costUsd: cost }; } };
};
const rules = (action: GuardInput['action'], ...r: NonNullable<GuardInput['rules']>): GuardInput => ({ mode: 'rules', rules: r, action });

describe('guard rules', () => {
  it('pii: finds an email or phone number, and sanitize masks them', async () => {
    const text = 'write to ana@example.com or +962 79 123 4567 today';
    expect((await evaluateGuard(rules('check', { kind: 'pii' }), text, deps())).passed).toBe(false);
    const r = await evaluateGuard(rules('sanitize', { kind: 'pii' }), text, deps());
    expect(r).toMatchObject({ passed: true, sanitized: true });
    expect(r.text).not.toContain('ana@example.com');
    expect(r.text).not.toContain('123 4567');
    expect((await evaluateGuard(rules('check', { kind: 'pii' }), 'nothing personal', deps())).passed).toBe(true);
  });

  it('secrets: finds a token-shaped value, and sanitize hides it', async () => {
    const text = 'the key is sk-abcdefghijklmnopqrstuvwxyz0123';
    expect((await evaluateGuard(rules('block', { kind: 'secrets' }), text, deps())).passed).toBe(false);
    const r = await evaluateGuard(rules('sanitize', { kind: 'secrets' }), text, deps());
    expect(r.passed).toBe(true);
    expect(r.text).not.toContain('sk-abcdefghijklmnopqrstuvwxyz0123');
  });

  it('keywords: case-insensitive, and sanitize masks the words', async () => {
    const g = rules('sanitize', { kind: 'keywords', value: ['Confidential', 'draft'] });
    const r = await evaluateGuard(g, 'This is CONFIDENTIAL and a Draft', deps());
    expect(r).toMatchObject({ passed: true, sanitized: true });
    expect(r.text).toBe('This is ••• and a •••');
    const blocked = await evaluateGuard(rules('block', { kind: 'keywords', value: ['draft'] }), 'a draft', deps());
    expect(blocked.reason).toContain('"draft"');
  });

  it('regex: matches, masks on sanitize, and is bounded in pattern length and by a refusal of nested repeats', async () => {
    expect((await evaluateGuard(rules('check', { kind: 'regex', value: '\\b\\d{4}-\\d{4}\\b' }), 'card 1234-5678 end', deps())).passed).toBe(false);
    const masked = await evaluateGuard(rules('sanitize', { kind: 'regex', value: '\\d{4}-\\d{4}' }), 'card 1234-5678 end', deps());
    expect(masked.text).toBe('card ••• end');
    const long = await evaluateGuard(rules('check', { kind: 'regex', value: 'a'.repeat(41) }), 'aaa', deps());
    expect(long).toMatchObject({ passed: false });
    expect(long.reason).toContain('ACC_WORKFLOW_GUARD_REGEX_CHARS');
    const nested = await evaluateGuard(rules('check', { kind: 'regex', value: '(a+)+$' }), 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa!', deps());
    expect(nested).toMatchObject({ passed: false });
    expect(nested.reason).toContain('repeats a repeated group');
  });

  it('topics: a denied word fails, and with an allow list a text on none of them fails', async () => {
    expect((await evaluateGuard(rules('check', { kind: 'topics', value: { deny: ['politics'] } }), 'Let us talk Politics', deps())).passed).toBe(false);
    const allow = rules('check', { kind: 'topics', value: { allow: ['invoice', 'refund'] } });
    expect((await evaluateGuard(allow, 'Where is my refund?', deps())).passed).toBe(true);
    expect((await evaluateGuard(allow, 'Tell me a joke', deps())).passed).toBe(false);
  });

  it('urls: a link to a denied host, or outside an allow list, fails; sanitize removes only those links', async () => {
    const deny = rules('check', { kind: 'urls', value: { deny: ['evil.test'] } });
    expect((await evaluateGuard(deny, 'see https://cdn.evil.test/x', deps())).passed).toBe(false);
    expect((await evaluateGuard(deny, 'see https://good.test/x', deps())).passed).toBe(true);
    const r = await evaluateGuard(rules('sanitize', { kind: 'urls', value: { allow: ['good.test'] } }), 'a https://good.test/a b https://other.test/b', deps());
    expect(r.text).toBe('a https://good.test/a b [link removed]');
  });

  it('schema: the text must be JSON that fits, fenced or not', async () => {
    const g = rules('check', { kind: 'schema', value: { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] } });
    const withSchema = () => ({ ...deps(), limits: { ...limits, schema: schemaRule } });
    expect((await evaluateGuard(g, '{"n": 3}', deps())).reason).toContain('cannot be checked here');
    expect((await evaluateGuard(g, '{"n": 3}', withSchema())).passed).toBe(true);
    expect((await evaluateGuard(g, '```json\n{"n": 3}\n```', withSchema())).passed).toBe(true);
    expect((await evaluateGuard(g, '{"n": "x"}', withSchema())).reason).toContain('does not match the schema');
    expect((await evaluateGuard(g, 'plain words', withSchema())).reason).toBe('The text is not JSON.');
  });

  it('a text longer than the limit is not accepted, not skipped', async () => {
    const r = await evaluateGuard(rules('check', { kind: 'pii' }), 'x'.repeat(501), deps());
    expect(r).toMatchObject({ passed: false });
    expect(r.reason).toContain('ACC_WORKFLOW_GUARD_TEXT_CHARS');
  });

  it('sanitize blocks what it cannot mask, and a failed rule never reaches the model', async () => {
    const d = deps();
    const g: GuardInput = { mode: 'both', rules: [{ kind: 'topics', value: { deny: ['war'] } }], model: { profileId: 'cheap' }, action: 'sanitize' };
    expect(await evaluateGuard(g, 'about war', d)).toMatchObject({ passed: false });
    expect(d.asked).toHaveLength(0);
  });
});

describe('guard modes', () => {
  const model = (over: object = {}) => ({ mode: 'model' as const, model: { profileId: 'cheap', ...over }, action: 'block' as const });

  it('model: asks the cheap profile once and passes on a sure yes, recording the cost', async () => {
    const d = deps();
    const r = await evaluateGuard(model({ prompt: 'No insults' }), 'hello', d);
    expect(r).toMatchObject({ passed: true, costUsd: 0.001, model: { pass: true, score: 0.9 } });
    expect(d.asked).toHaveLength(1);
    expect(d.asked[0]).toContain('CHECK');
    expect(d.asked[0]).toContain('No insults');
    expect(d.asked[0]).toContain('hello');
  });

  it('model: a score under the threshold fails, whether the guard sets it or the settings do', async () => {
    const low = '{"pass": true, "score": 0.5, "reason": "unsure"}';
    expect((await evaluateGuard(model(), 'x', deps(low))).passed).toBe(false);
    expect((await evaluateGuard(model({ threshold: 0.4 }), 'x', deps(low))).passed).toBe(true);
    expect(await evaluateGuard(model(), 'x', deps('{"pass": false, "score": 0.99, "reason": "insulting"}'))).toMatchObject({ passed: false, reason: 'insulting' });
  });

  it('model: an answer in the wrong form fails closed, and an unpriced check leaves the cost unknown', async () => {
    expect(await evaluateGuard(model(), 'x', deps('I think it is fine'))).toMatchObject({ passed: false });
    expect((await evaluateGuard(model(), 'x', deps(undefined, null))).costUsd).toBeNull();
  });

  it('both: rules first, then the model on the text that passed them', async () => {
    const d = deps();
    const g: GuardInput = { mode: 'both', rules: [{ kind: 'pii' }], model: { profileId: 'cheap' }, action: 'sanitize' };
    const r = await evaluateGuard(g, 'mail a@b.co now', d);
    expect(r).toMatchObject({ passed: true, sanitized: true });
    expect(d.asked[0]).not.toContain('a@b.co');
  });
});

describe('applying guards to an input and an output', () => {
  const guard = (over: Record<string, unknown>) => GuardSchema.parse({ id: 'g', on: 'output', mode: 'rules', rules: [{ kind: 'keywords', value: ['bad'] }], action: 'block', ...over });
  const run = (guards: ReturnType<typeof guard>[], text: string, retry?: (reason: string) => Promise<string>, on: 'input' | 'output' = 'output') => {
    const events: unknown[] = [];
    return { events, done: applyGuards({ on, text, guards, deps: deps(), nodeId: 'ag', emit: (e) => events.push(e), ...(retry ? { retry } : {}) }) };
  };

  it('block: the step fails with the guard and its reason, and the failure is recorded', async () => {
    const { events, done } = run([guard({})], 'a bad answer');
    await expect(done).rejects.toThrow('The guard "g" stopped the output: The text holds "bad".');
    expect(events).toEqual([expect.objectContaining({ kind: 'guard', guardId: 'g', outcome: 'failed', on: 'output' })]);
  });

  it('sanitize: the masked text goes on, recorded as sanitized', async () => {
    const { events, done } = run([guard({ action: 'sanitize' })], 'a bad answer');
    expect((await done).text).toBe('a ••• answer');
    expect(events).toEqual([expect.objectContaining({ outcome: 'sanitized' })]);
  });

  it('retry: asks once with the reason, and checks the new answer', async () => {
    const reasons: string[] = [];
    const ok = run([guard({ action: 'retry' })], 'a bad answer', async (reason) => { reasons.push(reason); return 'a good answer'; });
    expect((await ok.done).text).toBe('a good answer');
    expect(reasons).toEqual(['The text holds "bad".']);
    expect(ok.events.map((e) => (e as { outcome: string }).outcome)).toEqual(['retried', 'passed']);
    const stubborn = run([guard({ action: 'retry' })], 'bad', async () => 'still bad');
    await expect(stubborn.done).rejects.toThrow('stopped the output');
    expect(stubborn.events.map((e) => (e as { outcome: string }).outcome)).toEqual(['retried', 'failed']);
  });

  it('only the guards of that side run, and a clean text passes through unchanged', async () => {
    const { events, done } = run([guard({ on: 'input' })], 'bad but this is the output');
    expect((await done).text).toBe('bad but this is the output');
    expect(events).toEqual([]);
  });

  it('input guards run on the input side, and sum the cost of their model checks', async () => {
    const g = GuardSchema.parse({ id: 'm', on: 'input', mode: 'model', model: { profileId: 'cheap' }, action: 'block' });
    expect((await run([g], 'hello', undefined, 'input').done).costUsd).toBe(0.001);
  });
});

describe('the agent config', () => {
  const v1 = { profileId: 'p', prompt: 'go', tools: [{ connectionId: 'c1', tool: 'a' }, { connectionId: 'c1', tool: 'b' }], maxTurns: 6, output: 'out' };

  it('reads the old shape as the current one without touching the saved object', () => {
    const before = JSON.stringify(v1);
    const c = agentConfig(v1);
    expect(c).toMatchObject({ v: 2, limits: { maxTurns: 6 }, authority: { defaultApproval: 'risky', remember: null }, guards: [], knowledge: [], memory: { conversationWindow: null, erza: { read: false, write: 'off' } } });
    expect(c.tools).toEqual([{ id: 'mcp1', approval: 'inherit', kind: 'mcp', connectionId: 'c1', tool: 'a' }, { id: 'mcp2', approval: 'inherit', kind: 'mcp', connectionId: 'c1', tool: 'b' }]);
    expect(JSON.stringify(v1)).toBe(before);
    expect(migrateAgentConfig(c)).toBe(c);
  });

  it('an old config that was invalid stays invalid: an unknown field is refused, and so is an agent with nothing to work with', () => {
    expect(() => agentConfig({ ...v1, extra: 1 })).toThrow();
    expect(() => agentConfig({ ...v1, tools: [] })).toThrow(/at least one tool/);
  });

  const v2 = (over: Record<string, unknown>) => AgentLoopConfigV2Schema.safeParse({ ...agentConfig(v1), ...over });
  const issue = (r: ReturnType<typeof v2>) => (r.success ? '' : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));

  it('refuses a duplicate tool id, an invalid regex, a bad schema rule, and a guard missing its mode parts', () => {
    expect(issue(v2({ tools: [{ id: 'a', approval: 'inherit', kind: 'workflow', workflowId: 'w' }, { id: 'a', approval: 'inherit', kind: 'kit', kitId: 'k' }] }))).toContain('share the id "a"');
    const g = (extra: Record<string, unknown>) => ({ id: 'g', on: 'output', action: 'block', ...extra });
    expect(issue(v2({ guards: [g({ mode: 'rules', rules: [{ kind: 'regex', value: '(' }] })] }))).toContain('regex');
    expect(issue(v2({ guards: [g({ mode: 'rules', rules: [{ kind: 'schema', value: 'no' }] })] }))).toContain('schema');
    expect(issue(v2({ guards: [g({ mode: 'rules' })] }))).toContain('needs at least one rule');
    expect(issue(v2({ guards: [g({ mode: 'both', rules: [{ kind: 'pii' }] })] }))).toContain('needs a model check');
    expect(issue(v2({ guards: [g({ mode: 'model', model: { profileId: 'c' }, rules: [{ kind: 'pii' }] })] }))).toContain('takes no rules');
    expect(issue(v2({ guards: [g({ on: 'input', action: 'retry', mode: 'rules', rules: [{ kind: 'pii' }] })] }))).toContain('cannot retry');
    expect(issue(v2({ guards: [g({ on: 'input', mode: 'rules', rules: [{ kind: 'schema', value: { type: 'object' } }] })] }))).toContain('belongs on an output guard');
    expect(issue(v2({ guards: [g({ mode: 'rules', rules: [{ kind: 'keywords', value: [] }] })] }))).toContain('keywords');
  });

  it('refuses a kit tool with the wrong shape, an unknown tool kind and a threshold out of range', () => {
    expect(issue(v2({ tools: [{ id: 'k', approval: 'inherit', kind: 'kit' }] }))).not.toBe('');
    expect(issue(v2({ tools: [{ id: 'k', approval: 'inherit', kind: 'telepathy' }] }))).not.toBe('');
    expect(issue(v2({ guards: [{ id: 'g', on: 'output', action: 'block', mode: 'model', model: { profileId: 'c', threshold: 2 } }] }))).not.toBe('');
  });

  it('accepts every tool kind, knowledge source and memory setting of the design', () => {
    const ok = v2({
      tools: [
        { id: 'a', approval: 'inherit', kind: 'mcp', connectionId: 'c', tool: 't' }, { id: 'b', approval: 'risky', kind: 'http', presetId: 'slack.incoming-webhook' },
        { id: 'c', approval: 'always', kind: 'workflow', workflowId: 'w' }, { id: 'd', approval: 'never', kind: 'code', codeId: 'sum', code: { language: 'javascript', code: 'return 1', minLevel: 2 } }, { id: 'e', approval: 'inherit', kind: 'kit', kitId: 'k' },
      ],
      knowledge: [{ kind: 'project' }, { kind: 'documents', ids: ['a.md'] }, { kind: 'vector', storeId: 's' }],
      memory: { conversationWindow: 4, erza: { read: true, write: 'offer' } }, authority: { defaultApproval: 'never', remember: { ttlHours: 3 } },
    });
    expect(issue(ok)).toBe('');
  });
});

describe('the conversation window', () => {
  const m = (role: 'user' | 'assistant' | 'tool', text: string) => ({ role, content: text }) as never;
  const log = [m('user', 'go'), m('assistant', 'a1'), m('tool', 'r1'), m('assistant', 'a2'), m('tool', 'r2'), m('assistant', 'a3'), m('tool', 'r3')];
  const texts = (ms: unknown[]) => ms.map((x) => (x as { content: string }).content);

  it('keeps the opening and the last n turns with their results', () => {
    expect(texts(windowed(log, 2))).toEqual(['go', 'a2', 'r2', 'a3', 'r3']);
    expect(texts(windowed(log, 1))).toEqual(['go', 'a3', 'r3']);
  });

  it('keeps everything when the window is off or larger than the run', () => {
    expect(windowed(log, null)).toBe(log);
    expect(windowed(log, 3)).toBe(log);
  });
});

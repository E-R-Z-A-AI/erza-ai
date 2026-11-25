import { afterEach, describe, expect, it } from 'vitest';
import type { ImprovementTarget } from '../../contracts/improvement.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import type { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { anything, cel, dataWorld, flow, type DataWorld } from '../support/improvement-data-world.ts';

const text = (d: unknown) => `${JSON.stringify(d, null, 2)}\n`;
const calc = (src: string) => flow([{ id: 'calc', type: 'data.set', config: { sets: [{ key: 'total', value: cel(src) }] } }], { total: anything });
const fetcher = (url: string) => flow([{ id: 'fetch', type: 'http.request', config: { method: 'GET', url, output: 'page' } }], { page: anything });
const fixed = { sets: [{ key: 'total', value: cel('int(inputs.amount) * 2') }] };

describe('self-improvement level 2b: a step that keeps failing (plan §6, A11)', () => {
  const open: DatabaseProviders[] = [];
  const build = async (env?: Record<string, string>) => { const w = await dataWorld(env); open.push(w.databases); return w; };
  afterEach(async () => { await Promise.all(open.splice(0).map((d) => d.close())); });
  const failing = async (w: DataWorld, def: WorkflowDefinition = calc('inputs.amount * 2'), node = 'calc') => {
    const id = await w.draft(def);
    await w.failRuns(id, node, w.config.improvementFailMin, 'no such overload: string * int');
    return id;
  };
  const say = (w: DataWorld, config: unknown, reason = 'The amount arrives as text, so it is read as a number first.') => { w.reply.text = JSON.stringify({ config, reason }); };

  it('proposes a config fix as a diff of the definition, applies it only on approval as a new draft revision, and never publishes', async () => {
    const w = await build();
    await w.allow();
    const id = await failing(w);
    say(w, fixed);
    const before = await w.workflows.get(id);
    expect(await w.data.signals.failingStep(id)).toMatchObject({ status: 'proposed' });
    expect(w.prompts).toHaveLength(1);

    const [p] = await w.open();
    expect(p).toMatchObject({ target: { kind: 'workflow-step', workflowId: id, nodeId: 'calc' }, before: text(before.draft.definition) });
    expect(p.after).toContain('int(inputs.amount) * 2');
    expect(p.reason).toContain('failed in 3 of the last');
    expect(p.evidence.filter((e) => e.runId)).toHaveLength(3);
    expect((await w.workflows.get(id)).draft.revision).toBe(before.draft.revision);
    const [item] = (await w.improvement.inboxItems()).filter((i) => i.id === `improvement:${p.id}`);
    expect(item).toMatchObject({ kind: 'proposal', action: null, title: expect.stringContaining('step calc'), dismiss: { label: 'Reject' } });

    await w.improvement.approve(p.id);
    const after = await w.workflows.get(id);
    expect(after.draft.revision).toBe(before.draft.revision + 1);
    expect((after.draft.definition as WorkflowDefinition).nodes.find((n) => n.id === 'calc')?.config).toEqual(fixed);
    expect(w.workflows.validate(after.draft.definition).filter((i) => i.level === 'error')).toEqual([]);
    expect(after.workflow.publishedVersionId).toBeNull();
    expect(w.audit.map((a) => a.action)).toEqual(expect.arrayContaining(['workflow change proposed', 'workflow draft changed from a proposal']));
  }, 60_000);

  it('shows the signal without a draft, and spends nothing, while background work is not allowed', async () => {
    const w = await build();
    const id = await failing(w);
    say(w, fixed);
    expect(await w.data.signals.failingStep(id)).toMatchObject({ status: 'proposed' });
    expect(w.prompts).toEqual([]);
    const [p] = await w.open();
    expect(p.after).toBe(p.before);
    expect(p.reason).toContain('No fix was drafted');
    expect((await w.improvement.inboxItems())[0]).toMatchObject({ title: expect.stringMatching(/^Seen: /) });
    await expect(w.improvement.approve(p.id)).rejects.toMatchObject({ status: 409 });
  }, 60_000);

  it('does not propose a rejected fix again while the draft stays as it was, and asks the model nothing more', async () => {
    const w = await build();
    await w.allow();
    const id = await failing(w);
    say(w, fixed);
    await w.data.signals.failingStep(id);
    const [p] = await w.open();
    await w.improvement.reject(p.id);
    await w.failRuns(id, 'calc', 1, 'no such overload: string * int');
    expect(await w.data.signals.failingStep(id)).toMatchObject({ status: 'skipped', reason: expect.stringContaining('rejected') });
    expect(w.prompts).toHaveLength(1);
    expect(await w.open()).toEqual([]);
  }, 60_000);

  it('needs the threshold: fewer failed runs at the step than the setting propose nothing', async () => {
    const w = await build({ ACC_IMPROVEMENT_FAIL_MIN: '4' });
    await w.allow();
    const id = await w.draft(calc('inputs.amount * 2'));
    await w.failRuns(id, 'calc', 3, 'no such overload: string * int');
    expect(await w.data.signals.failingStep(id)).toMatchObject({ status: 'skipped', reason: 'No step keeps failing.' });
    expect(w.prompts).toEqual([]);
  }, 60_000);

  it('refuses a drafted fix that would reach a new host before it is offered, audits it, and does not ask again', async () => {
    const w = await build();
    await w.allow();
    const id = await failing(w, fetcher('https://api.example.com/items'), 'fetch');
    say(w, { method: 'GET', url: 'https://other.example.net/items', output: 'page' });
    expect(await w.data.signals.failingStep(id)).toMatchObject({ status: 'refused', reason: expect.stringContaining('hosts') });
    expect(await w.open()).toEqual([]);
    expect(w.audit.find((a) => a.action === 'workflow change refused')).toMatchObject({ outcome: 'denied' });
    expect(await w.data.signals.failingStep(id)).toMatchObject({ status: 'skipped' });
    expect(w.prompts).toHaveLength(1);
  }, 60_000);

  it('refuses mechanically any data diff that adds a connection, a secret, a trait or a protected path', async () => {
    const w = await build();
    const act = (connection: string) => ({ id: 'act', type: 'service.action', config: { connection, service: 'gmail', action: 'list-messages', output: 'out' } });
    const step = (workflowId: string, nodeId: string): ImprovementTarget => ({ kind: 'workflow-step', workflowId, nodeId });
    const refusal = async (before: WorkflowDefinition, after: WorkflowDefinition, nodeId: string) => w.data.targets.refusal(step(await w.draft(before), nodeId), text(before), text(after));

    expect(await refusal(flow([act('c1')], { out: anything }), flow([act('c2')], { out: anything }), 'act')).toMatch(/connections/);
    const secret = fetcher('https://api.example.com/items');
    const withSecret = structuredClone(secret);
    (withSecret.nodes[1]!.config as Record<string, unknown>).headers = { Authorization: 'Bearer {{secret.SHOP_TOKEN}}' };
    expect(await refusal(secret, withSecret, 'fetch')).toMatch(/secrets/);
    const placeholder = flow([{ id: 'Gmail_Get', type: 'data.set', config: { sets: [{ key: 'gmail_get', value: cel('todo.n1') }] } }], { gmail_get: anything });
    const mapped = flow([{ id: 'Gmail_Get', type: 'service.action', config: { connection: 'c1', service: 'gmail', action: 'get-message', output: 'gmail_get' } }], { gmail_get: anything });
    expect(await refusal(placeholder, mapped, 'Gmail_Get')).toMatch(/trait/);
    expect(await refusal(calc('inputs.amount'), calc('"server/src/features/access/rules.ts"'), 'calc')).toMatch(/protected path/);
    expect(await refusal(calc('inputs.amount'), { ...calc('inputs.amount'), settings: { threeWayOff: true } } as WorkflowDefinition, 'calc')).toBeTruthy();
    expect(await refusal(calc('inputs.amount'), calc('int(inputs.amount)'), 'calc')).toBeNull();
  }, 60_000);

  it('stops every 2b proposal with the kill switch', async () => {
    const w = await build({ ACC_IMPROVEMENT_DATA_ENABLED: '0' });
    await w.allow();
    const id = await failing(w);
    say(w, fixed);
    for (let i = 0; i < 3; i++) w.session(['Read', 'Edit', 'Bash'], { persona: { id: 'writer', name: 'Writer', denies: [] } });
    expect(await w.data.signals.failingStep(id)).toMatchObject({ status: 'skipped', reason: expect.stringContaining('ACC_IMPROVEMENT_DATA_ENABLED') });
    expect(await w.data.signals.repeatedSequence()).toMatchObject({ status: 'skipped' });
    expect(await w.data.signals.placeholders()).toEqual([expect.objectContaining({ status: 'skipped' })]);
    expect(w.prompts).toEqual([]);
    expect(await w.open()).toEqual([]);
  }, 60_000);
});

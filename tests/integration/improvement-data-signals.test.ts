import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import type { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { anything, cel, dataWorld, flow, type DataWorld } from '../support/improvement-data-world.ts';

const writer = { id: 'writer', name: 'Writer', denies: [] };
const mail = { connectionId: 'c-mail', name: 'Work mail', service: 'gmail', actions: [
  { id: 'list-messages', title: 'List messages', risky: false, unavailable: false },
  { id: 'get-message', title: 'Get a message', risky: false, unavailable: false },
  { id: 'send-message', title: 'Send a message', risky: true, unavailable: false },
] };
const imported = (placeholder: string, key: string): WorkflowDefinition => flow([
  { id: 'list', type: 'service.action', config: { connection: 'c-mail', service: 'gmail', action: 'list-messages', output: 'list' } },
  { id: placeholder, type: 'data.set', config: { sets: [{ key, value: cel('todo.n1') }] } },
], { list: anything, [key]: anything });

describe('self-improvement level 2b: repeated sequences and imported placeholders (plan §6, A11)', () => {
  const open: DatabaseProviders[] = [];
  const build = async (env?: Record<string, string>) => { const w = await dataWorld(env); open.push(w.databases); return w; };
  afterEach(async () => { await Promise.all(open.splice(0).map((d) => d.close())); });
  const repeat = (w: DataWorld, times: number, over = {}) => { for (let i = 0; i < times; i++) w.session(['Read', 'Read', 'Edit', 'Bash'], over); };

  it('proposes a workflow draft for the same tools in the same order across chats, and approving creates an unpublished draft that validates', async () => {
    const w = await build();
    repeat(w, 2);
    repeat(w, 1, { persona: writer });
    expect(await w.data.signals.repeatedSequence()).toMatchObject({ status: 'proposed' });
    expect(w.prompts).toEqual([]);
    const [p] = await w.open();
    expect(p).toMatchObject({ target: { kind: 'workflow-new', sequence: 'Read > Edit > Bash' }, before: '' });
    expect(p.evidence.filter((e) => e.sessionId)).toHaveLength(3);
    const after = JSON.parse(p.after) as WorkflowDefinition;
    expect(after.nodes.find((n) => n.type === 'agent.persona')?.config).toMatchObject({ personaId: 'writer' });
    const [item] = (await w.improvement.inboxItems()).filter((i) => i.id === `improvement:${p.id}`);
    expect(item).toMatchObject({ kind: 'proposal', action: null, title: 'Draft the workflow "Repeated steps: Read > Edit > Bash"?' });
    const count = (await w.workflows.list()).length;

    await w.improvement.approve(p.id);
    const made = (await w.workflows.list()).find((x) => x.name === 'Repeated steps: Read > Edit > Bash');
    expect((await w.workflows.list()).length).toBe(count + 1);
    expect(made).toMatchObject({ publishedVersionId: null, active: false });
    const draft = (await w.workflows.get(made!.id)).draft.definition;
    expect(draft).toEqual(after);
    expect(w.workflows.validate(draft).filter((i) => i.level === 'error')).toEqual([]);
  }, 60_000);

  it('listens on its own: a settled chat and a failed run reach the signals once the improvement service starts', async () => {
    const w = await build();
    repeat(w, 3, { persona: writer });
    w.improvement.start();
    w.bus.emit({ name: 'session-settled', projectId: w.projectId, sessionId: w.records[0]!.id, status: 'completed', unattended: false });
    await w.improvement.idle();
    w.improvement.stop();
    expect((await w.open()).map((p) => p.target.kind)).toEqual(['workflow-new']);
  }, 60_000);

  it('needs the settings: fewer chats than ACC_IMPROVEMENT_SEQUENCE_SESSIONS, or workflow and scheduled chats, propose nothing', async () => {
    const w = await build();
    repeat(w, 2, { persona: writer });
    w.session(['Read', 'Edit', 'Bash'], { origin: 'workflow', persona: writer });
    w.session(['Read', 'Edit', 'Bash'], { unattended: true, persona: writer });
    expect(await w.data.signals.repeatedSequence()).toMatchObject({ status: 'skipped' });
    const longer = await build({ ACC_IMPROVEMENT_SEQUENCE_STEPS: '4' });
    repeat(longer, 3, { persona: writer });
    expect(await longer.data.signals.repeatedSequence()).toMatchObject({ status: 'skipped' });
  }, 60_000);

  it('shows the sequence without a draft when no chat ran a persona, and does not propose a rejected one again', async () => {
    const w = await build();
    repeat(w, 3);
    await w.data.signals.repeatedSequence();
    const [seen] = await w.open();
    expect(seen.after).toBe('');
    await expect(w.improvement.approve(seen.id)).rejects.toMatchObject({ status: 409 });
    await w.improvement.reject(seen.id);
    repeat(w, 1, { persona: writer });
    expect(await w.data.signals.repeatedSequence()).toMatchObject({ status: 'skipped', reason: expect.stringContaining('rejected') });
  }, 60_000);

  it('proposes a mapping for an imported placeholder where an account the workflow uses has a matching action, and approving saves it as a valid draft', async () => {
    const w = await build();
    w.accounts.push(mail);
    const id = await w.draft(imported('Gmail_Get_Message', 'gmail_get_message'));
    const before = await w.workflows.get(id);
    expect(w.workflows.validate(before.draft.definition).some((i) => i.level === 'error' && i.nodeId === 'Gmail_Get_Message')).toBe(true);

    const outcomes = await w.data.signals.placeholders();
    expect(outcomes).toEqual([expect.objectContaining({ status: 'proposed' })]);
    const [p] = await w.open();
    expect(p.target).toEqual({ kind: 'workflow-step', workflowId: id, nodeId: 'Gmail_Get_Message' });
    expect(p.reason).toContain('Get a message');
    expect((await w.workflows.get(id)).draft.revision).toBe(before.draft.revision);

    await w.improvement.approve(p.id);
    const after = await w.workflows.get(id);
    expect(after.draft.revision).toBe(before.draft.revision + 1);
    expect((after.draft.definition as WorkflowDefinition).nodes.find((n) => n.id === 'Gmail_Get_Message')).toMatchObject({ type: 'service.action', config: { connection: 'c-mail', service: 'gmail', action: 'get-message', output: 'gmail_get_message' } });
    expect(w.workflows.validate(after.draft.definition).filter((i) => i.level === 'error')).toEqual([]);
    expect(after.workflow.publishedVersionId).toBeNull();
  }, 60_000);

  it('offers no mapping to a risky action, to an account the workflow does not use, or again after a rejection', async () => {
    const w = await build();
    w.accounts.push(mail, { ...mail, connectionId: 'c-other', name: 'Other mail' });
    await w.draft(imported('Gmail_Send_Message', 'gmail_send_message'));
    const other = imported('Gmail_Get_Message', 'gmail_get_message');
    (other.nodes[1]!.config as Record<string, unknown>).connection = 'c-other';
    await w.draft(other);
    expect((await w.data.signals.placeholders()).filter((o) => o.status === 'proposed')).toHaveLength(1);
    const [p] = await w.open();
    expect(p.after).toContain('"connection": "c-other"');
    await w.improvement.reject(p.id);
    expect((await w.data.signals.placeholders()).filter((o) => o.status === 'proposed')).toEqual([]);
    expect(await w.open()).toEqual([]);
  }, 60_000);

  it('keeps to the cap of waiting proposals', async () => {
    const w = await build({ ACC_IMPROVEMENT_OPEN_MAX: '1' });
    w.accounts.push(mail);
    await w.draft(imported('Gmail_Get_Message', 'gmail_get_message'));
    await w.draft(imported('Gmail_Get_Message', 'gmail_get_message'));
    const outcomes = await w.data.signals.placeholders();
    expect(outcomes.map((o) => o.status)).toEqual(['proposed', 'skipped']);
    expect(await w.open()).toHaveLength(1);
  }, 60_000);
});

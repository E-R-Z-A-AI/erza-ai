import { createHash } from 'node:crypto';
import { targetKey, type ImprovementProposal, type ImprovementTarget } from '../../../../../contracts/improvement.ts';
import type { SessionRecord } from '../../../../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowNode, WorkflowSummary } from '../../../../../contracts/workflows.ts';
import type { ImprovementConfig } from '../../../shared/config/improvement.ts';
import type { Database } from '../../../shared/infrastructure/database/index.ts';
import { clip } from '../../../shared/text.ts';
import type { Scope } from '../../access/index.ts';
import type { AppEvent } from '../../events/index.ts';
import { nodeInfo, type WorkflowStore } from '../../workflows/index.ts';
import type { ConsiderOutcome, ImprovementDeps, Offer } from '../service.ts';
import { failingSteps, type StepFailures } from './failures.ts';
import { FIX_NODE, FIX_WORKFLOW, fixDefinition, parseFix } from './fix.ts';
import { connectionsIn, mappedNode, matchPlaceholder, type ServiceAccount } from './matches.ts';
import { repeatedSequence, sequenceDraft } from './sequences.ts';
import { definitionText, placeholderKey } from './targets.ts';

export interface SignalDeps {
  config: ImprovementConfig;
  scope: Scope;
  offer: (o: Offer) => Promise<ConsiderOutcome>;
  declined: (target: ImprovementTarget, before: string) => Promise<string | null>;
  background: ImprovementDeps['background'];
  workflows: Pick<WorkflowStore, 'get' | 'list'>;
  runs: () => Promise<Database>;
  sessions: () => SessionRecord[];
  accounts: () => ServiceAccount[];
  on: (listener: (event: AppEvent) => void) => () => void;
  warn: (message: string) => void;
}

const OFF: ConsiderOutcome = { status: 'skipped', reason: 'Workflow proposals are off (ACC_IMPROVEMENT_DATA_ENABLED).' };
const ERROR_CHARS = 300;
const NAME_CHARS = 80;
const isSystem = (w: WorkflowSummary) => w.scope.kind === 'system';

// Level 2b signals from real use. Each makes at most a proposal; nothing is applied until the person approves it.
export class DataSignals {
  private readonly d: SignalDeps;
  private queue: Promise<unknown> = Promise.resolve();
  private off: (() => void) | null = null;
  // Changes refused against a given state are not tried again, so a scan never repeats a paid draft or an audit row.
  private readonly refused = new Set<string>();

  constructor(deps: SignalDeps) { this.d = deps; }

  start(): void {
    if (this.off) return;
    this.off = this.d.on((e) => {
      if (e.name === 'workflow-run-finished' && e.outcome === 'failed') this.later(() => this.failingStep(e.workflowId));
      if (e.name === 'session-settled') { this.later(() => this.repeatedSequence()); this.later(() => this.placeholders()); }
    });
    this.later(() => this.placeholders());
  }

  stop(): void { this.off?.(); this.off = null; }

  async idle(): Promise<void> { await this.queue; }

  private stateKey = (target: ImprovementTarget, before: string) => `${targetKey(target)}|${createHash('sha256').update(before).digest('hex')}`;

  private async offered(o: Offer): Promise<ConsiderOutcome> {
    const outcome = await this.d.offer(o);
    if (outcome.status === 'refused') this.refused.add(this.stateKey(o.target, o.before));
    return outcome;
  }

  // One at a time, so two signals never offer the same change twice.
  private later(job: () => Promise<unknown>): void {
    this.queue = this.queue.then(job).catch((e: Error) => this.d.warn(`Workflow proposals: ${e.message}`));
  }

  async failingStep(workflowId: string): Promise<ConsiderOutcome> {
    const { config } = this.d;
    if (!config.improvementDataEnabled) return OFF;
    const got = await this.d.workflows.get(workflowId).catch(() => null);
    if (!got || isSystem(got.workflow)) return { status: 'skipped', reason: 'Not a workflow of yours.' };
    const draft = got.draft.definition as WorkflowDefinition;
    const fails = await failingSteps(await this.d.runs(), workflowId, this.d.scope, config.improvementFailRuns, config.improvementFailMin);
    const hit = fails.map((f) => ({ f, node: draft.nodes?.find((n) => n.id === f.nodeId) })).find((x) => x.node);
    if (!hit) return { status: 'skipped', reason: 'No step keeps failing.' };
    return this.fixStep(workflowId, draft, hit.node!, hit.f);
  }

  private async fixStep(workflowId: string, draft: WorkflowDefinition, node: WorkflowNode, f: StepFailures): Promise<ConsiderOutcome> {
    const { config } = this.d;
    const target: ImprovementTarget = { kind: 'workflow-step', workflowId, nodeId: node.id };
    const before = definitionText(draft);
    if (before.length > config.improvementDefinitionChars) return { status: 'skipped', reason: 'The workflow is too large to propose a change to.' };
    if (this.refused.has(this.stateKey(target, before))) return { status: 'skipped', reason: 'A change to this was refused as it stands.' };
    const skip = await this.d.declined(target, before);
    if (skip) return { status: 'skipped', reason: skip };
    const seen = `The step "${node.id}" failed in ${f.runs.length} of the last ${config.improvementFailRuns} runs: ${clip(f.error.replace(/\s+/g, ' ').trim(), ERROR_CHARS)}`;
    const evidence: ImprovementProposal['evidence'] = f.runs.map((runId) => ({ runId, note: `This run failed at "${node.id}".` }));
    const offer = (after: string, why: string) => this.offered({ target, before, after, reason: `${seen} ${why}`, evidence, projectId: f.projectId });
    const noDraft = (why: string) => offer(before, `No fix was drafted: ${why}`);
    if (!f.projectId) return noDraft('the runs belong to no project, so background work cannot be allowed for them.');
    const admitted = await this.d.background.admit(f.projectId);
    if ('reason' in admitted) return noDraft(admitted.reason);

    const accepts = nodeInfo().find((n) => n.type === node.type)?.config ?? {};
    const input = { type: node.type, accepts: clip(JSON.stringify(accepts), config.improvementDefinitionChars), current: JSON.stringify(node.config), errors: clip(f.error, config.improvementDefinitionChars) };
    const key = `improvement-fix:${targetKey(target)}:${createHash('sha256').update(JSON.stringify(input)).digest('hex')}`;
    const ran = await this.d.background.runStep(f.projectId, `improvement:fix:${workflowId}`, admitted, { workflow: FIX_WORKFLOW, title: 'Step fix proposal', definition: fixDefinition, node: FIX_NODE, key, input });
    if (ran.status === 'refused') return noDraft(ran.reason);
    if (ran.status !== 'ran') return ran;
    const fix = parseFix(ran.values.fix);
    if (!fix) return { status: 'failed', reason: 'The model did not reply with usable settings.' };
    if (!fix.config) return noDraft(clip(fix.reason, ERROR_CHARS));
    const after = definitionText({ ...draft, nodes: draft.nodes.map((n) => (n.id === node.id ? { ...n, config: fix.config } : n)) });
    return after === before ? noDraft('the model found no change of settings.') : offer(after, fix.reason);
  }

  async repeatedSequence(): Promise<ConsiderOutcome> {
    if (!this.d.config.improvementDataEnabled) return OFF;
    const found = repeatedSequence(this.d.sessions(), this.d.config);
    if (!found) return { status: 'skipped', reason: 'No sequence of tools repeats.' };
    const target: ImprovementTarget = { kind: 'workflow-new', sequence: found.tools.join(' > ') };
    const skip = await this.d.declined(target, '');
    if (skip) return { status: 'skipped', reason: skip };
    const evidence = found.sessions.map((s) => ({ sessionId: s.id, note: `Used ${found.tools.join(', ')} in "${clip(s.title, NAME_CHARS)}".` }));
    const seen = `You used ${found.tools.join(', then ')} in this order in ${found.sessions.length} chats.`;
    const persona = found.sessions.find((s) => s.persona)?.persona;
    const projectId = found.sessions[0]!.projectId;
    if (!persona) return this.d.offer({ target, before: '', after: '', reason: `${seen} None of them ran a persona, so no workflow was drafted; a template can start one.`, evidence, projectId });
    const after = definitionText(sequenceDraft(found.tools, persona.id));
    return this.d.offer({ target, before: '', after, reason: `${seen} A workflow can do it with ${persona.name}; you start it by hand.`, evidence, projectId });
  }

  async placeholders(): Promise<ConsiderOutcome[]> {
    if (!this.d.config.improvementDataEnabled) return [OFF];
    const outcomes: ConsiderOutcome[] = [];
    const accounts = this.d.accounts();
    for (const w of (await this.d.workflows.list()).filter((x) => !isSystem(x))) {
      const draft = (await this.d.workflows.get(w.id).catch(() => null))?.draft.definition as WorkflowDefinition | undefined;
      if (!draft?.nodes) continue;
      const used = connectionsIn(draft);
      for (const node of draft.nodes) {
        const key = placeholderKey(node);
        const match = key ? matchPlaceholder(node.id, accounts, used) : null;
        if (!key || !match) continue;
        const target: ImprovementTarget = { kind: 'workflow-step', workflowId: w.id, nodeId: node.id };
        const before = definitionText(draft);
        if (this.refused.has(this.stateKey(target, before))) continue;
        const after = definitionText({ ...draft, nodes: draft.nodes.map((n) => (n === node ? mappedNode(n, key, match) : n)) });
        const note = `The import left "${node.id}" as a placeholder; ${match.account.name} has the action "${match.action.title}".`;
        outcomes.push(await this.offered({ target, before, after, reason: `${note} The mapping keeps the step's output in state "${key}".`, evidence: [{ note }], projectId: (draft.settings as { projectId?: string } | undefined)?.projectId ?? null }));
      }
    }
    return outcomes;
  }
}

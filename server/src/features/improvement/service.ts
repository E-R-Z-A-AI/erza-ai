import { createHash, randomUUID } from 'node:crypto';
import { isDataTarget, targetKey, type ImprovementProposal, type ImprovementTarget } from '../../../../contracts/improvement.ts';
import type { InboxItem } from '../../../../contracts/inbox.ts';
import type { SessionRecord, TrialSessionMark } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { ImprovementConfig } from '../../shared/config/improvement.ts';
import { HttpError } from '../../shared/http.ts';
import { stripHidden } from '../../shared/scan.ts';
import { clip } from '../../shared/text.ts';
import { PERSONAL_SCOPE, type Scope } from '../access/index.ts';
import type { Admitted, ModelStep, StepOutcome } from '../background/index.ts';
import type { AppEvent } from '../events/index.ts';
import { findCandidate } from './candidates.ts';
import type { ImprovementStore, StoredProposal } from './store.ts';
import { parseProposal, PROPOSE_NODE, PROPOSE_WORKFLOW, proposeDefinition } from './workflow.ts';

export type ConsiderOutcome = { status: 'proposed'; id: string } | { status: 'skipped' | 'refused' | 'failed'; reason: string };
export interface Offer { target: ImprovementTarget; before: string; after: string; reason: string; evidence: ImprovementProposal['evidence']; projectId: string | null }

// Reads and writes go through the feature that owns the thing; nothing here touches a file behind it.
export interface ImprovementTargets {
  read(target: ImprovementTarget): { name: string; text: string } | null | Promise<{ name: string; text: string } | null>;
  apply(target: ImprovementTarget, after: string, before: string): void | Promise<void>;
  refusal(target: ImprovementTarget, before: string, after: string): string | null | Promise<string | null>;
}
// Level 2b, workflow data, with its own signals; started and stopped with this service.
export interface DataImprovement { targets: ImprovementTargets; start(): void; stop(): void; idle(): Promise<void> }

export interface ImprovementDeps {
  config: ImprovementConfig & { improvementPreviewChars: number };
  store: ImprovementStore;
  background: { admit(projectId: string): Promise<Admitted>; runStep(projectId: string, trigger: string, admitted: { profileId: string; capUsd: number | null }, step: ModelStep): Promise<StepOutcome> };
  session: (id: string) => SessionRecord | undefined;
  mark: (id: string) => TrialSessionMark | null;
  targets: ImprovementTargets;
  data?: DataImprovement;
  on: (listener: (event: AppEvent) => void) => () => void;
  emit: (event: AppEvent) => void;
  audit: Audit;
  warn: (message: string) => void;
}

const area = (t: ImprovementTarget) => (t.kind === 'skill' ? 'skills' : isDataTarget(t) ? 'workflows' : 'agents');

// Level 2: a finished session may leave a proposal. Nothing is applied until the person approves it, and the model work
// goes through the same consent, caps and policy gate as the rest of the background work.
export class ImprovementService {
  private readonly d: ImprovementDeps;
  private readonly scope = PERSONAL_SCOPE as Scope;
  private readonly running = new Set<Promise<void>>();
  private off: (() => void) | null = null;

  constructor(deps: ImprovementDeps) { this.d = deps; }

  start(): void {
    if (this.off) return;
    this.d.data?.start();
    this.off = this.d.on((e) => {
      if (e.name !== 'session-settled') return;
      const job = this.consider(e.sessionId).then((o) => { if (o.status === 'failed') this.d.warn(`Behaviour proposals: ${o.reason}`); }, (err: Error) => this.d.warn(`Behaviour proposals could not read ${e.sessionId}: ${err.message}`));
      this.running.add(job);
      void job.finally(() => this.running.delete(job));
    });
  }

  stop(): void { this.off?.(); this.off = null; this.d.data?.stop(); }

  async idle(): Promise<void> { await Promise.allSettled([...this.running, this.d.data?.idle()]); }

  private targetsOf(t: ImprovementTarget): ImprovementTargets {
    if (!isDataTarget(t)) return this.d.targets;
    if (!this.d.data) throw new HttpError('Workflow proposals are not set up here.', 410);
    return this.d.data.targets;
  }

  // Why a data change is not worth making now: the cap, one already waiting, or the person rejected one made against this same state.
  async declined(target: ImprovementTarget, before: string): Promise<string | null> {
    const { store, config } = this.d;
    if (await store.openCount(this.scope) >= config.improvementOpenMax) return 'There are already proposals waiting for you.';
    if (await store.hasOpen(target, this.scope)) return 'A change to this is already waiting for you.';
    if (await store.rejectedAgainst(target, before, this.scope)) return 'You rejected a change to this as it stands.';
    return null;
  }

  // A data proposal made by a signal: refused mechanically before it is offered, then waiting in the Inbox like the rest.
  async offer(o: Offer): Promise<ConsiderOutcome> {
    const { store } = this.d;
    const skip = await this.declined(o.target, o.before);
    if (skip) return { status: 'skipped', reason: skip };
    if (await store.known(o.target, o.after, this.scope)) return { status: 'skipped', reason: 'This exact change was already proposed.' };
    const at = o.projectId ? { projectId: o.projectId } : {};
    if (o.after !== o.before) {
      const refused = await this.targetsOf(o.target).refusal(o.target, o.before, o.after);
      if (refused) {
        this.d.audit({ actor: 'app', area: 'workflows', action: 'workflow change refused', outcome: 'denied', ...at, detail: `${targetKey(o.target)}: ${refused}` });
        return { status: 'refused', reason: refused };
      }
    }
    const proposal: ImprovementProposal = { id: randomUUID(), target: o.target, before: o.before, after: o.after, reason: clip(o.reason, this.d.config.improvementReasonChars), evidence: o.evidence.slice(0, this.d.config.improvementEvidenceMax), createdAt: new Date().toISOString(), state: 'open' };
    await store.add(proposal, o.projectId, this.scope);
    this.d.audit({ actor: 'app', area: 'workflows', action: 'workflow change proposed', outcome: 'open', ...at, detail: `proposal ${proposal.id}: ${targetKey(o.target)}` });
    this.d.emit({ name: 'inbox-changed', ...at });
    return { status: 'proposed', id: proposal.id };
  }

  async consider(sessionId: string): Promise<ConsiderOutcome> {
    const { config, store } = this.d;
    const record = this.d.session(sessionId);
    if (!record) return { status: 'skipped', reason: 'No such session.' };
    const found = findCandidate(record, this.d.mark(sessionId), config);
    if (!found) return { status: 'skipped', reason: 'Nothing in this session points at a change.' };
    if (await store.openCount(this.scope) >= config.improvementOpenMax) return { status: 'skipped', reason: 'There are already proposals waiting for you.' };
    if (await store.hasOpen(found.target, this.scope)) return { status: 'skipped', reason: 'A change to this is already waiting for you.' };
    const current = await this.d.targets.read(found.target);
    if (!current) return { status: 'skipped', reason: 'What the session ran on no longer exists.' };

    const admitted = await this.d.background.admit(record.projectId);
    if ('reason' in admitted) return { status: 'skipped', reason: admitted.reason };

    const input = { target: current.name, current: clip(current.text, config.improvementTextChars), evidence: found.evidence.map((e) => e.note).join('\n') };
    const outcome = await this.d.background.runStep(record.projectId, `improvement:${sessionId}`, admitted, {
      workflow: PROPOSE_WORKFLOW, title: 'Behaviour proposal', definition: proposeDefinition, node: PROPOSE_NODE, key: `improvement:${targetKey(found.target)}:${createHash('sha256').update(JSON.stringify(input)).digest('hex')}`, input,
    });
    if (outcome.status !== 'ran') return outcome;

    const reply = parseProposal(outcome.values.proposal);
    if (!reply) return { status: 'failed', reason: 'The model did not reply with a usable proposal.' };
    const after = reply.after;
    if (!after.trim() || after === current.text) return { status: 'skipped', reason: 'The model found no change justified.' };
    if (after.length > config.improvementTextChars || stripHidden(after).removed) return { status: 'skipped', reason: 'The proposed text was too long or held hidden characters.' };
    const refused = await this.d.targets.refusal(found.target, current.text, after);
    if (refused) {
      this.d.audit({ actor: 'app', area: area(found.target), action: 'behaviour change refused', outcome: 'denied', projectId: record.projectId, sessionId, detail: `${targetKey(found.target)}: ${refused}` });
      return { status: 'refused', reason: refused };
    }
    if (await store.hasOpen(found.target, this.scope)) return { status: 'skipped', reason: 'A change to this is already waiting for you.' };
    if (await store.known(found.target, after, this.scope)) return { status: 'skipped', reason: 'This exact change was already proposed.' };

    const proposal: ImprovementProposal = {
      id: randomUUID(), target: found.target, before: current.text, after, reason: clip(reply.reason.replace(/\s+/g, ' ').trim(), config.improvementReasonChars),
      evidence: found.evidence, createdAt: new Date().toISOString(), state: 'open',
    };
    await store.add(proposal, record.projectId, this.scope);
    this.d.audit({ actor: 'app', area: area(found.target), action: 'behaviour change proposed', outcome: 'open', projectId: record.projectId, sessionId, detail: `proposal ${proposal.id}: ${targetKey(found.target)}` });
    this.d.emit({ name: 'inbox-changed', projectId: record.projectId });
    return { status: 'proposed', id: proposal.id };
  }

  // A change the person asked for from outside a session, such as a retro line; it waits as an open proposal like the rest.
  async proposeText(input: { target: ImprovementTarget; addition: string; projectId: string; reason: string }): Promise<{ id: string }> {
    const { config, store, targets } = this.d;
    const { target } = input;
    if (target?.kind !== 'skill' && target?.kind !== 'persona-instructions') throw new HttpError('Choose a skill or a persona to add the line to.');
    const current = await targets.read(target);
    if (!current) throw new HttpError('What the line would be added to no longer exists.', 404);
    const after = `${current.text.trimEnd()}

${input.addition.trim()}
`;
    if (after.length > config.improvementTextChars || stripHidden(after).removed) throw new HttpError('The text would be too long or hold hidden characters.');
    if (await store.openCount(this.scope) >= config.improvementOpenMax) throw new HttpError('There are already proposals waiting for you.', 409);
    if (await store.hasOpen(target, this.scope)) throw new HttpError('A change to this is already waiting for you.', 409);
    if (await store.known(target, after, this.scope)) throw new HttpError('This exact change was already proposed.', 409);
    const proposal: ImprovementProposal = { id: randomUUID(), target, before: current.text, after, reason: clip(input.reason, config.improvementReasonChars), evidence: [], createdAt: new Date().toISOString(), state: 'open' };
    await store.add(proposal, input.projectId, this.scope);
    this.d.audit({ actor: 'person', area: area(target), action: 'behaviour change proposed', outcome: 'open', projectId: input.projectId, detail: `proposal ${proposal.id}: ${targetKey(target)}` });
    this.d.emit({ name: 'inbox-changed', projectId: input.projectId });
    return { id: proposal.id };
  }

  async list(): Promise<ImprovementProposal[]> { return this.d.store.list(this.scope, ['open', 'applied', 'rejected'], 100); }

  async approve(id: string): Promise<ImprovementProposal> {
    const p = await this.open(id);
    if (p.after === p.before) throw new HttpError('This only reports what ERZA saw; there is no change to apply. Reject it to clear it.', 409);
    const targets = this.targetsOf(p.target);
    const current = await targets.read(p.target);
    if (!current) throw new HttpError('What this would change no longer exists.', 410);
    if (current.text !== p.before) throw new HttpError('It changed since this was proposed, so nothing was applied. Reject this one; a new proposal can follow.', 409);
    if (!(await this.d.store.decide(id, 'open', 'applied', this.scope))) throw new HttpError('This was already decided.', 409);
    try { await targets.apply(p.target, p.after, p.before); } catch (e) {
      await this.d.store.decide(id, 'applied', 'open', this.scope);
      throw e;
    }
    this.d.audit({ actor: 'person', area: area(p.target), action: 'behaviour change applied', outcome: 'applied', detail: `proposal ${id}: ${targetKey(p.target)}` });
    this.d.emit({ name: 'inbox-changed', ...(p.projectId ? { projectId: p.projectId } : {}) });
    return { ...p, state: 'applied' };
  }

  async reject(id: string): Promise<ImprovementProposal> {
    const p = await this.open(id);
    if (!(await this.d.store.decide(id, 'open', 'rejected', this.scope))) throw new HttpError('This was already decided.', 409);
    this.d.audit({ actor: 'person', area: area(p.target), action: 'behaviour change rejected', outcome: 'rejected', detail: `proposal ${id}: ${targetKey(p.target)}` });
    this.d.emit({ name: 'inbox-changed', ...(p.projectId ? { projectId: p.projectId } : {}) });
    return { ...p, state: 'rejected' };
  }

  private async open(id: string): Promise<StoredProposal> {
    const p = await this.d.store.get(id, this.scope);
    if (!p) throw new HttpError('No such proposal.', 404);
    if (p.state !== 'open') throw new HttpError(`This was already ${p.state}.`, 409);
    return p;
  }

  async inboxItems(): Promise<InboxItem[]> {
    const call = (id: string, verb: 'approve' | 'reject') => ({ method: 'POST' as const, path: `/api/improvement/${encodeURIComponent(id)}/${verb}` });
    const open = await this.d.store.list(this.scope, ['open'], this.d.config.improvementOpenMax);
    return Promise.all(open.map(async (p): Promise<InboxItem> => {
      const name = (await Promise.resolve(this.targetsOf(p.target).read(p.target)).catch(() => null))?.name ?? p.target.kind;
      const seen = p.after === p.before;
      const title = p.target.kind === 'skill' ? `Change the skill "${name}"?` : p.target.kind === 'persona-instructions' ? `Change the instructions of "${name}"?`
        : seen ? `Seen: ${name}` : p.target.kind === 'workflow-new' ? `Draft the workflow "${name}"?` : `Change ${name}?`;
      const detail = !isDataTarget(p.target) ? `${p.reason} Proposed: ${clip(p.after.replace(/\s+/g, ' ').trim(), this.d.config.improvementPreviewChars)} Nothing changes until you approve.`
        : `${p.reason} ${seen ? 'There is nothing to apply.' : 'Review shows the change as lines of the definition. Approving saves a draft; it is never published or switched on for you.'}`;
      return {
        id: `improvement:${p.id}`, kind: 'proposal', projectId: p.projectId, projectName: null, title, detail,
        since: p.createdAt, tone: 'neutral', open: { label: 'Review', view: 'inbox', projectId: null, focus: p.id },
        // Approved only from the review that shows the full before and after, never unseen or in bulk.
        action: null, dismiss: { label: 'Reject', done: 'Rejected', ...call(p.id, 'reject') },
      };
    }));
  }
}

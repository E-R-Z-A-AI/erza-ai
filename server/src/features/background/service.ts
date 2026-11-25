import { createHash } from 'node:crypto';
import type { BackgroundProjectSpend, BackgroundResponse, BackgroundSetting, ConsentDecision, ProjectConsent } from '../../../../contracts/background.ts';
import type { InboxItem } from '../../../../contracts/inbox.ts';
import type { SessionRecord } from '../../../../contracts/api.ts';
import type { WorkflowDefinition } from '../../../../contracts/workflows.ts';
import type { BackgroundConfig } from '../../shared/config/background.ts';
import { HttpError } from '../../shared/http.ts';
import { SerialQueue } from '../../shared/serial-queue.ts';
import { clip } from '../../shared/text.ts';
import { fenceUntrusted } from '../../shared/untrusted.ts';
import { localOwner, PERSONAL_SCOPE, type Policy, type PolicyTarget } from '../access/index.ts';
import type { AppEvent } from '../events/index.ts';
import type { ModelLinkKind } from '../graph/index.ts';
import { TERMINAL, type RunService, type RunState, type RuntimeBindings, type WorkflowStore } from '../workflows/index.ts';
import { chosenProfile, consentPlan, effectiveChoice, smallest } from './choice.ts';
import type { BackgroundStore } from './store.ts';
import { digestDefinition, digestible, DIGEST_NODE, DIGEST_WORKFLOW, sessionsText } from './digest.ts';
import { linksDefinition, LINKS_NODE, LINKS_WORKFLOW, parseLinks } from './links.ts';
import { ensureWorkflow, summaryDefinition, SUMMARY_NODE, SUMMARY_WORKFLOW } from './workflow.ts';

export type RefreshOutcome = { status: 'ran'; runId: string; spentUsd: number } | { status: 'skipped' | 'refused' | 'failed'; reason: string };

// One model step on the engine, whoever asks. key makes a repeat of the same work the same run; the workflow is published once per profile.
export interface ModelStep { workflow: string; title: string; definition: (profileId: string) => WorkflowDefinition; node: string; input: Record<string, unknown>; key: string }
export type StepOutcome = { status: 'ran'; runId: string; spentUsd: number; values: Record<string, unknown> } | { status: 'refused' | 'failed'; reason: string };
export type Admitted = { profileId: string; capUsd: number | null } | { reason: string };

export interface BackgroundDeps {
  config: BackgroundConfig & { queueJobTimeoutMs?: number };
  store: BackgroundStore;
  workflows: Pick<WorkflowStore, 'ensurePublished'>;
  runs: Pick<RunService, 'start' | 'state' | 'reservedSpend' | 'recentReserved'>;
  gate: RuntimeBindings['gate'];
  policies: { effective(target: PolicyTarget): Promise<Policy> };
  graph: { digest(projectId: string, limit: number): Promise<string | null>; putModelSummary(projectId: string, label: string, conf: number): Promise<void>; idle(): Promise<void>; summaries?(projectIds: string[]): Promise<Map<string, string>>; putModelLinks?(projectId: string, links: { to: string; kind: ModelLinkKind; conf: number }[]): Promise<void>; putSessionDigest?(projectId: string, day: string, label: string, conf: number, keepFrom: string): Promise<void> };
  sessions?: (projectId: string) => SessionRecord[];
  projectName: (id: string) => string | undefined;
  // local: the model runs on this computer and costs nothing; any other is paid and always capped.
  profile: (id: string) => { id: string; model: string | null; local?: boolean } | null;
  // The catalogue price of a model; absent or null: unpriced, so a run counts as the reserve.
  price?: (model: string | null) => { inPerM: number; outPerM: number } | null;
  on: (listener: (event: AppEvent) => void) => () => void;
  emit: (event: AppEvent) => void;
  warn: (message: string) => void;
}

const REFRESH_EVENTS = ['git-head-moved', 'index-synced', 'session-settled'];
const monthStart = () => `${new Date().toISOString().slice(0, 7)}-01T00:00:00.000Z`;
const dollars = (n: number) => `$${n.toFixed(2)}`;
const DAY_MS = 86_400_000;

interface Started { runId: string; projectId: string; hash: string; trigger: string; admitted: { profileId: string; capUsd: number | null } }

// Model work on events only. Nothing here runs a model unless the person allowed the project and chose a model, and every run is a workflow on the engine.
// The queue holds a job only until its run has started; waiting for the run does not block the next project.
export class BackgroundService {
  private readonly d: BackgroundDeps;
  private readonly queue: SerialQueue;
  private readonly settling = new Set<Promise<unknown>>();
  private readonly newest = new Map<string, string>();
  private off: (() => void) | null = null;

  constructor(deps: BackgroundDeps) {
    this.d = deps;
    this.queue = new SerialQueue({ dedupe: 'tail', timeoutMs: deps.config.queueJobTimeoutMs, onError: (what, e) => deps.warn(`Background work could not ${what}: ${e.message}`) });
  }

  start(): void {
    if (this.off) return;
    this.off = this.d.on((e) => {
      if (e.name === 'project-added') this.enqueue(`ask about ${e.projectId}`, async () => { await this.d.store.ask(e.projectId); this.d.emit({ name: 'inbox-changed', projectId: e.projectId }); });
      else if (e.name === 'project-removed') this.enqueue(`forget ${e.projectId}`, () => this.d.store.forget(e.projectId));
      else if (REFRESH_EVENTS.includes(e.name)) {
        const projectId = (e as { projectId: string }).projectId;
        this.enqueue(`refresh ${projectId}`, this.refreshJob(projectId, e.name));
        if (e.name === 'session-settled' && !e.unattended && !e.scheduleId) this.enqueue(`summarise sessions of ${projectId}`, async () => { this.track(this.digest(projectId).then((o) => { if (o.status === 'failed') this.d.warn(`Session summary: ${o.reason}`); })); });
      }
    });
  }

  stop(): void { this.off?.(); this.off = null; }

  async idle(): Promise<void> {
    for (;;) {
      await this.queue.idle();
      if (!this.settling.size) return;
      await Promise.all([...this.settling]);
    }
  }

  private enqueue(what: string, job: () => Promise<unknown>): void { this.queue.add(what, job); }

  private track(job: Promise<unknown>): void {
    const done: Promise<unknown> = job.finally(() => this.settling.delete(done));
    this.settling.add(done);
  }

  private refreshJob(projectId: string, trigger: string): () => Promise<void> {
    return async () => {
      const began = await this.begin(projectId, trigger);
      if (!('hash' in began)) { if (began.status === 'failed') this.d.warn(`Background work: ${began.reason}`); return; }
      const done: Promise<unknown> = this.settle(began).then((o) => { if (o.status === 'failed') this.d.warn(`Background work: ${o.reason}`); }).finally(() => this.settling.delete(done));
      this.settling.add(done);
    };
  }

  // One run priced at the catalogue rate for its profile's model, or null when the model has no price.
  private estimate = (profileId: string): number | null => this.priced(this.d.profile(profileId)?.model ?? null);

  private priced = (model: string | null): number | null => {
    const p = this.d.price?.(model);
    return p ? (this.d.config.backgroundEstInputTokens * p.inPerM + this.d.config.backgroundEstOutputTokens * p.outPerM) / 1_000_000 : null;
  };

  private reserveFor = (profileId: string): number => this.estimate(profileId) ?? this.d.config.backgroundRunReserveUsd;

  private costLine(plan: { sendsTo: string | null; estimatedUsd: number | null }): string {
    if (!plan.sendsTo) return 'nothing';
    if (plan.estimatedUsd === null) return `the model has no price, so each run counts as ${dollars(this.d.config.backgroundRunReserveUsd)}`;
    return plan.estimatedUsd < 0.01 ? 'under $0.01 a run' : `about ${dollars(plan.estimatedUsd)} a run`;
  }

  private describe = (profileId: string) => { const p = this.d.profile(profileId); return p ? `${p.id} (${p.model ?? 'its own default model'})` : profileId; };

  async refresh(projectId: string, trigger: string): Promise<RefreshOutcome> {
    const began = await this.begin(projectId, trigger);
    return 'hash' in began ? this.settle(began) : began;
  }

  // Whether model work may run for this project at all: not paused, allowed by the person, and a model chosen.
  async admit(projectId: string): Promise<Admitted> {
    const { store } = this.d;
    const setting = await store.setting();
    if (setting.paused) return { reason: 'Background work is paused.' };
    const consent = await store.consent(projectId);
    if (consent?.decision !== 'allow') return { reason: consent ? `This project is set to ${consent.decision}.` : 'This project has not been asked yet.' };
    const chosen = chosenProfile(effectiveChoice(setting.choice, consent.model));
    if (!chosen) return { reason: 'No model is chosen for background work.' };
    return { profileId: chosen.profileId, capUsd: this.capFor(chosen.profileId, smallest(setting.monthlyCapUsd, chosen.capUsd)) };
  }

  // A paid model never runs uncapped: with no cap set, the default one applies.
  private capFor(profileId: string, cap: number | null): number | null {
    return cap === null && !this.d.profile(profileId)?.local ? this.d.config.backgroundDefaultCapUsd : cap;
  }

  private async spentSince(since: string): Promise<number> {
    return (await this.d.runs.reservedSpend(PERSONAL_SCOPE, since)) + await this.d.store.chargedSince(since);
  }

  // Paid chat work outside a run (memory proposals) under the same pause and cap; the reserve is charged before the call. null: go ahead.
  async chargeChat(projectId: string | null, kind: string, model: string | null = null): Promise<string | null> {
    const setting = await this.d.store.setting();
    if (setting.paused) return 'Background work is paused.';
    const mixed = setting.choice.kind === 'mixed' ? setting.choice.monthlyCapUsd : null;
    const cap = smallest(setting.monthlyCapUsd, mixed) ?? this.d.config.backgroundDefaultCapUsd;
    const reserve = this.priced(model) ?? this.d.config.backgroundRunReserveUsd;
    const spent = await this.spentSince(monthStart());
    if (spent + reserve > cap) return `Background work has spent ${dollars(spent)} this month and the next call could pass the cap of ${dollars(cap)}.`;
    await this.d.store.charge(projectId, kind, reserve);
    this.d.emit({ name: 'background-spend-changed' });
    return null;
  }

  // At most once a day, on a settled session: a short summary of the attended sessions since the last one, kept in the graph.
  async digest(projectId: string): Promise<RefreshOutcome> {
    const { config, store, graph } = this.d;
    if (!this.d.sessions || !graph.putSessionDigest) return { status: 'skipped', reason: 'Session summaries are not wired.' };
    const admitted = await this.admit(projectId);
    if ('reason' in admitted) return { status: 'skipped', reason: admitted.reason };
    const last = await store.digestAt(projectId);
    const now = new Date();
    if (last && now.getTime() - Date.parse(last) < DAY_MS) return { status: 'skipped', reason: 'Sessions were summarised less than a day ago.' };
    const records = this.d.sessions(projectId).filter((r) => r.projectId === projectId && digestible(r, last)).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    if (!records.length) return { status: 'skipped', reason: 'No attended session since the last summary.' };
    const input = { project: this.d.projectName(projectId) ?? projectId, sessions: sessionsText(records, config.backgroundSessionMax, config.backgroundSessionInputChars) };
    const outcome = await this.runStep(projectId, 'sessions', admitted, {
      workflow: DIGEST_WORKFLOW, title: 'Session summary', definition: digestDefinition, node: DIGEST_NODE, input,
      key: `sessions:${projectId}:${createHash('sha256').update(JSON.stringify(input)).digest('hex')}:${admitted.profileId}`,
    });
    if (outcome.status !== 'ran') return outcome;
    const text = clip(String(outcome.values.digest ?? '').replace(/\s+/g, ' ').trim(), config.backgroundSessionChars);
    if (!text) return { status: 'failed', reason: 'The model returned no summary.' };
    const keepFrom = new Date(now.getTime() - config.backgroundSessionKeepDays * DAY_MS).toISOString().slice(0, 10);
    await graph.putSessionDigest(projectId, now.toISOString().slice(0, 10), text, config.backgroundModelConf, keepFrom);
    await store.saveDigestAt(projectId, now.toISOString());
    return { status: 'ran', runId: outcome.runId, spentUsd: outcome.spentUsd };
  }

  // The caps and the policy gate come first, so a run that would pass one never starts; the reserve is counted on the run itself.
  private async launch(projectId: string, trigger: string, admitted: { profileId: string; capUsd: number | null }, step: ModelStep): Promise<{ runId: string } | { status: 'refused' | 'failed'; reason: string }> {
    const refused = await this.refusal(projectId, admitted.profileId, admitted.capUsd, step.node);
    if (refused) return { status: 'refused', reason: refused };
    try {
      const workflowId = await ensureWorkflow(this.d.workflows, step.workflow, step.title, admitted.profileId, step.definition(admitted.profileId));
      const runId = await this.d.runs.start({
        workflowId, input: step.input, scope: PERSONAL_SCOPE, actor: localOwner(), projectId,
        idempotencyKey: step.key, reserveUsd: this.reserveFor(admitted.profileId), trigger: { kind: 'event', id: trigger },
      });
      this.d.emit({ name: 'background-spend-changed' });
      return { runId };
    } catch (e) {
      return { status: 'failed', reason: e instanceof Error ? e.message : String(e) };
    }
  }

  // For other features' model work: the same gates, run and ledger as a summary, waited on by the run's own finish event.
  async runStep(projectId: string, trigger: string, admitted: { profileId: string; capUsd: number | null }, step: ModelStep): Promise<StepOutcome> {
    const started = await this.launch(projectId, trigger, admitted, step);
    if (!('runId' in started)) return started;
    try {
      const state = await this.finished(started.runId);
      this.d.emit({ name: 'background-spend-changed' });
      if (state.status !== 'finished') return { status: 'failed', reason: state.failure ?? `The run ${state.status}.` };
      return { status: 'ran', runId: started.runId, spentUsd: this.spent(state, step.node), values: state.values };
    } catch (e) {
      return { status: 'failed', reason: e instanceof Error ? e.message : String(e) };
    }
  }

  private async begin(projectId: string, trigger: string): Promise<RefreshOutcome | Started> {
    const { store, config } = this.d;
    const admitted = await this.admit(projectId);
    if ('reason' in admitted) return { status: 'skipped', reason: admitted.reason };
    await this.d.graph.idle();
    const digest = await this.d.graph.digest(projectId, config.backgroundDigestLimit);
    if (!digest) return { status: 'skipped', reason: 'Nothing has been extracted for this project yet.' };
    const hash = createHash('sha256').update(digest).digest('hex');
    if (hash === await store.inputHash(projectId)) return { status: 'skipped', reason: 'Nothing changed since the last summary.' };

    const started = await this.launch(projectId, trigger, admitted, {
      workflow: SUMMARY_WORKFLOW, title: 'Background summary', definition: summaryDefinition, node: SUMMARY_NODE, key: `${projectId}:${hash}:${admitted.profileId}`,
      input: { project: this.d.projectName(projectId) ?? projectId, graph: digest },
    });
    if (!('runId' in started)) return started;
    this.newest.set(projectId, hash);
    return { runId: started.runId, projectId, hash, trigger, admitted };
  }

  private async settle({ runId, projectId, hash, trigger, admitted }: Started): Promise<RefreshOutcome> {
    try {
      const state = await this.finished(runId);
      this.d.emit({ name: 'background-spend-changed' });
      if (state.status !== 'finished') return { status: 'failed', reason: state.failure ?? `The run ${state.status}.` };
      const summary = clip(String(state.values.summary ?? '').replace(/\s+/g, ' ').trim(), this.d.config.backgroundSummaryChars);
      if (!summary) return { status: 'failed', reason: 'The model returned no summary.' };
      if (this.newest.get(projectId) !== hash) return { status: 'skipped', reason: 'A newer summary was started for this project.' };
      await this.d.graph.putModelSummary(projectId, summary, this.d.config.backgroundModelConf);
      await this.d.store.saveInputHash(projectId, hash);
      const linked = await this.link(projectId, summary, trigger, admitted);
      if (linked) this.d.warn(`Background links for ${projectId}: ${linked}`);
      return { status: 'ran', runId, spentUsd: this.spent(state, SUMMARY_NODE) };
    } catch (e) {
      return { status: 'failed', reason: e instanceof Error ? e.message : String(e) };
    }
  }

  // Guessed links to other allowed projects, from their summaries only; under the same consent, caps and pause. Returns why it did not run, or null.
  private async link(projectId: string, summary: string, trigger: string, admitted: { profileId: string; capUsd: number | null }): Promise<string | null> {
    const { graph, config } = this.d;
    if (!graph.summaries || !graph.putModelLinks) return null;
    const others = (await this.d.store.consents()).filter((c) => c.decision === 'allow' && c.projectId !== projectId && this.d.projectName(c.projectId)).map((c) => c.projectId);
    const known = await graph.summaries(others);
    const candidates = others.filter((id) => known.has(id)).slice(0, config.backgroundLinkCandidates);
    if (!candidates.length) { await graph.putModelLinks(projectId, []); return null; }
    const input = { project: this.d.projectName(projectId) ?? projectId, summary, others: JSON.stringify(candidates.map((id) => ({ id, name: this.d.projectName(id), summary: fenceUntrusted(known.get(id)!, 'a model', config.backgroundSummaryChars) }))) };
    const outcome = await this.runStep(projectId, trigger, admitted, {
      workflow: LINKS_WORKFLOW, title: 'Background links', definition: linksDefinition, node: LINKS_NODE, input,
      key: `links:${projectId}:${createHash('sha256').update(JSON.stringify(input)).digest('hex')}:${admitted.profileId}`,
    });
    if (outcome.status !== 'ran') return outcome.reason;
    await graph.putModelLinks(projectId, parseLinks(outcome.values.links, new Set(candidates), config));
    return null;
  }

  // The run that would pass a cap is refused before it starts; the policy gate then checks tiers and the model allow-list.
  private async refusal(projectId: string, profileId: string, cap: number | null, node: string): Promise<string | null> {
    const policy = await this.d.policies.effective({ scope: PERSONAL_SCOPE, projectId });
    const since = monthStart();
    const reserve = this.reserveFor(profileId);
    if (cap !== null) {
      const spent = await this.spentSince(since);
      if (spent + reserve > cap) return `Background work has spent ${dollars(spent)} this month and the next run could pass the cap of ${dollars(cap)}, so it was not started.`;
    }
    if (policy.monthlyUsdCap !== null) {
      const spent = await this.d.runs.reservedSpend(PERSONAL_SCOPE, since, projectId);
      if (spent + reserve > policy.monthlyUsdCap) return `This project's background work has spent ${dollars(spent)} this month and the next run could pass the policy cap of ${dollars(policy.monthlyUsdCap)}, so it was not started.`;
    }
    return this.d.gate({ kind: 'model', runId: '', nodeId: node, scope: PERSONAL_SCOPE, projectId, profileId });
  }

  // Resolves on the run's own finish event; the state is read after subscribing, so a run that ended first is not missed.
  private finished(runId: string): Promise<RunState> {
    return new Promise((resolve, reject) => {
      const off = this.d.on((e) => { if (e.name === 'workflow-run-finished' && e.runId === runId) read(); });
      const timer = setTimeout(() => end(() => reject(new Error('The run did not finish in time.'))), this.d.config.backgroundRunWaitMs);
      const end = (settle: () => void) => { off(); clearTimeout(timer); settle(); };
      const read = () => { this.d.runs.state(runId, PERSONAL_SCOPE).then((st) => { if (TERMINAL.includes(st.status)) end(() => resolve(st)); }, (e) => end(() => reject(e))); };
      read();
    });
  }

  // An unpriced model step counts as the reserve, so the cap still holds without a price source.
  private spent(state: RunState, node: string): number {
    return state.steps.filter((s) => s.nodeId === node).reduce((sum, s) => sum + (s.costUsd ?? this.d.config.backgroundRunReserveUsd), 0);
  }

  async overview(): Promise<BackgroundResponse> {
    const setting = await this.d.store.setting();
    const runs = await this.d.runs.recentReserved(PERSONAL_SCOPE, this.d.config.backgroundRecentRuns);
    return {
      setting, reserveUsd: this.d.config.backgroundRunReserveUsd, consents: await this.d.store.consents(),
      spend: { month: monthStart().slice(0, 7), spentUsd: await this.spentSince(monthStart()), capUsd: setting.monthlyCapUsd, paused: setting.paused },
      runs: runs.map(({ id, ...r }) => ({ runId: id, ...r })),
    };
  }

  async projectSpend(): Promise<BackgroundProjectSpend> {
    const since = monthStart();
    const setting = await this.d.store.setting();
    const projects = await Promise.all((await this.d.store.consents()).map(async ({ projectId }) => ({
      projectId, spentUsd: (await this.d.runs.reservedSpend(PERSONAL_SCOPE, since, projectId)) + await this.d.store.chargedSince(since, projectId),
    })));
    return { month: since.slice(0, 7), capUsd: setting.monthlyCapUsd, projects };
  }

  private requireProfiles(choice: ProjectConsent['model']): void {
    const named = choice.kind === 'profile' ? [choice.profileId] : choice.kind === 'mixed' ? [choice.cheapProfileId, choice.strongProfileId] : [];
    for (const id of named) if (!this.d.profile(id)) throw new HttpError(`There is no agent profile "${id}".`);
  }

  async saveSetting(setting: BackgroundSetting): Promise<BackgroundResponse> {
    this.requireProfiles(setting.choice);
    const chosen = chosenProfile(setting.choice);
    await this.d.store.saveSetting(chosen && setting.monthlyCapUsd === null ? { ...setting, monthlyCapUsd: this.capFor(chosen.profileId, null) } : setting);
    this.d.emit({ name: 'background-spend-changed' });
    return this.overview();
  }

  async decisionFor(projectId: string): Promise<ConsentDecision | null> { return (await this.d.store.consent(projectId))?.decision ?? null; }

  async answer(projectId: string, decision: ConsentDecision, model: ProjectConsent['model']): Promise<ProjectConsent> {
    if (!this.d.projectName(projectId)) throw new HttpError('No such project.', 404);
    this.requireProfiles(model);
    const consent: ProjectConsent = { projectId, decidedAt: new Date().toISOString(), decision, model, shownPlan: consentPlan(decision, await this.d.store.setting(), model, this.describe, this.estimate) };
    await this.d.store.decide(consent);
    this.d.emit({ name: 'inbox-changed', projectId });
    if (decision === 'allow') this.enqueue(`refresh ${projectId}`, this.refreshJob(projectId, 'consent'));
    return consent;
  }

  async inboxItems(): Promise<InboxItem[]> {
    const plan = consentPlan('allow', await this.d.store.setting(), { kind: 'ask' }, this.describe, this.estimate);
    const call = (projectId: string, decision: ConsentDecision) => ({ method: 'POST' as const, path: `/api/background/consent/${encodeURIComponent(projectId)}`, body: { decision } });
    return (await this.d.store.asked()).flatMap(({ projectId, askedAt }): InboxItem[] => {
      const name = this.d.projectName(projectId);
      if (!name) return [];
      const sends = plan.sendsTo ? `It sends a short summary request to ${plan.sendsTo}.` : 'No model is chosen yet, so nothing is sent anywhere and only the free code graph is built.';
      return [{
        id: `background-consent:${projectId}`, kind: 'background', projectId, projectName: name, title: `What may ERZA do in the background with ${name}?`,
        detail: `It reads: ${plan.reads.join(' ')} ${sends} Cost estimate: ${this.costLine(plan)}. Nothing runs until you answer.`,
        since: askedAt, tone: 'neutral', open: { label: 'Open projects', view: 'projects', projectId },
        action: { label: 'Allow', done: plan.sendsTo ? `ERZA builds this project's map and sends a short summary request to ${plan.sendsTo}` : "ERZA builds this project's map; nothing is sent until a model is chosen", ...call(projectId, 'allow') },
        dismiss: { label: 'Code graph only', done: 'Only the free code graph is built; nothing is sent anywhere', ...call(projectId, 'code-only') },
        also: [{ label: 'Never', done: 'Nothing will run in the background here', ...call(projectId, 'never') }],
      }];
    });
  }
}

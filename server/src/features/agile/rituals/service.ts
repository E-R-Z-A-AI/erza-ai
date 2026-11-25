import type { ScheduleJob } from '../../../../../contracts/api.ts';
import type { Iteration } from '../../../../../contracts/iterations.ts';
import type { ImprovementTarget } from '../../../../../contracts/improvement.ts';
import type { Digest, IterationReview, Retro, RetroResponse, RitualSettings, RitualSettingsPatch } from '../../../../../contracts/rituals.ts';
import type { AgileConfig } from '../../../shared/config/agile.ts';
import { HttpError } from '../../../shared/http.ts';
import { DAY_MS } from '../../../shared/time.ts';
import { deliver, type Delivery } from './deliver.ts';
import type { RitualFacts } from './facts.ts';
import { plainProposal } from './retro.ts';
import type { RitualStore } from './store.ts';
import { retroText, reviewText, digestText } from '../../../../../contracts/rituals-text.ts';
import { wordProposal, type WordingDeps } from './wording.ts';

export interface RitualDeps {
  config: Pick<AgileConfig, 'agileDigestEnabled' | 'agileDigestHour' | 'agileDigestChat' | 'agileReviewReportEnabled' | 'agileRetroEnabled' | 'agileRitualCheckMs'> & { scheduleNothingNewMarker: string };
  store: RitualStore; facts: RitualFacts; delivery: Delivery; wording: WordingDeps;
  iterations: { find(projectId: string, id: string): Promise<Iteration | null>; list(projectId: string): Promise<Iteration[]> };
  iterationsOn: (projectId: string) => boolean;
  project: (projectId: string) => { id: string; name: string } | undefined;
  projects: () => { id: string; name: string }[];
  hasCards: (projectId: string) => Promise<boolean>;
  improvement: { proposeText(input: { target: ImprovementTarget; addition: string; projectId: string; reason: string }): Promise<{ id: string }> };
  schedules: { ensureDigest(projectId: string, hour: number, enabled: boolean): void };
  warn: (line: string) => void;
  now?: () => number;
}

export interface JobOutcome { ok: boolean; text: string; skipped?: boolean }

const HOURS = 24;

export class RitualService {
  private readonly d: RitualDeps;
  private readonly scheduled = new Set<string>();
  private readonly checked = new Map<string, number>();
  constructor(d: RitualDeps) { this.d = d; }
  private now() { return (this.d.now ?? Date.now)(); }

  async settings(projectId: string): Promise<RitualSettings> {
    const { config } = this.d;
    const digest = await this.d.store.state(projectId, 'digest');
    const [review, retro] = await Promise.all([this.d.store.state(projectId, 'review'), this.d.store.state(projectId, 'retro')]);
    return {
      digest: { enabled: digest.enabled ?? config.agileDigestEnabled, hour: digest.hour ?? config.agileDigestHour, channels: digest.channels ?? config.agileDigestChat },
      review: { enabled: review.enabled ?? config.agileReviewReportEnabled }, retro: { enabled: retro.enabled ?? config.agileRetroEnabled },
    };
  }

  async save(projectId: string, patch: RitualSettingsPatch): Promise<RitualSettings> {
    const now = await this.settings(projectId);
    const flag = (v: unknown, what: string) => { if (v !== undefined && typeof v !== 'boolean') throw new HttpError(`${what} must be true or false.`); };
    flag(patch.digest?.enabled, 'digest.enabled'); flag(patch.digest?.channels, 'digest.channels'); flag(patch.review?.enabled, 'review.enabled'); flag(patch.retro?.enabled, 'retro.enabled');
    const hour = patch.digest?.hour;
    if (hour !== undefined && (!Number.isInteger(hour) || hour < 0 || hour >= HOURS)) throw new HttpError('digest.hour must be a whole hour from 0 to 23.');
    const next: RitualSettings = { digest: { ...now.digest, ...patch.digest }, review: { ...now.review, ...patch.review }, retro: { ...now.retro, ...patch.retro } };
    await this.d.store.save(projectId, next);
    this.d.schedules.ensureDigest(projectId, next.digest.hour, next.digest.enabled);
    await this.d.store.markScheduled(projectId);
    return next;
  }

  private async window(projectId: string): Promise<{ since: string; at: string }> {
    const last = (await this.d.store.state(projectId, 'digest')).lastAt;
    const now = this.now();
    return { since: last ?? new Date(now - DAY_MS).toISOString(), at: new Date(now).toISOString() };
  }

  async preview(projectId: string): Promise<Digest> {
    const { since, at } = await this.window(projectId);
    return (await this.d.facts.digest(projectId, since, at)).digest;
  }

  // Posts when something happened since the last post, what waits changed, or a card waited past the stale limit; an empty day is silent.
  async postDigest(projectId: string): Promise<{ posted: boolean; text: string }> {
    const project = this.d.project(projectId);
    if (!project) throw new HttpError('No such project.', 404);
    const { since, at } = await this.window(projectId);
    const last = await this.d.store.state(projectId, 'digest');
    const built = await this.d.facts.digest(projectId, since, at);
    const text = digestText('', built.digest.sections);
    if (built.digest.empty || !(built.news || built.state !== last.lastHash || built.digest.stale)) {
      if (built.digest.empty) await this.d.store.markPosted(projectId, 'digest', built.state, at);
      return { posted: false, text };
    }
    await deliver(this.d.delivery, { projectId, ritual: 'digest', title: `Daily digest: ${project.name}`, message: text, chat: (await this.settings(projectId)).digest.channels, open: { label: 'Open Today', path: 'today' } });
    await this.d.store.markPosted(projectId, 'digest', built.state, at);
    return { posted: true, text };
  }

  // Both reports are kept once per iteration; a replayed event finds them kept and posts nothing.
  async onEnded(projectId: string, iterationId: string): Promise<{ review: boolean; retro: boolean }> {
    const none = { review: false, retro: false };
    const project = this.d.project(projectId);
    const it = project && this.d.iterationsOn(projectId) ? await this.d.iterations.find(projectId, iterationId) : null;
    if (!project || !it) return none;
    const s = await this.settings(projectId);
    const at = new Date(this.now()).toISOString();
    const out = { ...none };
    if (s.review.enabled) {
      const { review, label } = await this.d.facts.review(it);
      if (await this.d.store.keep(it.id, projectId, 'review', review, at)) {
        await deliver(this.d.delivery, { projectId, ritual: 'review', title: `Round review: ${it.name}`, message: reviewText(review, label), chat: s.digest.channels, open: { label: 'Open the round', path: `rounds/${it.id}` } });
        out.review = true;
      }
    }
    if (s.retro.enabled) {
      const retro = await this.d.facts.retro(it);
      const proposal = await wordProposal(this.d.wording, projectId, retro.items, plainProposal(retro.items));
      if (await this.d.store.keep(it.id, projectId, 'retro', { retro, proposal } satisfies RetroResponse, at)) {
        await deliver(this.d.delivery, { projectId, ritual: 'retro', title: `Retro: ${it.name}`, message: retroText(retro, proposal), chat: s.digest.channels, open: { label: 'Open the round', path: `rounds/${it.id}` } });
        out.retro = true;
      }
    }
    return out;
  }

  async reviewOf(projectId: string, iterationId: string): Promise<IterationReview> {
    const it = await this.need(projectId, iterationId);
    return (await this.d.store.kept<IterationReview>(it.id, 'review')) ?? (await this.d.facts.review(it)).review;
  }

  async retroOf(projectId: string, iterationId: string): Promise<RetroResponse> {
    const it = await this.need(projectId, iterationId);
    const kept = await this.d.store.kept<RetroResponse>(it.id, 'retro');
    if (kept) return kept;
    const retro: Retro = await this.d.facts.retro(it);
    return { retro, proposal: plainProposal(retro.items) };
  }

  // Only a line this retro offered, and only when the person asks; the proposal waits in the Inbox like any other.
  async proposeTry(projectId: string, iterationId: string, line: unknown, target: ImprovementTarget): Promise<{ id: string }> {
    const { proposal } = await this.retroOf(projectId, iterationId);
    if (typeof line !== 'string' || !proposal.tryNext.includes(line)) throw new HttpError('That line is not in this retro.');
    return this.d.improvement.proposeText({ target, addition: line, projectId, reason: 'Offered by the retro of an iteration.' });
  }

  private async need(projectId: string, iterationId: string): Promise<Iteration> {
    const it = await this.d.iterations.find(projectId, iterationId);
    if (!it) throw new HttpError('No such iteration in this project.', 404);
    return it;
  }

  // Creates the digest schedule once for each project that has board cards, so a schedule deleted by hand stays deleted.
  async tick(): Promise<void> {
    for (const p of this.d.projects()) {
      const last = this.checked.get(p.id);
      if (this.scheduled.has(p.id) || (last !== undefined && this.now() - last < this.d.config.agileRitualCheckMs)) continue;
      this.checked.set(p.id, this.now());
      if ((await this.d.store.state(p.id, 'digest')).scheduled) { this.scheduled.add(p.id); continue; }
      if (!(await this.d.hasCards(p.id))) continue;
      const s = await this.settings(p.id);
      if (!s.digest.enabled) continue;
      this.d.schedules.ensureDigest(p.id, s.digest.hour, true);
      await this.d.store.markScheduled(p.id);
      this.scheduled.add(p.id);
    }
  }

  async run(job: ScheduleJob, projectId: string): Promise<JobOutcome> {
    const quiet = (why: string) => ({ ok: true, text: `${this.d.config.scheduleNothingNewMarker} ${why}` });
    if (job === 'agile-digest') {
      if (!(await this.settings(projectId)).digest.enabled) return { ok: true, skipped: true, text: 'Skipped: the daily digest is turned off for this project.' };
      const r = await this.postDigest(projectId);
      return r.posted ? { ok: true, text: `Posted the daily digest to the Inbox.\n${r.text}` } : quiet('The digest is unchanged since the last post.');
    }
    if (!this.d.iterationsOn(projectId)) return { ok: true, skipped: true, text: 'Skipped: iterations are off for this project.' };
    const last = (await this.d.iterations.list(projectId)).filter((i) => i.state === 'ended' || i.state === 'closed').at(-1);
    if (!last) return quiet('No iteration has ended yet.');
    const posted = await this.onEnded(projectId, last.id);
    const did = job === 'agile-review' ? posted.review : posted.retro;
    return did ? { ok: true, text: `Posted the ${job === 'agile-review' ? 'review' : 'retro'} of ${last.name} to the Inbox.` } : quiet(`The ${job === 'agile-review' ? 'review' : 'retro'} of ${last.name} was already posted.`);
  }
}

import os from 'node:os';
import type { LadderKind, LadderReport, LadderRung } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { hostOf } from '../../shared/place.ts';
import type { ChatService } from '../models/index.ts';
import type { CliGate, CliRun } from './cli.ts';
import { classifyEngineError } from './errors.ts';
import { bump, type LadderState } from './state.ts';

// code: a short name for the report; reason: the words a person reads. A refusal comes from a guard, never from the model's own confidence.
export type Tried<T> = { kind: 'accepted'; value: T } | { kind: 'refused'; code: string; reason: string } | { kind: 'nothing'; reason: string };
// The only carry-over from a lower rung is the refusal reasons; the job's own input is the caller's.
export type RungInput = { rung: LadderRung; refusals: string[] } & ({ chat: ChatService; cli?: undefined } | { chat?: undefined; cli: CliRun });
export interface Climbed<T> { value: T | null; rung: LadderRung | null; why: string }
export interface ChatSources { local: () => ChatService | null; api: () => ChatService | null; cli?: (projectId: string) => CliGate }
type Gate = { use: { chat: ChatService } | { cli: CliRun } } | { code: string; reason: string };

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class Ladder {
  private readonly config: Config;
  private readonly state: LadderState;
  private readonly audit: Audit;
  private readonly chats: ChatSources;

  constructor(config: Config, state: LadderState, audit: Audit, chats: ChatSources) {
    this.config = config;
    this.state = state;
    this.audit = audit;
    this.chats = chats;
  }

  async climb<T>(kind: LadderKind, attempt: (input: RungInput) => Promise<Tried<T>>, projectId = ''): Promise<Climbed<T>> {
    const refusals: string[] = [];
    const skips: string[] = [];
    let why = '';
    for (const rung of this.config.ladderRungs[kind]) {
      const gate = this.gate(kind, rung, projectId);
      if ('code' in gate) {
        this.state.tally(kind, rung, (t) => bump(t.skipped, gate.code));
        skips.push(gate.reason);
        continue;
      }
      if (rung === 'api') this.audit({ actor: 'app', area: 'models', action: 'ladder crossed to a paid model', outcome: 'allowed', detail: `${kind} went up to ${hostOf(this.config.ladderApi.url)} after ${refusals.length} refusal(s); approved ${this.state.approval(kind)?.at}` });
      const limit = rung === 'local' ? this.config.ladderRefusalsBeforeUp : 1;
      let tries = 0;
      let retries = 0;
      while (tries < limit) {
        if (rung === 'api') this.reserve(kind);
        this.state.tally(kind, rung, (t) => { t.attempts++; });
        let result: Tried<T>;
        try { result = await attempt({ rung, refusals: [...refusals], ...gate.use }); } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const { kind: cls, action } = classifyEngineError(message);
          this.state.tally(kind, rung, (t) => bump(t.engineErrors, cls));
          why = `the chat model failed: ${message}`;
          if (action === 'retry' && retries++ < this.config.ladderEngineRetries) { await wait(this.config.ladderRetryDelayMs); continue; }
          if (action === 'stop') return { value: null, rung, why };
          break;
        }
        if (result.kind === 'accepted') {
          this.state.tally(kind, rung, (t) => { t.accepted++; });
          return { value: result.value, rung, why: '' };
        }
        if (result.kind === 'nothing') return { value: null, rung, why: result.reason };
        const { code, reason } = result;
        refusals.push(reason);
        why = reason;
        this.state.tally(kind, rung, (t) => bump(t.refusals, code));
        tries++;
      }
    }
    return { value: null, rung: null, why: [why, ...skips].filter(Boolean).join(' ') || 'No rung is set for this job.' };
  }

  report(): LadderReport {
    const api = this.config.ladderApi;
    return {
      rungs: this.state.rungs(), order: this.config.ladderRungs,
      api: { host: hostOf(api.url), model: api.model, ready: this.chats.api() !== null, dailyUsd: this.config.ladderApiDailyUsd, spentUsd: this.state.spent(), approved: this.state.approvals() },
    };
  }

  approve(kind: LadderKind): void {
    const host = hostOf(this.config.ladderApi.url);
    if (!host || this.chats.api() === null) throw new HttpError('The paid rung is not set up: set ACC_LADDER_API_ADAPTER, _URL, _MODEL and, if the provider needs one, _KEY_ENV.', 409);
    const by = os.userInfo().username;
    this.state.approve(kind, { at: new Date().toISOString(), by, host });
    this.audit({ actor: 'person', area: 'models', action: 'ladder paid rung approved', outcome: 'approved', detail: `${kind} may go up to ${host} (${this.config.ladderApi.model}), by ${by}` });
  }

  revoke(kind: LadderKind): void {
    this.state.revoke(kind);
    this.audit({ actor: 'person', area: 'models', action: 'ladder paid rung revoked', outcome: 'revoked', detail: kind });
  }

  private reserve(kind: LadderKind): void {
    this.state.reserve(this.config.ladderApiUsdPerAttempt);
    this.state.tally(kind, 'api', (t) => { t.reservedUsd += this.config.ladderApiUsdPerAttempt; });
  }

  private gate(kind: LadderKind, rung: LadderRung, projectId: string): Gate {
    if (rung === 'cli') {
      const found = this.chats.cli?.(projectId) ?? { code: 'not-set-up', reason: 'The cli rung has no agent sessions to start here, so it was skipped.' };
      return 'run' in found ? { use: { cli: this.charged(kind, found.run) } } : found;
    }
    if (rung === 'local') {
      const chat = this.chats.local();
      return chat ? { use: { chat } } : { code: 'not-set-up', reason: 'No chat model is set up, so the findings wait in the inbox as they are.' };
    }
    const chat = this.chats.api();
    if (!chat) return { code: 'not-set-up', reason: 'The paid rung is not set up (ACC_LADDER_API_*), so it was skipped.' };
    const approval = this.state.approval(kind);
    if (!approval || approval.host !== hostOf(this.config.ladderApi.url)) return { code: 'not-approved', reason: `The paid rung is waiting for your approval for ${kind}, so it was skipped.` };
    if (this.state.spent() + this.config.ladderApiUsdPerAttempt > this.config.ladderApiDailyUsd) return { code: 'daily-cap', reason: `The paid rung's daily cap of ${this.config.ladderApiDailyUsd} USD is reached, so it was skipped.` };
    return { use: { chat } };
  }

  private charged(kind: LadderKind, run: CliRun): CliRun {
    return async (prompt) => {
      const answer = await run(prompt);
      if (answer.costUsd) this.state.tally(kind, 'cli', (t) => { t.reservedUsd += answer.costUsd!; });
      return answer;
    };
  }
}

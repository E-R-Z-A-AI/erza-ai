import type { LadderKind, LadderRung, LadderRungReport } from '../../../../contracts/api.ts';
import type { Store } from '../../shared/store.ts';

const FILE = 'ladder.json';
export interface Approval { at: string; by: string; host: string }
type Tally = Omit<LadderRungReport, 'kind' | 'rung' | 'costPerAccepted'>;
interface Saved { approvals: Partial<Record<LadderKind, Approval>>; spend: { day: string; usd: number }; tallies: Record<string, Tally> }

const localDay = () => new Date().toLocaleDateString('en-CA');
const empty = (): Tally => ({ attempts: 0, accepted: 0, refusals: {}, engineErrors: {}, skipped: {}, reservedUsd: 0 });
export const bump = (counts: Record<string, number>, code: string) => { counts[code] = (counts[code] ?? 0) + 1; };

export class LadderState {
  private readonly store: Store;
  private saved: Saved;

  constructor(store: Store) {
    this.store = store;
    this.saved = { approvals: {}, spend: { day: localDay(), usd: 0 }, tallies: {} };
    try { this.saved = { ...this.saved, ...store.readJson<Partial<Saved>>(FILE, {}) }; } catch { try { store.quarantine(FILE); } catch { } }
  }

  approval(kind: LadderKind): Approval | null { return this.saved.approvals[kind] ?? null; }
  approvals(): Partial<Record<LadderKind, Approval>> { return this.saved.approvals; }

  approve(kind: LadderKind, approval: Approval): void { this.change((s) => { s.approvals[kind] = approval; }); }
  revoke(kind: LadderKind): void { this.change((s) => { delete s.approvals[kind]; }); }

  spent(): number { return this.saved.spend.day === localDay() ? this.saved.spend.usd : 0; }
  reserve(usd: number): void { this.change((s) => { s.spend = { day: localDay(), usd: this.spent() + usd }; }); }

  tally(kind: LadderKind, rung: LadderRung, update: (t: Tally) => void): void {
    this.change((s) => { const t = s.tallies[`${kind}|${rung}`] ?? empty(); update(t); s.tallies[`${kind}|${rung}`] = t; });
  }

  rungs(): LadderRungReport[] {
    return Object.entries(this.saved.tallies).map(([key, t]) => {
      const [kind, rung] = key.split('|') as [LadderKind, LadderRung];
      return { kind, rung, ...t, costPerAccepted: t.accepted ? t.reservedUsd / t.accepted : null };
    });
  }

  private change(edit: (s: Saved) => void): void {
    edit(this.saved);
    try { this.store.writeJson(FILE, this.saved); } catch { }
  }
}

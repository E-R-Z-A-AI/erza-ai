import type { SessionRecord } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { factOf, type SessionFact } from './facts.ts';
import { ownOf, type OwnFacts } from './reading/own.ts';

export interface RecordFacts { fact: SessionFact; own: OwnFacts }

// A finished record's facts, read again only when the record changes; records gone from the list are forgotten.
export class RecordCache {
  private held = new Map<string, { stamp: string; value: RecordFacts | null }>();

  facts(records: SessionRecord[], config: Config): RecordFacts[] {
    const next = new Map<string, { stamp: string; value: RecordFacts | null }>();
    for (const r of records) {
      // Two events can share a millisecond; the last seq always moves.
      const stamp = `${r.updatedAt}#${r.events.at(-1)?.seq ?? 0}`;
      const kept = this.held.get(r.id);
      if (kept && kept.stamp === stamp) { next.set(r.id, kept); continue; }
      const fact = factOf(r, config.evidenceCheckCommands);
      next.set(r.id, { stamp, value: fact && { fact, own: ownOf(r, config.trialWorkLeftPhrases, config.trialQuoteChars) } });
    }
    this.held = next;
    return [...next.values()].flatMap((e) => (e.value ? [e.value] : []));
  }
}

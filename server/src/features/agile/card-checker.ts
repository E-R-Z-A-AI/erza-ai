import type { CardChecker, GateChecker } from '../../../../contracts/agile.ts';
import type { SessionRecord } from '../../../../contracts/sessions.ts';

export interface CardCheckerDeps {
  session: (sessionId: string) => SessionRecord | undefined;
  verdict: (c: { doneWhen: string; output: string; projectId: string; profileId: string; signal: AbortSignal }) => Promise<GateChecker>;
}

// The checker sees the requirement line and the session's final report only.
export function cardChecker({ session, verdict }: CardCheckerDeps): CardChecker {
  return {
    async check({ sessionId, doneWhen, signal }) {
      const record = session(sessionId);
      if (!record) return { result: 'unchecked', reason: 'the session is no longer on record.', costUsd: null };
      const final = record.events.findLast((e) => e.kind === 'result' && e.turn === record.turn);
      return verdict({ doneWhen, output: final?.kind === 'result' ? final.text ?? '' : '', projectId: record.projectId, profileId: record.profileId ?? '', signal });
    },
  };
}

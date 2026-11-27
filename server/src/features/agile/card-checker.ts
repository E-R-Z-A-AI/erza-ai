import type { CardChecker, GateChecker } from '../../../../contracts/agile.ts';
import type { SessionRecord } from '../../../../contracts/sessions.ts';

export interface CardCheckerDeps {
  session: (sessionId: string) => SessionRecord | undefined;
  verdict: (c: { doneWhen: string; output: string; projectId: string; profileId: string; signal: AbortSignal }) => Promise<GateChecker>;
}

const finalText = (r: SessionRecord): string => {
  const final = r.events.findLast((e) => e.kind === 'result' && e.turn === r.turn);
  return final?.kind === 'result' ? final.text ?? '' : '';
};

// The checker sees the requirement line and the final reports of all the card's sessions, so a reviewer's note does not hide the build.
export function cardChecker({ session, verdict }: CardCheckerDeps): CardChecker {
  return {
    async check({ sessionIds, doneWhen, signal }) {
      const records = sessionIds.flatMap((id) => session(id) ?? []);
      const last = records.at(-1);
      if (!last) return { result: 'unchecked', reason: 'the session is no longer on record.', costUsd: null };
      return verdict({ doneWhen, output: records.map(finalText).filter(Boolean).join(`

`), projectId: last.projectId, profileId: last.profileId ?? '', signal });
    },
  };
}

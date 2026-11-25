import type { WhyRefused } from '../../../../contracts/api.ts';
import { CopyButton } from '../../shared/CopyButton.tsx';
import { Notice } from '../../shared/ui.tsx';
import { Change, LINK } from './Change.tsx';
import { DECIDER_TITLE, FLOOR_FIX } from './copy.ts';

export function WhyPanel({ why, projectId }: { why: WhyRefused; projectId: string }) {
  const { ref } = why;
  const plain = ref.layer === 'timeout' || ref.layer === 'error';
  return (
    <section aria-label="Why this was refused" className="space-y-2 rounded-panel border border-live bg-live/5 px-4 py-3">
      <p className="text-body"><span className="font-semibold">{DECIDER_TITLE[ref.layer]}</span>{why.known ? `: ${why.rule}` : `. ${why.rule}.`}</p>
      {ref.layer === 'floor' && <p className="text-note">{FLOOR_FIX} Nothing here can change that.</p>}
      {plain && (
        <p className="flex flex-wrap items-center gap-2 text-note">
          {ref.layer === 'timeout' ? 'Nobody answered in time, so it was refused. Ask the agent again in the conversation.' : 'A check could not finish, so the request was refused rather than allowed.'}
          <a href={`#/sessions/${encodeURIComponent(projectId)}`} className={LINK}>Ask again</a>
          <CopyButton text={`${DECIDER_TITLE[ref.layer]}: ${ref.fact}`} label="Copy details" />
        </p>
      )}
      {why.smallestChange && <Change change={why.smallestChange} />}
      {!why.smallestChange && !plain && ref.layer !== 'floor' && <Notice tone="neutral" title="Nothing to change">No setting would turn this refusal into an allow.</Notice>}
    </section>
  );
}

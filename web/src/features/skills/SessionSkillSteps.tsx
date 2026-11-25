import { CircleCheck, CircleDashed, CircleHelp, CircleSlash, type LucideIcon } from 'lucide-react';
import { skillOpenedAt, type CapabilityRef, type SessionEvent, type SessionSkillSet } from '../../../../contracts/api.ts';
import { Bidi, cx } from '../../shared/ui.tsx';

type Seen = 'opened' | 'skipped' | 'waiting' | 'unknown';
const LOOK: Record<Seen, { icon: LucideIcon; word: string; tone: string }> = {
  opened: { icon: CircleCheck, word: 'Opened', tone: 'text-ok' },
  skipped: { icon: CircleSlash, word: 'Skipped', tone: 'text-warn' },
  waiting: { icon: CircleDashed, word: 'Not opened yet', tone: 'text-muted' },
  unknown: { icon: CircleHelp, word: 'Not known', tone: 'text-muted' },
};

// Each step of a set and whether the agent opened its skill, read from the session's own tool calls.
export function SessionSkillSteps({ set, skills, events, active }: { set: SessionSkillSet; skills: CapabilityRef[]; events: SessionEvent[]; active: boolean }) {
  const rows = set.steps.map((step) => {
    const path = skills.find((s) => s.id === step.id)?.path;
    const at = path ? skillOpenedAt(events, path) : null;
    const seen: Seen = !path ? 'unknown' : at ? 'opened' : active ? 'waiting' : 'skipped';
    return { step, seen, seq: at?.seq ?? null };
  });
  const opened = rows.filter((r) => r.seq !== null);
  const outOfOrder = opened.some((r, i) => i > 0 && r.seq! < opened[i - 1].seq!);
  const skipped = rows.filter((r) => r.seen === 'skipped').length;
  return (
    <div className="space-y-1.5">
      <p className="text-meta text-muted">
        {set.name ? <>Given as the saved set <Bidi className="text-ink">{set.name}</Bidi>, in this order.</> : 'Given as steps, in this order.'}
        {skipped > 0 && ` ${skipped === 1 ? 'One step was' : `${skipped} steps were`} skipped: the agent never opened ${skipped === 1 ? 'its skill' : 'their skills'}.`}
        {outOfOrder && ' The agent opened them in a different order.'}
      </p>
      <ol aria-label="Steps" className="space-y-1.5">
        {rows.map(({ step, seen }, i) => {
          const look = LOOK[seen];
          return (
            <li key={step.id} className="flex items-start gap-2">
              <span aria-hidden className="display w-4 shrink-0 text-end text-body text-faint">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <Bidi className="block text-body font-medium">{step.name}</Bidi>
                <span className={cx('inline-flex items-center gap-1 text-meta', look.tone)}><look.icon aria-hidden className="size-3.5" />{look.word}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

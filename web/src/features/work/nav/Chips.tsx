import { Bidi, cx } from '../../../shared/ui.tsx';
import { workHref } from './routes.ts';

const CHIP = 'inline-flex max-w-full items-center rounded-full bg-bubble-hi px-2 py-0.5 text-caption font-medium text-muted hover:text-ink';

export function BigJobChip({ projectId, job }: { projectId: string; job: { id: string; title: string } }) {
  return <a href={workHref(projectId, 'jobs', job.id)} aria-label={`Part of ${job.title}`} className={cx(CHIP, 'truncate')}><Bidi>{job.title}</Bidi></a>;
}

export function RoundChip({ projectId, round }: { projectId: string; round: { id: string; name: string } }) {
  return <a href={workHref(projectId, 'rounds', round.id)} aria-label={`In round ${round.name}`} className={cx(CHIP, 'truncate')}>Round: <Bidi className="ms-1">{round.name}</Bidi></a>;
}

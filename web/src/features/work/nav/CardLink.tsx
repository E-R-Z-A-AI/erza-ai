import { Bidi } from '../../../shared/ui.tsx';
import { workHref } from './routes.ts';

export function CardLink({ projectId, prefix, card }: { projectId: string; prefix: string; card: { id: string; number: number; title: string } }) {
  return (
    <a href={workHref(projectId, 'card', card.id)} className="min-w-0 break-words text-ink hover:underline">
      <span className="font-mono text-meta text-faint">{prefix}-{card.number}</span> <Bidi>{card.title}</Bidi>
    </a>
  );
}

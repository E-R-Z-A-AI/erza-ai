import type { DigestSection as Section } from '../../../../../contracts/rituals.ts';
import { Bidi } from '../../../shared/ui.tsx';
import { workHref } from '../nav/index.ts';
import { SECTION_TITLE } from './todayWords.ts';

const TONE = { neutral: 'text-ink', warn: 'text-warn', bad: 'text-bad' } as const;

export function DigestSection({ projectId, section }: { projectId: string; section: Section }) {
  const title = SECTION_TITLE[section.title];
  return (
    <section aria-label={title} className="space-y-1">
      <h2 className="text-body font-semibold">{title}</h2>
      <ul className="divide-y divide-rule surface rounded-panel">
        {section.lines.map((l, i) => (
          <li key={i} className={`px-4 py-2.5 text-body ${TONE[l.tone]}`}>
            {l.cardId ? <a href={workHref(projectId, 'card', l.cardId)} className="text-ink hover:underline"><Bidi>{l.text}</Bidi></a> : <Bidi>{l.text}</Bidi>}
          </li>
        ))}
      </ul>
    </section>
  );
}

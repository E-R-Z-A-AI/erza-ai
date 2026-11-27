import { Lock, ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LayerView, PermissionLayer, ProjectListItem } from '../../../../contracts/api.ts';
import { Button, cx } from '../../shared/ui.tsx';
import { PolicyEditors, RuleEditors } from '../sessions/index.ts';
import { LINK } from './Change.tsx';
import { LAYER_TITLE } from './copy.ts';

interface Props { view: LayerView; project: ProjectListItem; onChanged: () => void; decided: boolean; mark: string | null; open: boolean; hidden: boolean }

const WORDS: Record<PermissionLayer, { link?: [string, (id: string) => string] }> = {
  floor: {},
  dataGuard: { link: ['Change in Settings', () => '#/settings'] },
  persona: { link: ['Change on the persona', () => '#/personas'] },
  teamScope: { link: ['Open Workflows', () => '#/workflows'] },
  policy: {},
  rule: {},
};

export function LayerCard({ view, project, onChanged, decided, mark, open, hidden }: Props) {
  const [editing, setEditing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const marked = useRef<HTMLLIElement>(null);
  const words = WORDS[view.layer];
  const embedded = view.layer === 'policy' || view.layer === 'rule';
  const id = `layer-${view.layer}`;

  useEffect(() => {
    if (!decided) return;
    setEditing(false);
    (marked.current ?? heading.current)?.focus();
    (marked.current ?? heading.current)?.scrollIntoView({ block: 'center' });
  }, [decided, mark]);
  useEffect(() => { if (open) setEditing(true); }, [open]);

  return (
    <li hidden={hidden}>
      <section id={id} aria-labelledby={`${id}-h`} className={cx('rounded-panel border bg-paper px-4 py-3', decided ? 'border-live ring-2 ring-live/40' : 'border-rule')}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span aria-hidden className="grid size-6 place-items-center rounded-full bg-sunk text-meta font-semibold tabular-nums">{view.order}</span>
          <h2 id={`${id}-h`} ref={heading} tabIndex={-1} className="text-item font-semibold outline-none">{LAYER_TITLE[view.layer]}</h2>
          {!view.editable && view.layer === 'floor' && <span className="inline-flex items-center gap-1 rounded-full bg-sunk px-2 py-0.5 text-meta"><Lock aria-hidden className="size-3.5" />Locked</span>}
          {view.risk && <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2 py-0.5 text-meta text-warn"><ShieldAlert aria-hidden className="size-3.5" />Looser than default</span>}
          {decided && <span className="rounded-full bg-live px-2 py-0.5 text-meta font-medium text-paper">This layer decided</span>}
        </div>
        <p className="mt-1 text-note text-muted">{view.summary}</p>
        <ul className="mt-2 space-y-1 text-note">
          {view.items.map((item, i) => {
            const here = mark !== null && item.key === mark && decided;
            const body: ReactNode = <>{item.text}{item.loose && <span className="text-warn"> · looser than default</span>}{here && <strong className="ps-2 text-live">Refused here</strong>}</>;
            return (
              <li key={`${item.key ?? i}`} ref={here ? marked : undefined} tabIndex={here ? -1 : undefined} aria-current={here ? 'true' : undefined} className={cx('rounded-box px-2 py-1 outline-none', here && 'bg-live/10 ring-1 ring-live')}>
                {body}
              </li>
            );
          })}
        </ul>
        {words.link && <a href={words.link[1](project.id)} className={LINK}>{words.link[0]}</a>}
        {embedded && (
          <div className="mt-2">
            <Button aria-expanded={editing} aria-controls={`${id}-edit`} className="min-h-[44px]" onClick={() => setEditing((v) => !v)}>{editing ? 'Close' : 'Change'}</Button>
            {editing && <div id={`${id}-edit`} className="mt-2 border-t border-rule pt-2">{view.layer === 'policy' ? <PolicyEditors project={project} onChanged={onChanged} /> : <RuleEditors project={project} onChanged={onChanged} />}</div>}
          </div>
        )}
      </section>
    </li>
  );
}

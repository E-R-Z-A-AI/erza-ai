import type { ReactNode } from 'react';
import { useState } from 'react';
import type { ProjectListItem } from '../../../../../contracts/api.ts';
import { settings } from '../../../shared/settings.ts';
import { Button, Notice, Skeleton } from '../../../shared/ui.tsx';
import { iterationsApi } from '../iterationsApi.ts';
import { WorkPage, workHref } from '../nav/index.ts';
import { useWorkCards } from '../useWorkCards.ts';
import { RoundRow } from './RoundRow.tsx';
import { useRounds } from './useRounds.ts';

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="space-y-1"><h2 className="text-body font-semibold">{title}</h2><ul className="divide-y divide-rule surface rounded-panel">{children}</ul></section>;
}

export function RoundsPage({ project }: { project: ProjectListItem }) {
  const rounds = useRounds(project.id);
  const board = useWorkCards(project.id);
  const [older, setOlder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = rounds.items.filter((i) => i.state === 'active' || i.state === 'ended');
  const next = rounds.items.filter((i) => i.state === 'planned');
  const done = rounds.items.filter((i) => i.state === 'closed').sort((a, b) => Date.parse(b.endsAt) - Date.parse(a.endsAt));
  const visible = older ? done : done.slice(0, settings.roundsShown);
  const row = (r: (typeof done)[number]) => <RoundRow key={r.id} projectId={project.id} round={r} cards={board.cards} />;
  const off = async () => { setBusy(true); setError(null); try { await iterationsApi.turn(project.id, false); await rounds.reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return (
    <WorkPage projectId={project.id} page="rounds" title="Rounds" sub="Every round: running, next and finished."
      action={<Button tone="primary" onClick={() => { window.location.hash = workHref(project.id, 'plan'); }}>Plan a round</Button>}>
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      {!rounds.loaded && <Skeleton rows={3} shape="rows" />}
      {rounds.loaded && rounds.items.length === 0 && <p className="text-body text-muted">No rounds yet. A round is a week or so of work with a goal, and a limit on reviews and money.</p>}
      {running.length > 0 && <Group title="Running">{running.map(row)}</Group>}
      {next.length > 0 && <Group title="Next">{next.map(row)}</Group>}
      {done.length > 0 && (
        <Group title="Finished">
          {visible.map(row)}
          {done.length > visible.length && <li className="px-4 py-2"><Button tone="quiet" onClick={() => setOlder(true)}>Show older ({done.length - visible.length})</Button></li>}
        </Group>
      )}
      {rounds.on && <Button tone="quiet" busy={busy} onClick={() => void off()}>Turn rounds off</Button>}
    </WorkPage>
  );
}

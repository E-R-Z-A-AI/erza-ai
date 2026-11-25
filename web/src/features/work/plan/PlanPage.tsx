import type { ProjectListItem } from '../../../../../contracts/api.ts';
import type { IterationPlan } from '../../../../../contracts/iterations.ts';
import { useResource } from '../../../shared/useResource.ts';
import { planPath } from '../iterationsApi.ts';
import { useCardCosts, useWorkLinks, WorkPage } from '../nav/index.ts';
import { prefixOf } from '../prefix.ts';
import { useRounds } from '../rounds/index.ts';
import { useWorkCards } from '../useWorkCards.ts';
import { NewRound } from './NewRound.tsx';
import { NextRound } from './NextRound.tsx';
import { NotPlanned } from './NotPlanned.tsx';
import { WhatFits } from './WhatFits.tsx';

export function PlanPage({ project }: { project: ProjectListItem }) {
  const rounds = useRounds(project.id);
  const board = useWorkCards(project.id);
  const costs = useCardCosts(project.id);
  const links = useWorkLinks(project.id);
  const next = rounds.items.find((i) => i.state === 'planned') ?? null;
  const plan = useResource<IterationPlan>(next ? planPath(project.id, next.id) : null);
  const p = next && plan.data?.iteration.id === next.id ? plan.data : null;
  const changed = async () => { await Promise.all([rounds.reload(), plan.reload()]); };
  const prefix = prefixOf(project.name);
  const empty = board.loaded && board.cards.filter((c) => c.kind === 'card').length === 0;
  return (
    <WorkPage projectId={project.id} page="plan" title="Plan" sub="Choose what goes into the next round.">
      {empty && <p className="text-body text-muted">Nothing to plan yet. Add cards on the Board, then choose here what goes into a round.</p>}
      {!empty && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-8">
            {next ? <NextRound key={`${next.id}-${next.version}`} projectId={project.id} prefix={prefix} round={next} plan={p} cards={board.cards} costs={costs} changed={changed} /> : <NewRound projectId={project.id} on={rounds.on} made={rounds.reload} />}
            <NotPlanned projectId={project.id} prefix={prefix} cards={board.cards} rounds={rounds.items} next={next} costs={costs} links={links} changed={changed} />
          </div>
          {p && <WhatFits key={p.iteration.version} projectId={project.id} plan={p} changed={changed} />}
        </div>
      )}
    </WorkPage>
  );
}

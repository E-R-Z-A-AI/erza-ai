import type { ProjectListItem } from '../../../../contracts/api.ts';
import { SampleProject } from '../sample/index.ts';
import { BoardPage } from './BoardPage.tsx';
import { BigJobPage } from './jobs/BigJobPage.tsx';
import { BigJobsPage } from './jobs/BigJobsPage.tsx';
import { parseWorkPath } from './nav/index.ts';
import { PlanPage } from './plan/PlanPage.tsx';
import { ReportsPage } from './reports/ReportsPage.tsx';
import { FinishRoundPage } from './rounds/FinishRoundPage.tsx';
import { RoundPage } from './rounds/RoundPage.tsx';
import { RoundsPage } from './rounds/RoundsPage.tsx';
import { TodayPage } from './today/TodayPage.tsx';

type Go = (view: string, projectId?: string | null) => void;

export function WorkView({ project, path = [], onChanged, onGo }: { project: ProjectListItem; path?: string[]; onChanged: () => Promise<void>; onGo: Go }) {
  const route = parseWorkPath(path);
  return (
    <SampleProject.Provider value={!!project.sample}>
      {route.page === 'today' ? <TodayPage project={project} />
        : route.page === 'plan' ? <PlanPage project={project} />
        : route.page === 'rounds' ? (route.id ? (route.finish ? <FinishRoundPage project={project} id={route.id} /> : <RoundPage project={project} id={route.id} />) : <RoundsPage project={project} />)
        : route.page === 'jobs' ? (route.id ? <BigJobPage project={project} id={route.id} /> : <BigJobsPage project={project} />)
        : route.page === 'reports' ? <ReportsPage project={project} />
        : <BoardPage project={project} onChanged={onChanged} onGo={onGo} card={route.card} />}
    </SampleProject.Provider>
  );
}

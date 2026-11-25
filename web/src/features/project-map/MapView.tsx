import { PageHeader } from '../../shared/ui.tsx';
import { ProjectMap } from './ProjectMap.tsx';

export function MapView({ onGo }: { onGo: (view: string, projectId?: string | null) => void }) {
  return (
    <section aria-label="Project map" className="space-y-4">
      <PageHeader title="Map" sub="Your projects grouped by stack, and what really connects them." />
      <ProjectMap onGo={onGo} />
    </section>
  );
}

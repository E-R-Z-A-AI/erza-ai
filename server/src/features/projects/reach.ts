import { isPersonal } from './registry.ts';

export interface Reach { own: string | null; projects: string[] }
interface Reachable { id: string; personal?: true }

// A project reaches itself; the personal space reaches every listed project the person did not hold back.
export function reachOf(project: Reachable | undefined, listed: () => Reachable[], withheld: (id: string) => boolean): Reach {
  if (!project) throw new Error('Unknown project.');
  if (!isPersonal(project)) return { own: project.id, projects: [project.id] };
  return { own: null, projects: listed().filter((p) => !isPersonal(p) && !withheld(p.id)).map((p) => p.id) };
}

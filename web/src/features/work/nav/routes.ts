export type WorkRoute =
  | { page: 'board'; card: string | null }
  | { page: 'today' }
  | { page: 'plan' }
  | { page: 'rounds'; id: string | null; finish: boolean }
  | { page: 'jobs'; id: string | null }
  | { page: 'reports' };

export function parseWorkPath(path: readonly string[]): WorkRoute {
  const [head, id, tail] = path;
  if (head === 'card' && id) return { page: 'board', card: id };
  if (head === 'today' || head === 'plan' || head === 'reports') return { page: head };
  if (head === 'rounds') return { page: 'rounds', id: id || null, finish: !!id && tail === 'finish' };
  if (head === 'jobs') return { page: 'jobs', id: id || null };
  return { page: 'board', card: null };
}

export const workHref = (projectId: string, ...parts: string[]): string => `#/work/${encodeURIComponent(projectId)}${parts.map((p) => `/${encodeURIComponent(p)}`).join('')}`;

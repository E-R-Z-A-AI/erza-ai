import type { BoardCard } from '../../contracts/board.ts';
import type { ProviderAdapter } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, type TestApp } from './app.ts';
import { tempDir } from './fixture.ts';

export interface BoardWorld {
  app: TestApp;
  projectId: string;
  base: string;
  call: <T = Record<string, unknown>>(path: string, method?: string, body?: unknown) => Promise<{ status: number; body: T }>;
  add: (title: string, extra?: Record<string, unknown>) => Promise<BoardCard>;
  close: () => Promise<void>;
}

export function boardWorld(env: Record<string, string> = {}, dataDir?: string, folder?: string, providers?: ProviderAdapter[]): BoardWorld {
  const app = makeApp(env, providers, dataDir);
  const projectId = app.registry.add(folder ?? tempDir('board-project')).id;
  const base = `/api/projects/${projectId}/board`;
  const call: BoardWorld['call'] = (path, method = 'GET', body) => app.json(path.startsWith('/api') ? path : `${base}${path}`, { method, body });
  const add: BoardWorld['add'] = async (title, extra = {}) => (await call<{ card: BoardCard }>('/cards', 'POST', { title, ...extra })).body.card;
  return { app, projectId, base, call, add, close: () => app.services.databases.close() };
}

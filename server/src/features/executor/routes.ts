import { Hono } from 'hono';
import { HttpError, readBody } from '../../shared/http.ts';
import type { ActionInput, Executor } from './service.ts';

const text = (body: Record<string, unknown>, name: string, allowEmpty = false): string => {
  const v = body[name];
  if (typeof v !== 'string' || (!allowEmpty && !v.trim())) throw new HttpError(`${name} must be ${allowEmpty ? 'text' : 'non-empty text'}.`);
  return v;
};

function cwdOf(body: Record<string, unknown>): { cwd?: string } {
  if (body.cwd === undefined) return {};
  return { cwd: text(body, 'cwd') };
}

// What ERZA's executor MCP server calls for one unattended session. Each call is checked, run in the session's worktree and receipted.
export function executorRoutes(executor: Executor): Hono {
  const app = new Hono();
  const route = (name: string, build: (body: Record<string, unknown>) => ActionInput) => app.post(`/api/executor/:sessionId/${name}`, async (c) => c.json(await executor.act(c.req.param('sessionId'), build(await readBody(c)))));

  route('run', (b) => ({ kind: 'command', command: text(b, 'command'), ...cwdOf(b) }));
  route('write', (b) => ({ kind: 'write', path: text(b, 'path'), content: text(b, 'content', true), ...cwdOf(b) }));
  route('edit', (b) => ({ kind: 'edit', path: text(b, 'path'), search: text(b, 'search'), replace: text(b, 'replace', true), ...cwdOf(b) }));
  return app;
}

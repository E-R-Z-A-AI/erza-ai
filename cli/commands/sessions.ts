import fs from 'node:fs';
import { isActiveSession, type HealthResponse, type SessionRecord, type SessionResponse, type SessionsResponse } from '../../contracts/api.ts';
import { CliError, EXIT, enc } from '../api.ts';
import { need, UsageError, type Command, type Ctx } from '../context.ts';
import { resolveProject } from '../refs.ts';

const exitFor = (status: string): number => (status === 'completed' ? EXIT.ok : status === 'cancelled' ? EXIT.sessionCancelled : EXIT.sessionFailed);

function finalText(record: SessionRecord): string {
  const events = record.events;
  const result = events.findLast((e) => e.kind === 'result');
  if (result?.kind === 'result' && result.text) return result.text;
  const error = events.findLast((e) => e.kind === 'error');
  if (error?.kind === 'error') return error.message;
  const text = events.findLast((e) => e.kind === 'text');
  return text?.kind === 'text' ? text.text : '';
}

export const describe = (r: Omit<SessionRecord, 'events'>) => `${r.id}  ${r.status}  ${r.provider}/${r.mode}  ${r.projectName}  ${r.title}`;

export function promptOf({ opts }: Ctx): string {
  if ((opts.prompt === undefined) === (opts['prompt-file'] === undefined)) throw new UsageError('Give exactly one of --prompt <text> or --prompt-file <file>.');
  if (opts.prompt !== undefined) return opts.prompt;
  try { return fs.readFileSync(opts['prompt-file']!, 'utf8'); } catch { throw new CliError(`Cannot read the prompt file ${opts['prompt-file']}.`); }
}

export async function wait(ctx: Ctx, id: string): Promise<number> {
  let warned = false;
  for (;;) {
    const data = await ctx.api.get<SessionResponse>(`/api/sessions/${enc(id)}`);
    const { session } = data;
    if (!isActiveSession(session.status)) {
      ctx.emit(data, `${describe(session)}\n\n${finalText(session)}`);
      return exitFor(session.status);
    }
    if (session.status === 'awaiting-approval' && !warned) {
      warned = true;
      console.error('Waiting for an approval. Decide it in the app; an undecided one is denied when it times out.');
    }
    await new Promise((resolve) => setTimeout(resolve, ctx.api.pollMs));
  }
}

export const sessions: Command = async (ctx) => {
  const { api, opts, emit } = ctx;
  switch (ctx.args[0]) {
    case 'start': {
      const project = await resolveProject(api, opts.project);
      const prompt = promptOf(ctx);
      const provider = opts.provider ?? (await api.get<HealthResponse>('/api/health')).providers[0]?.id;
      const data = await api.post<{ session: SessionRecord }>('/api/sessions', { projectId: project.id, provider, prompt, ...(opts.mode ? { mode: opts.mode } : {}) });
      if (opts.wait) return wait(ctx, data.session.id);
      emit(data, describe(data.session));
      return 0;
    }
    case 'list': {
      const project = opts.project ? await resolveProject(api, opts.project) : null;
      const data = await api.get<SessionsResponse>(`/api/sessions${project ? `?projectId=${enc(project.id)}` : ''}`);
      emit(data, data.sessions.map(describe).join('\n') || 'No sessions.');
      return 0;
    }
    case 'show': {
      const data = await api.get<SessionResponse>(`/api/sessions/${enc(need(ctx, 1, 'session id'))}`);
      emit(data, `${describe(data.session)}\n\n${finalText(data.session)}`);
      return 0;
    }
    case 'cancel': {
      const data = await api.post<{ cancelled: boolean }>(`/api/sessions/${enc(need(ctx, 1, 'session id'))}/cancel`);
      emit(data, data.cancelled ? 'Cancelling.' : 'That session is not running.');
      return 0;
    }
    default: throw new UsageError('sessions: use start, list, show <id> or cancel <id>.');
  }
};

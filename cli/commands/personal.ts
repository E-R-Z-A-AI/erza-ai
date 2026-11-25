import type { HealthResponse, PersonalResponse, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { CliError, enc } from '../api.ts';
import type { Command } from '../context.ts';
import { describe, promptOf, wait } from './sessions.ts';

// A conversation in the personal space, over the same routes as the app; with an id, the next turn of one of its own.
export const personal: Command = async (ctx) => {
  const { api, opts, emit, args } = ctx;
  const prompt = promptOf(ctx);
  const { project } = await api.post<PersonalResponse>('/api/personal');
  let session: SessionRecord;
  if (args[0]) {
    const known = (await api.get<SessionResponse>(`/api/sessions/${enc(args[0])}`)).session;
    if (known.projectId !== project.id) throw new CliError(`${args[0]} is a conversation of ${known.projectName}, not of the personal space. Continue it with the app.`);
    session = (await api.post<{ session: SessionRecord }>(`/api/sessions/${enc(args[0])}/continue`, { prompt })).session;
  } else {
    const provider = opts.provider ?? (await api.get<HealthResponse>('/api/health')).providers[0]?.id;
    session = (await api.post<{ session: SessionRecord }>('/api/sessions', { projectId: project.id, provider, prompt, ...(opts.mode ? { mode: opts.mode } : {}) })).session;
  }
  if (opts.wait) return wait(ctx, session.id);
  emit({ session }, describe(session));
  return 0;
};

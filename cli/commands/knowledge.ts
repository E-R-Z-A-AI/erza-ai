import type { KnowledgeSearchResponse } from '../../contracts/api.ts';
import { enc } from '../api.ts';
import { need, UsageError, type Command } from '../context.ts';
import { resolveProject } from '../refs.ts';

export const knowledge: Command = async (ctx) => {
  if (ctx.args[0] !== 'search') throw new UsageError('knowledge: use search <text> --project <p>.');
  const project = await resolveProject(ctx.api, ctx.opts.project);
  const data = await ctx.api.get<KnowledgeSearchResponse>(`/api/projects/${enc(project.id)}/knowledge/search?q=${enc(need(ctx, 1, 'search text'))}`);
  const found = data.hits.map((h) => `${h.path}${h.location ? ` (${h.location})` : ''}\n  ${h.snippet}`).join('\n') || 'No matches.';
  const pending = data.meaningPending && `Still reading this project by meaning — ${data.meaningPending.done} of ${data.meaningPending.total} done. Try again in a moment.`;
  ctx.emit(data, pending ? `${found}\n${pending}` : found);
  return 0;
};

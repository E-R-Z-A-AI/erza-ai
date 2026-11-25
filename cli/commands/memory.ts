import { MEMORY_KINDS, type MemoryResponse } from '../../contracts/api.ts';
import { CliError } from '../api.ts';
import { need, UsageError, type Command } from '../context.ts';
import { resolveProject } from '../refs.ts';

const SAID = {
  proposed: (to: string) => `Proposed${to}. Accept it in ERZA, on the Memory screen, and agents will read it.`,
  known: () => 'ERZA already remembers that, or it is already waiting for you in the app.',
  'turned-down': () => 'Not proposed: it looks like a secret or an instruction to an agent, or you turned it down before.',
  paused: () => 'Memory is paused, so nothing was proposed.',
};

export const memory: Command = async (ctx) => {
  const { api, opts, emit } = ctx;
  if (ctx.args[0] === 'show') {
    const data = await api.get<MemoryResponse>('/api/memory');
    const entries = data.entries.map((e) => `${e.id}  [${e.kind}${e.projectId ? `, ${e.projectId}` : ''}]  ${e.text}`);
    emit(data, [data.identity ? `Profile:\n${data.identity}\n` : 'No profile.', ...(entries.length ? entries : ['No entries.'])].join('\n'));
    return 0;
  }
  if (ctx.args[0] === 'remember') {
    const text = need(ctx, 1, 'text to remember');
    if (opts.kind && !(MEMORY_KINDS as readonly string[]).includes(opts.kind)) throw new CliError(`--kind must be one of ${MEMORY_KINDS.join(', ')}.`);
    const project = opts.project ? await resolveProject(api, opts.project) : null;
    const data = await api.post<{ result: 'proposed' | 'known' | 'turned-down' | 'paused' }>('/api/memory/proposed', { text, ...(opts.kind ? { kind: opts.kind } : {}), ...(project ? { projectId: project.id } : {}) });
    emit(data, SAID[data.result](project ? ` for ${project.name}` : ''));
    return 0;
  }
  throw new UsageError('memory: use show or remember <text> [--kind fact|decision|preference] [--project <p>].');
};

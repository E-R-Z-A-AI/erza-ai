import type { Project, ProjectsResponse } from '../../contracts/api.ts';
import { need, UsageError, type Command } from '../context.ts';

const line = (p: Project) => `${p.id}  ${p.name}  [${p.kind}]  ${p.path}`;

export const projects: Command = async (ctx) => {
  const { api, opts, emit } = ctx;
  switch (ctx.args[0]) {
    case 'list': {
      const data = await api.get<ProjectsResponse>('/api/projects');
      emit(data, data.projects.map(line).join('\n') || 'No projects registered.');
      return 0;
    }
    case 'add': {
      const data = await api.post<{ project: Project }>('/api/projects', { path: need(ctx, 1, 'folder path') });
      emit(data, `Registered ${line(data.project)}`);
      return 0;
    }
    case 'create': {
      const data = await api.post<{ project: Project }>('/api/projects', { name: need(ctx, 1, 'project name'), ...(opts.home ? { home: opts.home } : {}) });
      emit(data, `Created ${line(data.project)}`);
      return 0;
    }
    default: throw new UsageError('projects: use list, add <path> or create <name> [--home <dir>].');
  }
};

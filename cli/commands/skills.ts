import type { ProjectSkillsResponse, SkillResponse, SkillsResponse } from '../../contracts/api.ts';
import { enc } from '../api.ts';
import { need, UsageError, type Command } from '../context.ts';
import { resolveProject, resolveSkill } from '../refs.ts';

export const skills: Command = async (ctx) => {
  const { api, opts, emit } = ctx;
  const sub = ctx.args[0];
  if (sub === 'search') {
    const data = await api.get<SkillsResponse>(`/api/skills?q=${enc(need(ctx, 1, 'search text'))}`);
    emit(data, data.skills.map((s) => `${s.id}  ${s.name}  [${s.scope}]  ${s.description}`).join('\n') || 'No skills match.');
    return 0;
  }
  if (sub === 'show') {
    const found = await resolveSkill(api, need(ctx, 1, 'skill'));
    const data = await api.get<SkillResponse>(`/api/skills/${enc(found.id)}`);
    emit(data, `${data.skill.name}  [${data.skill.scope}]\n${data.skill.path}\n\n${data.skill.description}`);
    return 0;
  }
  if (sub === 'enable' || sub === 'disable') {
    const project = await resolveProject(api, opts.project);
    const found = await resolveSkill(api, need(ctx, 1, 'skill'));
    const data = await api.put<ProjectSkillsResponse>(`/api/projects/${enc(project.id)}/skills/${enc(found.id)}`, { enabled: sub === 'enable' });
    emit(data, `${found.name} ${sub === 'enable' ? 'enabled' : 'disabled'} for ${project.name}. Enabled now: ${data.skills.map((s) => s.name).join(', ') || 'none'}`);
    return 0;
  }
  throw new UsageError('skills: use search <text>, show <skill>, enable|disable <skill> --project <p>.');
};

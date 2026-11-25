import type { SchedulesResponse, ScheduleView } from '../../contracts/api.ts';
import { enc } from '../api.ts';
import { need, UsageError, type Command } from '../context.ts';

const cadence = (s: ScheduleView) => (s.cadence.kind === 'daily' ? `daily ${s.cadence.at}` : s.cadence.kind === 'monthly' ? `monthly day ${s.cadence.day} ${s.cadence.at}` : s.cadence.kind === 'minutes' ? `every ${s.cadence.every}m` : s.cadence.kind === 'cron' ? `cron ${s.cadence.expr}` : `every ${s.cadence.hours}h`);

export const schedules: Command = async (ctx) => {
  const { api, emit } = ctx;
  if (ctx.args[0] === 'list') {
    const data = await api.get<SchedulesResponse>('/api/schedules');
    emit(data, data.schedules.map((s) => `${s.id}  ${s.title}  ${cadence(s)}  ${s.enabled ? `next ${s.nextDue ?? '-'}` : 'off'}`).join('\n') || 'No schedules.');
    return 0;
  }
  if (ctx.args[0] === 'run') {
    const data = await api.post<SchedulesResponse>(`/api/schedules/${enc(need(ctx, 1, 'schedule id'))}/run`);
    emit(data, 'Started. Follow it with: erza sessions list');
    return 0;
  }
  throw new UsageError('schedules: use list or run <id>.');
};

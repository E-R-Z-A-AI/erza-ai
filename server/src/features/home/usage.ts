import { addUsage, emptyUsage, type HomeResponse, type ResultEvent, type SessionRecord, type UsageTotals } from '../../../../contracts/api.ts';

import { DAY_MS } from '../../shared/time.ts';

export function homeUsage(records: SessionRecord[], days: number, now: Date = new Date()): HomeResponse['usage'] {
  const projects = new Map<string, UsageTotals & { projectId: string; projectName: string }>();
  const byDay = new Map<string, UsageTotals & { day: string }>();
  const since = now.getTime() - days * DAY_MS;
  for (const record of records) {
    for (const event of record.events) {
      if (event.kind !== 'result') continue;
      const result: ResultEvent = event;
      let project = projects.get(record.projectId);
      if (!project) projects.set(record.projectId, project = { ...emptyUsage(), projectId: record.projectId, projectName: record.projectName });
      addUsage(project, record.provider, result);
      if (Date.parse(result.at) < since) continue;
      const day = result.at.slice(0, 10);
      let bucket = byDay.get(day);
      if (!bucket) byDay.set(day, bucket = { ...emptyUsage(), day });
      addUsage(bucket, record.provider, result);
    }
  }
  return { byProject: [...projects.values()], byDay: [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day)) };
}

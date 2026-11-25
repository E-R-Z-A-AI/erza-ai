import type { TestApp } from './app.ts';

// The person at this computer turns webhooks or minute schedules on for a project; the personal space when none is named.
export async function optInTriggers(app: TestApp, projectId = app.registry.personal().id, triggers: { webhooks?: boolean; minuteSchedules?: boolean; changes?: boolean } = { webhooks: true }): Promise<string> {
  const r = await app.json(`/api/projects/${projectId}`, { method: 'PATCH', body: { triggers, confirmDangerous: true } });
  if (r.status !== 200) throw new Error(`opt-in refused: ${JSON.stringify(r.body)}`);
  return projectId;
}

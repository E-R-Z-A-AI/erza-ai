import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import { makeApp } from '../support/app.ts';

describe('a scheduled run', () => {
  it('starts with the same tools and context a chat in the project gets', async () => {
    const app = makeApp({ ACC_ERZA_TOOLS_DEFAULT: '1' });
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Nightly' } })).body.project;
    const record = app.registry.get(project.id)!;
    const descriptor = app.sessions.adapters().find((a) => a.descriptor.capabilities.mcp)?.descriptor ?? null;
    expect(descriptor).not.toBeNull();
    const chat = await app.services.chatExtras.current!(record, descriptor, { prompt: 'check the build' });
    const scheduled = await scheduleEnv(app.services).extras(record, descriptor, { prompt: 'check the build' });
    expect(scheduled.mcp?.map((m) => m.name)).toEqual(chat.mcp?.map((m) => m.name));
    expect(scheduled.mcp?.map((m) => m.name)).toContain('erza-tools');
    expect(scheduled.preamble).toEqual(chat.preamble);
  });
});

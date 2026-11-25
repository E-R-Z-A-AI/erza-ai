import { describe, expect, it } from 'vitest';
import type { AssistantRouteResponse, Project, SessionRecord } from '../../contracts/api.ts';
import { factOf } from '../../server/src/features/trial/facts.ts';
import { sessionExtras } from '../../server/src/session-context.ts';
import { makeApp } from '../support/app.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';
import { ScriptedChat } from '../support/model-fakes.ts';

const runtime = scriptedProvider('claude', async () => {}, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true } });

describe('the tool hint', () => {
  it('goes to a session that has ERZA tools, leaves out a denied tool, and is off when empty', async () => {
    const app = makeApp({ ACC_ERZA_TOOLS_DEFAULT: '1' }, [runtime]);
    const { config, library, connections, memory, registry } = app.services;
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: plainRepo('hint') } })).body.project;
    const told = (c = config, provider: typeof runtime.descriptor | null = runtime.descriptor) => sessionExtras({ config: c, library, connections, memory })(registry.require(p.id), provider);

    expect((await told(config, null)).preamble ?? '').not.toContain('knowledge_search');
    const id = connections.seedBuiltin(p.id, config.erzaToolsAllowed)!;
    registry.setEnabled(p.id, 'enabledMcp', id, true);
    const text = (await told()).preamble!;
    expect(text).toContain('knowledge_search');
    expect(text).toContain('file_outline');

    await app.json(`/api/projects/${p.id}/mcp/${encodeURIComponent(id)}/tools/file_outline`, { method: 'PUT', body: { rule: 'deny' } });
    const denied = (await told()).preamble!;
    expect(denied).toContain('knowledge_search');
    expect(denied).not.toContain('file_outline');

    expect((await told({ ...config, contextToolHint: '' })).preamble ?? '').not.toContain('knowledge_search');
  });
});

describe('trial counting', () => {
  const session = (tools: string[], mcp: string[]): SessionRecord => ({
    id: 's', provider: 'claude', projectId: 'p', projectName: 'P', root: '/r', title: 't', status: 'completed', createdAt: '2026-11-10T10:00:00Z', updatedAt: '2026-11-10T10:05:00Z',
    providerSessionId: 'x', model: null, mode: 'default', turn: 1, droppedEvents: 0,
    capabilities: { context: false, skills: [], mcp: mcp.map((name) => ({ id: name, name })), mcpSkipped: null },
    events: tools.map((name, i) => ({ seq: i + 1, at: '2026-11-10T10:01:00Z', turn: 1, kind: 'tool', phase: 'call', toolId: `t${i}`, name, summary: '' })),
  }) as unknown as SessionRecord;

  it('knows which sessions had the tools, and counts reads beside shell calls', () => {
    const had = factOf(session(['Bash', 'Read', 'Grep'], ['erza-tools']), [])!;
    expect(had).toMatchObject({ hadErza: true, shellCalls: 1, readCalls: 2 });
    expect(factOf(session(['Bash'], []), [])!.hadErza).toBe(false);
    expect(factOf(session(['mcp__erza-tools__knowledge_search'], []), [])!.hadErza).toBe(true);
  });
});

describe('Ask ERZA about a project', () => {
  it('is grounded in the description, goals, open items and card of that project', async () => {
    const chat = new ScriptedChat(JSON.stringify({ reason: 'x', route: 'answer', target: 'none', confidence: 0.9 }), JSON.stringify({ answer: 'A shop.', sources: ['project'] }));
    const app = makeApp({ ACC_ASSISTANT_THRESHOLD: '0.6' });
    app.services.models.chat = () => chat;
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: tempDir('ground'), name: 'Shop' } })).body.project;
    await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { description: 'Refurbished laptops online.', goals: 'Launch in December.' } });
    await app.json(`/api/projects/${p.id}/items`, { method: 'POST', body: { text: 'Write the delivery page' } });
    const r = await app.json<AssistantRouteResponse>('/api/assistant/route', { method: 'POST', body: { text: 'what is this project about', projectId: p.id } });
    expect(r.body.answer?.sources).toEqual(['project']);
    const data = chat.calls[1]!.messages[0]!.content;
    expect(data).toContain('[project] About this project: Refurbished laptops online.');
    expect(data).toContain('Goals: Launch in December.');
    expect(data).toContain('- Write the delivery page');
  });
});

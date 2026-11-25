import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import { PERSONAL_ENV, PROJECT_ID_ENV } from '../../server/src/shared/config.ts';
import { sessionExtras } from '../../server/src/session-context.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { harnessRepo, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const budget = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../budgets/session-weight.json'), 'utf8')) as { limits: Record<string, number> };
const measured: Record<string, number> = {};
const runtime = scriptedProvider('claude', async () => {}, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true } });

const describeProject = async (app: TestApp, id: string) => {
  await app.json(`/api/projects/${id}`, { method: 'PATCH', body: { description: 'An online shop for refurbished laptops, with a catalogue, a cart and card payments.', goals: 'Launch before the holidays; keep the checkout under three steps.' } });
  for (const text of ['Fix the rounding of totals in the cart', 'Add Arabic product names to the catalogue', 'Write the delivery policy page']) await app.json(`/api/projects/${id}/items`, { method: 'POST', body: { text } });
};

const mcpWeight = async (app: TestApp, personal: boolean) => {
  const client = new Client({ name: 'weight', version: '1.0.0' });
  const env = { ACC_HOST: '127.0.0.1', ACC_PORT: '4599', ACC_DATA_DIR: app.config.dataDir, PATH: process.env.PATH ?? '', [PROJECT_ID_ENV]: 'weight', ...(personal ? { [PERSONAL_ENV]: '1' } : {}) };
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [app.config.erzaToolsServer], env, stderr: 'ignore' }));
  try {
    const { tools } = await client.listTools();
    return JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))).length;
  } finally { await client.close(); }
};

describe('what ERZA adds to every session, in characters', () => {
  afterAll(() => {
    console.info(`session weight (characters): ${JSON.stringify(measured)}`);
  });

  it('stays within the recorded limits', async () => {
    const app = makeApp({ ACC_ERZA_TOOLS_DEFAULT: '1' }, [runtime]);
    const { config, library, connections, memory, registry } = app.services;
    const told = (id: string, withTools: boolean) => sessionExtras({ config, library, connections, memory })(registry.require(id), withTools ? runtime.descriptor : null);

    const folder = tempDir('weight-general');
    const general = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: folder, name: 'Weight general' } })).body.project;
    expect(general.kind).toBe('general');
    await describeProject(app, general.id);
    measured['context-general'] = (await told(general.id, false)).preamble!.length;

    const software = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: harnessRepo('weight-software'), name: 'Weight software' } })).body.project;
    await describeProject(app, software.id);
    const id = connections.seedBuiltin(software.id, config.erzaToolsAllowed)!;
    registry.setEnabled(software.id, 'enabledMcp', id, true);
    const given = await told(software.id, true);
    expect(given.mcp?.map((m) => m.name)).toContain('erza-tools');
    expect(given.preamble).toContain('knowledge_search');
    measured['context-software'] = given.preamble!.length;

    measured['mcp-project'] = await mcpWeight(app, false);
    measured['mcp-personal'] = await mcpWeight(app, true);

    const over = Object.entries(budget.limits).filter(([key, limit]) => measured[key] > limit).map(([key, limit]) => `${key}: ${measured[key]} characters, limit ${limit}`);
    expect(over, `ERZA's own text at the start of a session grew past tests/budgets/session-weight.json.\n${over.join('\n')}\nRaise a limit in that file only on purpose, and say why in the commit: these characters are sent, and paid for in tokens, at the start of every session.`).toEqual([]);
    expect(Object.keys(measured).sort()).toEqual(Object.keys(budget.limits).sort());
  }, 120_000);
});

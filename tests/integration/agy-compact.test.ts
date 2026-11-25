import { passEnv } from '../support/pass-env.ts';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, SessionEventBody, SessionResponse } from '../../contracts/api.ts';
import { createAgyProvider } from '../../server/src/features/sessions/providers/agy.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const limits = { outputChars: 4_000, summaryChars: 400 };
const RECORD = 'Goal: ship\nDecision: keep the public API';

function fakeAgy(dir: string, unsafeSecondTurn = false) {
  const log = path.join(dir, 'stdin.ndjson');
  const exe = path.join(dir, 'agy.js');
  fs.writeFileSync(exe, `
const fs = require('node:fs');
let n = 0;
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  fs.appendFileSync(${JSON.stringify(log)}, line + require('node:os').EOL);
  const second = n++ === 1;
  const say = second ? 'noted' : 'compacted';
  if (second && ${unsafeSecondTurn}) console.log(JSON.stringify({ event: 'init', init: { permission_mode: 'always-proceed' } }));
  if (second) {
    const step = (state) => console.log(JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'conv-1', step_index: 7, state, step_type: 'tool', tool_name: 'write_file', tool_info: { name: 'write_file', parameters: { TargetFile: 'edited-by-record-turn.txt' } } } }));
    step('ACTIVE');
    step('DONE');
  }
  console.log(JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'conv-1', step_type: 'agent_response', text_delta: say } }));
  console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: say } }));
});`);
  const settingsFile = path.join(dir, 'settings.json');
  const provider = createAgyProvider({ agentEnv: passEnv, executable: () => exe, model: null, limits, models: async () => ({ models: [], problem: null }), sandbox: false, settingsFile });
  const sent = () => (fs.readFileSync(log, 'utf8').match(/.+/g) ?? []).map((l) => JSON.parse(l).message.content as string);
  return { provider, sent };
}

const ctx = (dir: string, over: Partial<TurnContext>): { ctx: TurnContext; out: SessionEventBody[] } => {
  const out: SessionEventBody[] = [];
  return { out, ctx: { root: dir, prompt: '/compact', mode: 'plan', resume: 'conv-1', mcpServers: [], signal: new AbortController().signal, emit: (e) => out.push(e), requestApproval: async () => ({ allow: false, reason: '' }), ...over } };
};

describe('Compact for Antigravity CLI', () => {
  it('sends /compact, then the fenced record as the second line of the same run, and keeps only the first turn', async () => {
    const dir = tempDir('agy-compact');
    const { provider, sent } = fakeAgy(dir);
    const { ctx: c, out } = ctx(dir, { recordText: () => RECORD });
    await provider.runTurn(c);
    const lines = sent();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('/compact');
    expect(lines[1]).toContain('The conversation was just compacted');
    expect(lines[1]).toContain('Do not use any tool');
    expect(lines[1]).toContain('Decision: keep the public API');
    expect(out.filter((e) => e.kind === 'result')).toHaveLength(1);
    expect(JSON.stringify(out.filter((e) => e.kind === 'text'))).not.toContain('noted');
    expect(out.find((e) => e.kind === 'tool' && e.phase === 'call')).toMatchObject({ name: 'write_file', paths: ['edited-by-record-turn.txt'] });
    expect(out.some((e) => e.kind === 'log' && e.text.includes('told the agent the handoff record again'))).toBe(true);
  });

  it('still stops the run when the record turn reports a mode that approves tools by itself', async () => {
    const dir = tempDir('agy-compact');
    const { provider } = fakeAgy(dir, true);
    const { ctx: c, out } = ctx(dir, { recordText: () => RECORD });
    await provider.runTurn(c);
    expect(out.some((e) => e.kind === 'error' && e.message.includes('always-proceed'))).toBe(true);
  });

  it('sends only /compact when there is no record to tell', async () => {
    const dir = tempDir('agy-compact');
    const { provider, sent } = fakeAgy(dir);
    await provider.runTurn(ctx(dir, {}).ctx);
    expect(sent()).toEqual(['/compact']);
  });

  it('says plainly there is nothing to compact without a conversation id', async () => {
    const dir = tempDir('agy-compact');
    const { provider } = fakeAgy(dir);
    await expect(provider.runTurn(ctx(dir, { resume: null }).ctx)).rejects.toThrow('There is no Antigravity conversation to compact yet.');
  });

  it('is refused with 422 while ACC_HANDOFF_BLOCK_COMPACT is on, and offered otherwise', async () => {
    for (const [env, status] of [[{ ACC_HANDOFF_BLOCK_COMPACT: '1' }, 422], [{}, 202]] as const) {
      const dir = tempDir('agy-compact-app');
      const app = makeApp(env, [fakeAgy(dir).provider]);
      const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `Agy ${status}` } })).body.project;
      const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'agy', prompt: 'first' } })).body.session.id;
      await waitFor(async () => ['completed', 'failed'].includes(app.sessions.get(id)?.status ?? ''));
      const res = await app.json<{ error?: string }>(`/api/sessions/${id}/compact`, { method: 'POST' });
      expect(res.status).toBe(status);
      if (status === 422) expect(res.body.error).toContain('ACC_HANDOFF_BLOCK_COMPACT');
    }
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { EvidenceResponse, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

const SECRET = 'AKIAIOSFODNN7EXAMPLE';

async function sessionThat(run: (ctx: TurnContext) => Promise<void>) {
  const app = makeApp({}, [scriptedProvider('claude', run)], tempDir('evidence'));
  const root = plainRepo('evidence');
  dirs.push(root);
  const project = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project;
  const id = (await app.json<{ session: { id: string } }>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'claude', prompt: 'go' } })).body.session.id;
  return { app, root, id, projectId: project.id, ended: () => waitFor(async () => { const s = (await app.json<SessionResponse>(`/api/sessions/${id}`)).body.session; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(s.status) && s; }) };
}

describe('the evidence of a session', () => {
  it('reads what the session wrote, flags a secret by place only, a watched file and a failed last command', async () => {
    const { app, root, id, ended } = await sessionThat(async (ctx) => {
      fs.writeFileSync(path.join(ctx.root, 'config.ts'), `export const a = 1;\nexport const key = '${SECRET}';\n`);
      fs.writeFileSync(path.join(ctx.root, 'tsconfig.json'), '{}\n');
      fs.writeFileSync(path.join(ctx.root, 'README.md'), '# fixture\nmore\n');
      ctx.emit({ kind: 'tool', phase: 'call', toolId: 'w', name: 'Write', summary: 'config.ts', paths: ['config.ts', 'tsconfig.json', 'README.md'] });
      ctx.emit({ kind: 'tool', phase: 'result', toolId: 'w', name: 'Write', summary: 'config.ts', paths: ['config.ts', 'tsconfig.json', 'README.md'] });
      ctx.emit({ kind: 'tool', phase: 'call', toolId: 'c', name: 'Bash', summary: 'npm test' });
      ctx.emit({ kind: 'tool', phase: 'result', toolId: 'c', name: 'Bash', summary: '', isError: true });
      ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
    });
    await ended();
    const res = await app.json<EvidenceResponse>(`/api/sessions/${id}/evidence`);
    expect(res.status).toBe(200);
    const e = res.body;
    expect(e.repository).toBe(true);
    expect(Object.fromEntries(e.files.map((f) => [f.path, [f.state, f.added, f.removed]]))).toEqual({
      'config.ts': ['untracked', 2, 0], 'tsconfig.json': ['untracked', 1, 0], 'README.md': ['modified', 1, 0],
    });
    expect(e.totals).toEqual({ added: 4, removed: 0 });
    const by = Object.fromEntries(e.checks.map((c) => [c.id, c]));
    expect(by.secrets.verdict).toBe('block');
    expect(by.secrets.reason).toContain('config.ts:2');
    expect(JSON.stringify(e)).not.toContain(SECRET);
    expect(by.config).toMatchObject({ verdict: 'warn' });
    expect(by.config.reason).toContain('tsconfig.json');
    expect(by.commands.verdict).toBe('block');
    expect(e.commands).toEqual([{ command: 'npm test', state: 'failed' }]);
    expect(by.checked).toBeUndefined();
    expect(fs.existsSync(root)).toBe(true);
  });

  it('says when code was changed and not checked afterwards, except in a general project', async () => {
    const { app, id, projectId, ended } = await sessionThat(async (ctx) => {
      fs.writeFileSync(path.join(ctx.root, 'a.ts'), 'export const a = 1;\n');
      ctx.emit({ kind: 'tool', phase: 'call', toolId: 't', name: 'Bash', summary: 'npm test' });
      ctx.emit({ kind: 'tool', phase: 'result', toolId: 't', name: 'Bash', summary: 'npm test' });
      ctx.emit({ kind: 'tool', phase: 'call', toolId: 'w', name: 'Write', summary: 'a.ts', paths: ['a.ts'] });
      ctx.emit({ kind: 'tool', phase: 'result', toolId: 'w', name: 'Write', summary: 'a.ts', paths: ['a.ts'] });
      ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
    });
    await ended();
    const checked = async () => (await app.json<EvidenceResponse>(`/api/sessions/${id}/evidence`)).body.checks.find((c) => c.id === 'checked');
    expect(await checked()).toEqual({ id: 'checked', verdict: 'warn', reason: '1 file changed after the last check.' });
    await app.json(`/api/projects/${projectId}`, { method: 'PATCH', body: { kind: 'general' } });
    expect(await checked()).toBeUndefined();
  });

  it('answers 409 while the session is still running and 404 for an unknown one', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const { app, id, ended } = await sessionThat(async (ctx) => { await gate; ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); });
    const running = await app.json(`/api/sessions/${id}/evidence`);
    expect(running.status).toBe(409);
    release();
    await ended();
    expect((await app.json(`/api/sessions/${id}/evidence`)).status).toBe(200);
    expect((await app.json('/api/sessions/nope/evidence')).status).toBe(404);
  });

  it('reports a session that wrote nothing without failing', async () => {
    const { app, id, ended } = await sessionThat(async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); });
    await ended();
    const e = (await app.json<EvidenceResponse>(`/api/sessions/${id}/evidence`)).body;
    expect(e.files).toEqual([]);
    expect(e.checks.find((c) => c.id === 'files')?.verdict).toBe('warn');
  });
});

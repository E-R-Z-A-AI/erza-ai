import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AuditResponse, Project } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';

describe('GET /api/audit', () => {
  it('filters by area and project, honours the limit within the cap, and refuses an unknown area', async () => {
    const app = makeApp({ ACC_AUDIT_LIST_LIMIT: '3' });
    const a = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Alpha' } })).body.project;
    const b = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Beta' } })).body.project;
    for (const p of [a, b]) await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { read: 'allow-logged' } } });
    await app.json(`/api/projects/${a.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: {} } });

    const get = async (query: string) => app.json<AuditResponse>(`/api/audit${query}`);
    const all = (await get('')).body;
    expect(all.chain).toMatchObject({ ok: true, anchored: 'genesis' });
    expect(all.rows).toHaveLength(3);
    expect(all.rows.map((r) => r.seq)).toEqual([...all.rows.map((r) => r.seq)].sort((x, y) => y - x));
    expect((await get('?limit=1')).body.rows).toHaveLength(1);
    for (const odd of ['?limit=0', '?limit=-4', '?limit=abc', '?limit=1000']) expect((await get(odd)).body.rows).toHaveLength(3);
    const ofA = (await get(`?projectId=${a.id}&area=approvals`)).body.rows;
    expect(ofA.map((r) => r.outcome)).toEqual(['ask', 'allow-logged']);
    expect((await get(`?projectId=${b.id}`)).body.rows.map((r) => r.action)).toEqual(['approval policy changed', 'project registered']);
    expect((await get('?area=projects')).body.rows.every((r) => r.area === 'projects')).toBe(true);
    expect((await get('?projectId=nope')).body.rows).toEqual([]);

    for (const bad of ['nope', 'APPROVALS', 'approvals,mcp', '__proto__']) {
      const r = await get(`?area=${encodeURIComponent(bad)}`);
      expect(r.status).toBe(400);
    }
  });

  it('reports a tampered log through the route', async () => {
    const app = makeApp();
    for (const name of ['One', 'Two', 'Three']) await app.json('/api/projects', { method: 'POST', body: { name } });
    const file = app.config.auditFile;
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    lines[1] = lines[1].replace('Two', 'Eve');
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    expect((await app.json<AuditResponse>('/api/audit')).body.chain).toMatchObject({ ok: false, firstBrokenSeq: 2 });
  });
});

describe('memory in the audit log', () => {
  it('records ids and kinds, never what the person asked to remember', async () => {
    const app = makeApp();
    const words = ['dentist-appointment-7781', 'my-sister-is-called-Huda', 'allergic-to-penicillin-3302'];
    const added = await app.json<{ entries: { id: string; text: string }[] }>('/api/memory/entries', { method: 'POST', body: { text: words[0], kind: 'fact' } });
    expect(added.status).toBe(201);
    const id = added.body.entries.find((e) => e.text === words[0])!.id;
    expect((await app.json(`/api/memory/entries/${id}`, { method: 'PATCH', body: { text: words[1] } })).status).toBe(200);
    expect((await app.json('/api/memory/identity', { method: 'PUT', body: { identity: words[2] } })).status).toBe(200);
    expect((await app.json(`/api/memory/entries/${id}`, { method: 'DELETE' })).status).toBe(200);

    const rows = (await app.json<AuditResponse>('/api/audit?area=memory')).body.rows;
    expect(rows.map((r) => r.action)).toEqual(['entry removed', 'profile saved', 'entry edited', 'entry added']);
    expect(rows.find((r) => r.action === 'entry added')!.detail).toContain(id);
    const raw = fs.readFileSync(app.config.auditFile, 'utf8');
    for (const w of words) expect(raw).not.toContain(w);
  });
});

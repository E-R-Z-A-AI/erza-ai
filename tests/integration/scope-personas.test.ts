import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PersonaResponse, PersonasResponse } from '../../contracts/api.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { tempDir } from '../support/fixture.ts';
import { MARKER_A, twoProjects, type TwoProjects } from '../support/two-projects.ts';

const make = async (t: TwoProjects, name = 'Reviewer') => (await t.app.json<PersonaResponse>('/api/personas', { method: 'POST', body: { name, instructions: 'Review only.', profileId: 'claude', denies: ['shell'] } })).body.persona.id;
const placeIn = (t: TwoProjects, id: string, projects: string[] | null) => t.app.json(`/api/personas/${id}/placement`, { method: 'PUT', body: { projects } });
const overlay = (t: TwoProjects, id: string, projectId: string, body: Record<string, unknown>) => t.app.json<{ error?: string }>(`/api/personas/${id}/placement/${projectId}`, { method: 'PUT', body });
const open = (t: TwoProjects, id: string, projectId?: string) => t.app.services.personaDirectory.open(id, projectId ? { projectId } : {});
const file = (t: TwoProjects) => path.join(t.app.config.dataDir, 'persona-projects.json');

describe('persona placement', () => {
  it('with no file places every persona everywhere and changes no text (AC-5)', async () => {
    const t = await twoProjects();
    const id = await make(t);
    expect(fs.existsSync(file(t))).toBe(false);
    const plain = await open(t, id);
    expect((await open(t, id, t.a.id)).text).toBe(plain.text);
    expect((await open(t, id, t.b.id)).session.compiledSha).toBe(plain.session.compiledSha);
    expect(fs.existsSync(file(t))).toBe(false);
  });

  it('places a persona in chosen projects only, and in none with an empty list (AC-18)', async () => {
    const t = await twoProjects();
    const id = await make(t);
    await placeIn(t, id, [t.a.id]);
    await expect(open(t, id, t.a.id)).resolves.toBeTruthy();
    await expect(open(t, id, t.b.id)).rejects.toMatchObject({ status: 409 });
    await expect(open(t, id)).rejects.toMatchObject({ status: 409 });
    await placeIn(t, id, []);
    await expect(open(t, id, t.a.id)).rejects.toMatchObject({ status: 409 });
    const listed = (project?: string) => t.app.json<PersonasResponse>(`/api/personas${project ? `?project=${project}` : ''}`).then((r) => r.body.personas.map((p) => p.id));
    expect(await listed(t.a.id)).toEqual([]);
    expect(await listed()).toEqual([id]);
    await placeIn(t, id, [t.a.id]);
    expect(await listed(t.a.id)).toEqual([id]);
    expect(await listed(t.b.id)).toEqual([]);
  });

  it('refuses a start in a project the persona is not placed in, and no session exists afterwards (AC-18)', async () => {
    const t = await twoProjects();
    const id = await make(t);
    await placeIn(t, id, [t.a.id]);
    const before = t.app.sessions.list().length;
    const r = await t.app.json<{ error: string }>('/api/sessions', { method: 'POST', body: { projectId: t.b.id, prompt: 'go', personaId: id } });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/does not work in this project/);
    expect(t.app.sessions.list().length).toBe(before);
  });

  it('applies an overlay in its project only: extra appended, refused kinds united (AC-6, AC-14)', async () => {
    const t = await twoProjects();
    const id = await make(t);
    const base = (await open(t, id)).text;
    expect((await overlay(t, id, t.a.id, { extra: `${MARKER_A} be brief`, denies: ['network'] })).status).toBe(200);
    const inA = await open(t, id, t.a.id);
    expect(inA.text).toBe(`${base}\n\nIn this project:\n${MARKER_A} be brief`);
    expect([...inA.session.denies].sort()).toEqual(['network', 'shell']);
    expect(inA.session.compiledSha).not.toBe((await open(t, id)).session.compiledSha);
    const inB = await open(t, id, t.b.id);
    expect(inB.text).toBe(base);
    expect(JSON.stringify(inB)).not.toContain(MARKER_A);
    await t.app.json(`/api/personas/${id}/placement/${t.a.id}`, { method: 'DELETE' });
    expect((await open(t, id, t.a.id)).text).toBe(base);
  });

  it('refuses a long, hidden, unknown or unavailable overlay (AC-6)', async () => {
    const t = await twoProjects({ ACC_PERSONA_OVERLAY_CHARS: '20' });
    const id = await make(t);
    expect((await overlay(t, id, t.a.id, { extra: 'x'.repeat(21) })).status).toBe(400);
    expect((await overlay(t, id, t.a.id, { extra: 'be brief‮' })).status).toBe(400);
    expect((await overlay(t, id, t.a.id, { extra: 'ok', removeDenies: ['shell'] })).status).toBe(422);
    expect((await overlay(t, id, t.a.id, { extra: 'ok', denies: ['everything'] })).status).toBe(422);
    expect((await overlay(t, id, t.a.id, { profileId: 'no-such-profile' })).status).toBe(409);
    expect(fs.existsSync(file(t))).toBe(false);
  });

  it('refuses to tune a persona where it is not placed, a session token and a phone request', async () => {
    const t = await twoProjects();
    const id = await make(t);
    await placeIn(t, id, [t.a.id]);
    expect((await overlay(t, id, t.b.id, { extra: 'x' })).status).toBe(409);
    const token = t.app.sessions.tokens.issue({ sessionId: 's', projectId: t.a.id });
    expect((await t.app.request(`/api/personas/${id}/placement`, { method: 'PUT', token, body: { projects: null } })).status).toBe(403);
    expect((await t.app.request(`/api/personas/${id}/placement`, { method: 'PUT', body: { projects: null }, headers: { 'x-forwarded-for': '100.64.0.2' } })).status).toBe(403);
    expect((await placeIn(t, id, ['no-such-project'])).status).toBe(404);
  });

  it('drops a removed project from placements and overlays, and leaves the other alone (AC-16)', async () => {
    const t = await twoProjects();
    const id = await make(t);
    await placeIn(t, id, [t.a.id, t.b.id]);
    await overlay(t, id, t.a.id, { extra: 'A only' });
    await overlay(t, id, t.b.id, { extra: 'B only' });
    expect((await t.app.json(`/api/projects/${t.a.id}`, { method: 'DELETE' })).status).toBe(200);
    const saved = fs.readFileSync(file(t), 'utf8');
    expect(saved).not.toContain(t.a.id);
    expect(saved).toContain('B only');
  });

  it('fails closed on an unreadable placement file (AC-23)', async () => {
    const dir = tempDir('data');
    const id = await make(await twoProjects({}, dir));
    fs.writeFileSync(path.join(dir, 'persona-projects.json'), '{ not json');
    const t = await twoProjects({}, dir);
    await expect(open(t, id, t.a.id)).rejects.toMatchObject({ status: 409 });
    expect(fs.readdirSync(dir).some((f) => f.startsWith('persona-projects.json.unreadable'))).toBe(true);
    expect((await t.app.json<PersonasResponse>('/api/personas')).body.placementsUnread).toBe(true);
    await placeIn(t, id, null);
    await expect(open(t, id, t.a.id)).resolves.toBeTruthy();
  });

  it('has typed defaults for its two settings (AC-10)', () => {
    const c = loadConfig({});
    expect([c.personaOverlayChars, c.placementProjectsMax]).toEqual([2000, 200]);
    const keys = fs.readFileSync(path.resolve(import.meta.dirname, '../../server/src/shared/config-keys.json'), 'utf8');
    expect(keys).toContain('ACC_PERSONA_OVERLAY_CHARS');
    expect(keys).toContain('ACC_PLACEMENT_PROJECTS_MAX');
  });
});

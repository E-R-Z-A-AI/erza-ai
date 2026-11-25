import { describe, expect, it } from 'vitest';
import type { MemoryProposal } from '../../contracts/api.ts';
import { fieldsFromV1 } from '../../server/src/features/personas/legacy.ts';
import { makeApp } from '../support/app.ts';

const proposal = (id: string, personaId?: string): MemoryProposal => ({
  id, kind: 'fact', text: `Note ${id}.`, projectId: null, sessionId: 's1', sessionTitle: 'S', source: 'rule', confidence: 1, createdAt: new Date().toISOString(),
  ...(personaId ? { personaId, personaName: 'Reviewer' } : {}),
});

describe('remember for a persona', () => {
  it('keeps a single accepted proposal as the persona\'s note, while accept-all stays general memory', async () => {
    const app = makeApp();
    const { personas, proposals, memory } = app.services;
    const made = personas.create({ ...fieldsFromV1({ name: 'Reviewer', instructions: '', instructionsFile: null, profileId: 'claude', denies: [], budgetUsdPerMonth: null, next: null }), knowledge: { sources: [], learn: true } });
    proposals.add([proposal('a', made.id), proposal('b', made.id), proposal('c')]);
    expect((await app.json('/api/memory/proposed/c/accept', { method: 'POST', body: { persona: true } })).status).toBe(409);
    expect((await app.json('/api/memory/proposed/a/accept', { method: 'POST', body: { persona: true } })).status).toBe(200);
    expect(personas.notes.of(made.id).map((n) => [n.text, n.proposalId])).toEqual([['Note a.', 'a']]);
    expect(memory.current().some((e) => e.text === 'Note a.')).toBe(false);
    await app.json('/api/memory/proposed/accept-all', { method: 'POST', body: {} });
    expect(personas.notes.of(made.id)).toHaveLength(1);
    expect(memory.current().map((e) => e.text).sort()).toEqual(['Note b.', 'Note c.']);
    expect((await app.json<{ notes: unknown[]; learn: boolean }>(`/api/personas/${made.id}/notes`)).body).toMatchObject({ learn: true, notes: [{ text: 'Note a.' }] });
  });
});

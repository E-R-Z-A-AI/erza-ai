import { describe, expect, it } from 'vitest';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { ask, delegate, settle, setup, startLead, workerTeam } from '../support/ask-world.ts';

const SECRET = ['SECRET-QUESTION-7f3a', 'SECRET-TASK-91bc', 'SECRET-HANDOFF-55de'];

describe('team audit rows', () => {
  it('hold ids, counts and names, never the words of a question, a task or a hand-off', async () => {
    const c = await setup();
    try {
      const team = workerTeam(c, [{ key: 'builder' }]);
      team.members!.push({ personaId: c.ids.sage, name: 'Sage', role: 'advisor', writes: [] });
      const lead = await startLead(c, team);
      await ask(c, lead.id, { personaId: c.ids.sage, question: `${SECRET[0]} what do you think?` });
      const t = await delegate(c, lead.id, { personaId: c.ids.builder, instructions: SECRET[1] });
      await settle(c, t.body.sessionId);
      await delegate(c, lead.id, { personaId: c.ids.other, instructions: SECRET[1] });
      const rows = c.app.services.audit.snapshot({ area: 'team' }).rows;
      expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['persona asked', 'task delegated', 'task finished', 'task refused']));
      for (const s of SECRET) expect(JSON.stringify(rows)).not.toContain(s);
    } finally { await c.app.services.databases.close(); }

    const notes: AuditNote[] = [];
    const record = { id: 's1', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }] };
    const run = sessionStep({
      labelChars: 120, pollMs: 1, audit: (n) => notes.push(n),
      spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: () => record, get: () => record, cancel: () => true } as never,
      projects: { get: () => ({ id: 'proj' }) as never },
      personas: { open: async () => ({ session: { id: 'p1', name: 'P', denies: [] }, text: 't', profileId: 'x' }) },
    });
    await run({ runId: 'r', projectId: 'proj', personaId: 'p1', prompt: 'go', nodeId: 'n', handoff: [{ key: 'a', from: ['w'], text: SECRET[2], truncated: true }], onHandle: () => {}, signal: new AbortController().signal } as never);
    expect(notes.map((n) => n.action)).toEqual(['hand-off cut']);
    expect(JSON.stringify(notes)).not.toContain(SECRET[2]);
  }, 120_000);
});

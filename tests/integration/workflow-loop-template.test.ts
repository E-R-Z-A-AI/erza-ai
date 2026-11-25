import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { InboxResponse, Persona } from '../../contracts/api.ts';
import type { RunItemsResponse, RunTraceResponse, WorkflowResponse, WorkflowRunsResponse } from '../../contracts/workflows.ts';
import type { BoardCard } from '../../contracts/board.ts';
import type { RunState } from '../../server/src/features/workflows/engine/port.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';
import { publishApproved } from '../support/workflow-manifest.ts';

const SPECS = ['01-login.md', '02-billing.md', '03-search.md'];
const says = (id: string, text: (prompt: string) => string) => scriptedProvider(id, async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: `${id}-1` });
  ctx.emit({ kind: 'text', text: text(ctx.prompt) });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 0.01 });
});
const reviewer = says('reviewer', (p) => `${SPECS.find((s) => p.includes(s)) ?? 'unknown'} needs acceptance criteria.\nEXIT: findings`);
const planner = says('planner', () => JSON.stringify(SPECS.map((s) => ({ key: s, title: `Criteria for ${s}`, description: 'Add the acceptance criteria.', criteria: ['Each requirement has a check'], spec: `.agents/specs/${s}` }))));
const qa = says('qa', () => 'Three specs reviewed, three tasks on the board.');

describe('the Project review loop on a fixture project', () => {
  it('AC-15: makes two valid drafts and its loop ends with three done items, the cards in Backlog and one note', async () => {
    const app = makeApp({}, [reviewer, planner, qa]);
    try {
      const root = tempDir('loop-project');
      fs.mkdirSync(path.join(root, '.agents', 'specs'), { recursive: true });
      for (const s of SPECS) fs.writeFileSync(path.join(root, '.agents', 'specs', s), `# ${s}\n\nThe user can do the thing.\n`);
      for (const s of ['README.md', 'SPEC-INDEX.md', '_TEMPLATE.md']) fs.writeFileSync(path.join(root, '.agents', 'specs', s), `# ${s}\n`);
      const projectId = app.registry.add(root).id;
      const persona = async (name: string, profileId: string) => (await app.json<{ persona: Persona }>('/api/personas', { method: 'POST', body: { name, instructions: 'Do it.', profileId } })).body.persona.id;

      const made = await app.json<WorkflowResponse & { item: string }>('/api/workflows/from-loop', { method: 'POST', body: { name: 'Spec review', projectId, reviewerId: await persona('Reviewer', 'reviewer'), plannerId: await persona('Planner', 'planner'), qaId: await persona('QA', 'qa') } });
      expect(made.status).toBe(201);
      expect(made.body.issues.filter((i) => i.level === 'error')).toEqual([]);
      for (const id of [made.body.item, made.body.workflow.id]) { const p = await publishApproved(app, id); expect(p.version, JSON.stringify(p)).toBeTruthy(); }

      const started = await app.json<{ runId: string }>(`/api/workflows/${made.body.workflow.id}/runs`, { method: 'POST', body: { input: {} } });
      expect(started.status).toBe(201);
      const run = await waitFor(async () => {
        const r = (await app.json<{ run: RunState }>(`/api/workflow-runs/${started.body.runId}`)).body.run;
        return r.status === 'finished' || r.status === 'failed' ? r : null;
      }, 60_000);
      expect(run.failure ?? null).toBeNull();
      expect(run.status).toBe('finished');

      const items = (await app.json<RunItemsResponse>(`/api/workflow-runs/${started.body.runId}/items?node=each`)).body.items;
      expect(items.map((i) => [i.label, i.status])).toEqual(SPECS.map((s) => [`.agents/specs/${s}`, 'done']));

      const cards = (await app.json<{ cards: BoardCard[] }>(`/api/projects/${projectId}/board/cards`)).body.cards;
      expect(cards.map((c) => [c.title, c.status]).sort()).toEqual(SPECS.map((s) => [`Criteria for ${s}`, 'backlog']));

      const notes = (await app.json<InboxResponse>('/api/inbox')).body.items.filter((i) => i.title.includes('Project review finished'));
      expect(notes).toHaveLength(1);

      const trace = (await app.json<RunTraceResponse>(`/api/workflow-runs/${started.body.runId}/trace`)).body.trace;
      const listed = (await app.json<WorkflowRunsResponse>(`/api/workflows/${made.body.workflow.id}/runs`)).body.runs;
      expect(trace.totals.costUsd).toBeGreaterThan(0.04);
      expect(listed.find((r) => r.id === started.body.runId)?.costUsd).toBeCloseTo(trace.totals.costUsd!, 6);
    } finally {
      await app.services.databases.close();
    }
  }, 120_000);
});

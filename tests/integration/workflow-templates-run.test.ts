import { afterEach, describe, expect, it } from 'vitest';
import type { KnowledgeSource } from '../../server/src/features/knowledge/index.ts';
import { templates } from '../../server/src/features/workflows/templates.ts';
import { dynamicWorld, type DynamicWorld } from '../support/dynamic-world.ts';

const PARKS = new Set(['draft-and-critique', 'invoice-triage', 'release-notes', 'chatbot-over-documents', 'incident-report', 'weekly-status-report']);
const source: KnowledgeSource = { id: 'fake', search: async (q, _s, limit) => [1, 2].map((n) => ({ sourceId: 'fake', ref: `doc-${n}`, projectId: null, title: `Doc ${n}`, snippet: q, score: n })).slice(0, limit) };

const valueOf = (schema: { type?: string }) => (schema.type === 'object' ? {} : schema.type === 'array' ? [] : 'sample');
const inputFor = (inputs: unknown) => Object.fromEntries(Object.entries((inputs as { properties?: Record<string, { type?: string }> }).properties ?? {}).map(([k, s]) => [k, valueOf(s)]));

describe('every shipped template runs once a model profile is chosen', () => {
  let w: DynamicWorld | null = null;
  afterEach(async () => { await w?.close(); w = null; });

  for (const t of templates()) {
    it(`${t.id} ${PARKS.has(t.id) ? 'parks where it asks the person' : 'finishes'}`, async () => {
      w = await dynamicWorld(() => 'ok: all fine', {
        sources: [source], notify: async () => {},
        http: async () => ({ status: 200, ok: true, headers: {}, body: { fine: true } }),
      });
      const definition = JSON.parse(JSON.stringify(t.definition).replaceAll('{{profile}}', 'p'));
      const id = w.publish(definition, t.id);
      const run = await w.run(id, inputFor(t.definition.inputs));
      const done = await w.until(run, PARKS.has(t.id) ? 'waiting' : 'finished');
      expect(done.failure).toBeNull();
    }, 60_000);
  }

  it('a run without a required input is refused up front, naming the field', async () => {
    w = await dynamicWorld(() => 'ok', { sources: [source] });
    const t = templates().find((x) => x.id === 'research-brief')!;
    const id = w.publish(JSON.parse(JSON.stringify(t.definition).replaceAll('{{profile}}', 'p')), t.id);
    await expect(w.run(id, {})).rejects.toThrow('"topic"');
  });
});

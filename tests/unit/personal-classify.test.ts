import { describe, expect, it } from 'vitest';
import { answerQuestion, loadRouteRules, type AnswerDeps } from '../../server/src/features/personal/index.ts';

const strictChat = { id: 'chat', complete: async (_m: unknown, o?: { json?: Record<string, unknown> }) => {
  if (o?.json?.additionalProperties !== false) throw new Error('400: additionalProperties must be false');
  return '{"kind":"status"}';
} };

describe('model classification of questions no rule matches', () => {
  it('sends a schema strict providers accept, so an Arabic question is routed by the model', async () => {
    const deps = {
      rules: loadRouteRules('server/src/features/personal/router-rules.json'),
      status: async () => ({ waiting: [], waitingTotal: 0, running: [], finished: [] }),
      usedBy: async () => [], recall: { sources: () => [], scope: () => ({ projects: null }) }, chat: () => strictChat,
      limits: { personalStatusLimit: 5, personalAnswerTimeoutMs: 5000, personalAnswerMaxTokens: 100 },
    } as unknown as AnswerDeps;
    expect(await answerQuestion('كيف حال المشاريع', deps)).toMatchObject({ route: 'status', routedBy: 'model' });
  });
});

describe('recall through the knowledge source contract', () => {
  it('searches every source within the visible projects, keeps the best hits, and names each with its kind and project', async () => {
    const scopes: unknown[] = [];
    const source = (sourceId: string, score: number) => ({ id: sourceId, search: async (_q: string, scope: unknown) => { scopes.push(scope); return [{ sourceId, ref: `${sourceId}-1`, projectId: 'p1', title: `${sourceId} hit`, snippet: 'we chose\n PGlite', score }]; } });
    const deps = {
      rules: loadRouteRules('server/src/features/personal/router-rules.json'),
      status: async () => ({ waiting: [], waitingTotal: 0, running: [], finished: [] }),
      usedBy: async () => [], chat: () => null,
      recall: { sources: () => [source('documents', 0.2), source('session-search', 0.9)], scope: () => ({ projects: ['p1'] }), label: (id: string | null) => (id === 'p1' ? 'Shop' : null) },
      limits: { personalStatusLimit: 5, personalAnswerTimeoutMs: 5000, personalAnswerMaxTokens: 100 },
    } as unknown as AnswerDeps;
    const a = await answerQuestion('Where did we decide on the schema?', deps);
    expect(a.route).toBe('recall');
    expect(scopes).toEqual([{ projects: ['p1'] }, { projects: ['p1'] }]);
    expect(a.sources).toEqual([
      { kind: 'session', ref: 'session-search-1', label: 'session-search hit (Shop)', projectId: 'p1' },
      { kind: 'knowledge', ref: 'documents-1', label: 'documents hit (Shop)', projectId: 'p1' },
    ]);
    expect(a.text).toContain('[1] session-search hit (Shop): we chose PGlite');
  });
});

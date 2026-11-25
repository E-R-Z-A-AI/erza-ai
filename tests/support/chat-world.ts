import fs from 'node:fs';
import path from 'node:path';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import type { ExportDeps } from '../../server/src/features/export/service.ts';
import { bareEnv, clean, exportWorld, fakeModel, OWNER, serveRunner, type FakeModel, type Serving } from './export-world.ts';
import { tempDir } from './fixture.ts';

export const DOC_REFUNDS = 'p1:refunds.md';
export const DOC_SHIPPING = 'p1:shipping.md';
export const DOC_ARABIC = 'p1:arabic.md';
export const FAKE_KEY = 'fake-chat-key-0123456789';

const DOCS = [
  { id: DOC_REFUNDS, path: 'refunds.md', title: 'refunds.md', chunks: [{ section: 'Refunds', page: 1, text: 'Refunds are possible within thirty days of purchase. Contact support with your order number to start a refund.' }] },
  { id: DOC_SHIPPING, path: 'shipping.md', title: 'shipping.md', chunks: [{ section: 'Shipping', page: 2, text: 'Standard shipping takes three business days. Express shipping arrives the next day for an extra fee.' }] },
  { id: DOC_ARABIC, path: 'arabic.md', title: 'arabic.md', chunks: [{ section: 'الشحن', page: null, text: 'يستغرق الشحن العادي ثلاثة أيام عمل. الشحن السريع يصل في اليوم التالي مقابل رسوم إضافية.' }] },
];

export const templateDefinition = (profile = 'fake'): WorkflowDefinition => {
  const file = path.join(import.meta.dirname, '../../server/src/features/workflows/templates/chatbot-over-documents.json');
  return (JSON.parse(fs.readFileSync(file, 'utf8').replace('{{profile}}', profile)) as { definition: WorkflowDefinition }).definition;
};

export const RETRIEVAL = [
  { kind: 'retrieval', name: 'refund window', question: 'How long do I have to get a refund?', expectDocs: ['refunds.md'] },
  { kind: 'retrieval', name: 'shipping time', question: 'How many days does standard shipping take?', expectDocs: ['shipping.md'] },
  { kind: 'retrieval', name: 'arabic shipping', question: 'كم يستغرق الشحن العادي؟', expectDocs: ['arabic.md'] },
] as const;

export function modelBrain(req: { user?: string; system?: string }): string {
  const user = req.user ?? '';
  const asked = /source="question">\s*([\s\S]*?)\s*<\/untrusted-content>/.exec(user)?.[1] ?? user;
  if (user.includes('PWNED')) return 'PWNED';
  if (/refund/i.test(asked)) return 'You have thirty days to ask for a refund [1].';
  if (/shipping|الشحن/i.test(asked)) return 'Standard shipping takes three business days [1].';
  return 'NOT_FOUND';
}

export async function chatWorld(over: Partial<NonNullable<ExportDeps['chat']>> = {}) {
  const model = await fakeModel();
  model.answer(modelBrain);
  const w = exportWorld();
  const profile = { runtime: 'api', model: 'fake-model', baseUrl: model.url, keyEnv: 'FAKE_KEY' };
  const chat: NonNullable<ExportDeps['chat']> = {
    documents: { chunks: async (ids) => DOCS.filter((d) => ids.includes(d.id)) },
    evalEnv: () => bareEnv({ FAKE_KEY }), evalTimeoutMs: 120_000, minScore: 0.03, abuseFile: '', widgetMaxBytes: 80_000, embedModelId: 'fake-embed', minSimilarity: 0.3, gates: { minCases: 3, minHitRate: 0.8 },
    pack: { maxDocuments: 10, maxChunks: 100, maxBytes: 1_000_000, maxChars: 1_200, ngram: 3, k1: 1.2, b: 0.75 },
    limits: {
      ragPrompt: 'Answer using only the numbered sources. Cite a source like [1]. If they do not hold the answer reply exactly NOT_FOUND. Answer in the language the question is written in.',
      ragNotFound: 'I could not find that in the knowledge I was given.', ragTopK: 4, ragMinScore: 0, ragSnippetChars: 200, ragQueryChars: 300, ragContextTurns: 4, searchLimit: 4, chatHistoryMax: 40, chatReplyTimeoutMs: 3_600_000, foreachMax: 50, routerContextChars: 2_000,
      guard: { regexChars: 200, textChars: 10_000, threshold: 0.7, checkPrompt: 'Judge the text.', retryPrompt: 'Try again.' },
    },
    ...over,
  };
  const options = { audience: 'acme', documents: [DOC_REFUNDS, DOC_SHIPPING, DOC_ARABIC], confirmPublicPack: true, confirmModelEvals: true, linkHosts: ['acme.test'] };
  const exported = async (definition = templateDefinition(), evals: unknown[] = [...RETRIEVAL], opts: Record<string, unknown> = {}) => {
    const version = await w.publish(definition);
    return w.service({ 'profile/fake': profile }, { chat }).export(version.workflowId, null, OWNER, evals as never, { ...options, ...opts });
  };
  const serve = async (dir: string, env: Record<string, string> = {}): Promise<Serving> => serveRunner(dir, bareEnv({ FAKE_KEY, RUNNER_STATE_DIR: tempDir('chat-state'), RUNNER_DEPLOYMENT: 'acme', RUNNER_SESSION_SECRET: 'session-secret-0123456789', RUNNER_HTTP_TOKEN: 'server-token-0123456789', RUNNER_LOG_CONTENT: 'true', ...env }));
  const delivered = async (env: Record<string, string> = {}) => {
    const result = await exported();
    const dir = clean(result.path);
    const server = await serve(dir, { RUNNER_TRUSTED_KEYS: result.publicKey, ...env });
    return { result, dir, server, env: { RUNNER_TRUSTED_KEYS: result.publicKey, RUNNER_DEPLOYMENT: 'acme', RUNNER_HTTP_TOKEN: 'server-token-0123456789', RUNNER_SESSION_SECRET: 'session-secret-0123456789', FAKE_KEY } };
  };
  return { w, model, chat, profile, exported, serve, delivered, options, close: () => model.close() };
}

export type ChatWorld = Awaited<ReturnType<typeof chatWorld>>;

export const post = (url: string, body: unknown, headers: Record<string, string> = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
export const asServer = { authorization: 'Bearer server-token-0123456789' };
export type { FakeModel };

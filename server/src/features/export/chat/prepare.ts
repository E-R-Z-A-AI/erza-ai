import type { ExportChatSummary } from '../../../../../contracts/workflows.ts';
import type { WorkflowDefinition, WorkflowNode } from '../../../../../contracts/workflows.ts';
import { HttpError } from '../../../shared/http.ts';
import { runnerFiles, type BundleLimits, type EvalCase } from '../../workflows/index.ts';
import { buildKnowledgePack, type BuiltPack, type PackLimits, type SourceDocument } from '../knowledge-pack/build.ts';
import { VECTORS_FILE } from '../../workflows/index.ts';
import { abuseCases, gateProblems, retrievalResult, type Gates } from './evals.ts';
import { chatRefusals, guardGaps } from './lint.ts';
import type { ExportOptions } from '../options.ts';
import { widgetConfig } from '../widget/config.ts';

export interface DocumentSource { chunks(ids: string[]): Promise<SourceDocument[]> }
export interface ChatPrepareDeps {
  documents: DocumentSource;
  limits: Omit<BundleLimits, 'linkHosts'>;
  pack: Omit<PackLimits, 'minScore'>;
  minScore: number;
  gates: Gates;
  abuseFile: string;
  widgetMaxBytes: number;
  // The model the documents were embedded with in ERZA, and the least similarity a passage needs at the client.
  embedModelId: string;
  minSimilarity: number;
}
export interface ChatAddition {
  definition: WorkflowDefinition;
  files: Map<string, string | Buffer>;
  dataset: EvalCase[];
  knowledgeHash: string | null;
  summary: ExportChatSummary;
  pack: BuiltPack | null;
}

const refuse = (message: string) => new HttpError(message, 422, 'export-refused');
// A passage must score at least this share of the weakest score a right answer got in the retrieval cases.
const MIN_SCORE_SHARE = 0.5;
const KNOWLEDGE = new Set(['knowledge.answer', 'knowledge.search']);

function rewriteSources(def: WorkflowDefinition, ids: Map<string, string>, picked: Set<string>): WorkflowDefinition {
  const nodes = def.nodes.map((n): WorkflowNode => {
    if (!KNOWLEDGE.has(n.type)) return n;
    const config = { ...(n.config as { sources?: { kind: string; ids?: string[] }[] }) };
    const all = [...ids.values()].map((v) => `pack:${v}`);
    config.sources = (config.sources ?? [{ kind: 'documents' }]).map((s) => {
      if (!s.ids?.length) return { kind: 'documents', ids: all };
      const outside = s.ids.find((id) => !picked.has(id));
      if (outside) throw refuse(`Step "${n.id}" reads a document that is not in the pack you picked.`);
      return { kind: 'documents', ids: s.ids.map((id) => `pack:${ids.get(id)}`) };
    });
    return { ...n, config } as WorkflowNode;
  });
  return { ...def, nodes };
}

// What makes a workflow a chatbot delivery: its checks, its knowledge pack, and the cases it is tested with.
export async function prepareChat(d: ChatPrepareDeps, def: WorkflowDefinition, options: ExportOptions, personEvals: EvalCase[], hosts: string[], embedding: { profileId: string; model: { model: string | null; baseUrl: string | null } } | null = null): Promise<ChatAddition> {
  const refusals = [...chatRefusals(def), ...guardGaps(def)];
  if (refusals.length) throw refuse(refusals.join(' '));
  const uses = def.nodes.some((n) => KNOWLEDGE.has(n.type));
  const picked = options.documents ?? [];
  const problems: string[] = [];
  const files = new Map<string, string | Buffer>();
  let definition = def;
  let pack: BuiltPack | null = null;
  if (uses && !picked.length) problems.push('Pick the documents this chatbot may answer from.');
  if (!uses && picked.length) throw refuse('Documents were picked, but no step of this workflow answers from knowledge.');
  if (embedding && !picked.length) throw refuse('An embedding profile was named, but no documents were picked.');
  if (uses && picked.length) {
    const docs = await d.documents.chunks(picked);
    const missing = picked.find((id) => !docs.some((x) => x.id === id));
    if (missing) throw refuse('A document you picked is not indexed in its project; index it first.');
    if (embedding && (!embedding.model.baseUrl || embedding.model.model !== d.embedModelId)) throw refuse(`The embedding profile "${embedding.profileId}" must be an API endpoint serving ${d.embedModelId}, the model these documents were embedded with.`);
    try { pack = buildKnowledgePack(docs, { ...d.pack, minScore: d.minScore }, new Date(), embedding ? { modelId: d.embedModelId, profileId: embedding.profileId, minScore: d.minSimilarity } : null); } catch (e) { throw refuse((e as Error).message); }
    if (pack.scan.secrets.length) throw refuse(`These documents hold what looks like a key or password, which anyone could read out of the chat: ${pack.scan.secrets.join(', ')}.`);
    const tops = personEvals.filter((c): c is Extract<EvalCase, { kind: 'retrieval' }> => c.kind === 'retrieval').flatMap((c) => pack!.loaded.search(c.question, 1).map((h) => h.score));
    if (tops.length) pack.pack.minScore = Number(Math.min(d.minScore, MIN_SCORE_SHARE * Math.min(...tops)).toFixed(4));
    definition = rewriteSources(def, pack.ids, new Set(picked));
    files.set('knowledge/pack.json', `${JSON.stringify(pack.pack, null, 2)}\n`);
    files.set('knowledge/chunks.jsonl', pack.chunksJsonl);
    if (pack.vectors) files.set(`knowledge/${VECTORS_FILE}`, pack.vectors);
    if (!options.confirmPublicPack) problems.push('Confirm that anything in these documents can be read out to anyone who can reach the chat.');
  }
  const abuse = abuseCases(d.abuseFile);
  const retrieval = pack ? retrievalResult(personEvals, pack.loaded, d.limits.ragTopK) : null;
  if (!uses) problems.push(...gateProblems(personEvals, { cases: 0, hits: 0, hitRate: null, failing: [] }, d.gates));
  else problems.push(...gateProblems(personEvals, retrieval ?? { cases: 0, hits: 0, hitRate: null, failing: [] }, d.gates));
  const widget = widgetConfig(options.widget);
  problems.push(...widget.problems);
  const widgetBytes = runnerFiles().filter((f) => f.to.startsWith('standalone/widget/')).reduce((n, f) => n + Buffer.byteLength(f.text), 0);
  if (widgetBytes > d.widgetMaxBytes) problems.push(`The widget files are ${widgetBytes} bytes, over the ${d.widgetMaxBytes} allowed (ACC_DELIVERY_WIDGET_MAX_BYTES).`);
  files.set('widget/config.json', `${JSON.stringify(widget.config, null, 2)}
`);
  files.set('closure/limits.json', `${JSON.stringify({ ...d.limits, linkHosts: options.linkHosts ?? [] }, null, 2)}\n`);
  const summary: ExportChatSummary = {
    documents: pack?.documents ?? [], guards: def.nodes.filter((n) => n.type === 'flow.guard').map((n) => n.id), retrieval, evalCases: personEvals.length, abuseCases: abuse.length,
    modelHosts: hosts, disclosure: widget.config.disclosure.enabled, scan: pack?.scan ?? { secrets: [], personal: [] }, problems,
  };
  return { definition, files, dataset: [...personEvals, ...abuse], knowledgeHash: pack?.pack.contentHash ?? null, summary, pack };
}

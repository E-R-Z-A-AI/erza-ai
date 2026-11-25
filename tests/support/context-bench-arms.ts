import fs from 'node:fs';
import type { KnowledgeSearchResponse } from '../../contracts/api.ts';
import type { KnowledgeSearch, SearchModels, SearchOptions } from '../../server/src/features/knowledge/search/service.ts';
import type { Run } from './context-bench-score.ts';

export const LIMIT = 20;
export const NO_MODELS: SearchModels = { embeddings: () => null, ocr: () => null, transcriber: () => null };
// The README's instruction format; the model, the dimensions and the address are Ollama's defaults for this model.
export const OLLAMA = { ACC_MODEL_EMBEDDINGS_ADAPTER: 'ollama', ACC_MODEL_EMBEDDINGS_URL: 'http://127.0.0.1:11434', ACC_MODEL_EMBEDDINGS_MODEL: 'qwen3-embedding:0.6b', ACC_MODEL_EMBEDDINGS_DIMENSIONS: '1024', ACC_MODEL_EMBEDDINGS_QUERY_PREFIX: 'Instruct: Given a web search query, retrieve relevant passages that answer the query\\nQuery: ' };

const filesOf = (r: KnowledgeSearchResponse) => [...new Set(r.hits.map((h) => h.path))];
const charsOf = (r: KnowledgeSearchResponse) => r.hits.reduce((n, h) => n + h.snippet.length, 0);

export async function timed(search: KnowledgeSearch, project: { id: string; path: string }, query: string, options: SearchOptions): Promise<Run> {
  const t = performance.now();
  const r = await search.search(project, query, LIMIT, [], options);
  return { files: filesOf(r), ms: performance.now() - t, chars: charsOf(r), fast: r.fastPath };
}

// An arm is a name and the env it loads ERZA's config from; embeddings adds the local Ollama service.
export interface ArmSpec { name: string; env: Record<string, string>; embeddings?: boolean }

// Keys another track adds (ACC_KNOWLEDGE_EMBED_CODE=off|files|all, a query restatement, a kit-scope boost) are
// listed by passing --arms <file.json> or --arm name:KEY=VALUE,KEY=VALUE (embeddings=on adds the local Ollama service); an unknown key is ignored by loadConfig.
export const PRESET_ARMS: ArmSpec[] = [
  { name: 'words', env: {} },
  { name: 'words+embeddings', env: { ACC_KNOWLEDGE_EMBED_CODE: 'off' }, embeddings: true },
  { name: 'embed-code-files', env: { ACC_KNOWLEDGE_EMBED_CODE: 'files' }, embeddings: true },
  { name: 'embed-code-all', env: { ACC_KNOWLEDGE_EMBED_CODE: 'all' }, embeddings: true },
];

export function parseInlineArm(text: string): ArmSpec {
  const colon = text.indexOf(':');
  const name = colon === -1 ? text : text.slice(0, colon);
  const pairs = colon === -1 ? [] : text.slice(colon + 1).split(',').filter(Boolean);
  const env = Object.fromEntries(pairs.map((p) => { const eq = p.indexOf('='); if (eq < 1) throw new Error(`arm ${name}: '${p}' is not KEY=VALUE`); return [p.slice(0, eq), p.slice(eq + 1)]; }));
  const { embeddings, ...rest } = env;
  return { name, env: rest, embeddings: embeddings === 'on' };
}

export function resolveArms(names: string[], files: string[], inline: string[]): ArmSpec[] {
  const known = new Map(PRESET_ARMS.map((a) => [a.name, a]));
  for (const file of files) for (const a of JSON.parse(fs.readFileSync(file, 'utf8')) as ArmSpec[]) known.set(a.name, a);
  for (const text of inline) { const a = parseInlineArm(text); known.set(a.name, a); }
  return names.map((n) => { const a = known.get(n); if (!a) throw new Error(`unknown arm '${n}'; known: ${[...known.keys()].join(', ')}`); return a; });
}

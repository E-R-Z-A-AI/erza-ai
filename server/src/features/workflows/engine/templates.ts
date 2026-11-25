import type { WorkflowNode } from '../../../../../contracts/workflows.ts';
import type { TransformLanguage } from '../expression/port.ts';

type Evaluate = (expression: { lang: string; src: string }) => unknown;

const TEMPLATE = /\{\{([\s\S]+?)\}\}/g;
// Vault and env references, and bare placeholders such as {{profile}} that a template fills in; none reads state.
const SECRET = /^\s*(?:(?:secret|env)\.|[A-Za-z_]\w*\s*$)/;
// Fields whose text is code or data of another language, never a template; a dotted path names a nested field.
const NOT_TEMPLATED: Record<string, readonly string[]> = { 'code.run': ['code'], 'data.transform': ['transform.source'] };
// {{ jsonata: … }} is a JSONata template; CEL cannot start with a name and a colon, so the prefix is unambiguous.
const JSONATA = /^\s*jsonata:/;
const jsonataSource = (inner: string): string | null => (JSONATA.test(inner) ? inner.replace(JSONATA, '').trim() : null);

const isExpression = (v: unknown): boolean => !!v && typeof v === 'object' && 'src' in v && 'lang' in v;

export function templatesIn(text: string): string[] {
  return [...text.matchAll(TEMPLATE)].map((m) => m[1].trim()).filter((src) => !SECRET.test(src) && jsonataSource(src) === null);
}

const transformsIn = (text: string): string[] => [...text.matchAll(TEMPLATE)].flatMap((m) => { const src = jsonataSource(m[1]); return src === null ? [] : [src]; });

// A value becomes text; a rendered value never carries a secret reference, so data cannot ask the vault for one.
function textOf(v: unknown): string {
  const s = v === null || v === undefined ? '' : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.replace(/\{\{(\s*(?:secret|env)\.)/g, '{ {$1');
}

// Whether a position of a JSON text is inside a string literal; templates before it are left out, their own quotes are CEL's.
function inJsonString(text: string, at: number): boolean {
  let inside = false;
  let escaped = false;
  for (const ch of text.slice(0, at).replace(TEMPLATE, '')) {
    if (escaped) escaped = false;
    else if (inside && ch === '\\') escaped = true;
    else if (ch === '"') inside = !inside;
  }
  return inside;
}

export function renderText(text: string, evaluate: Evaluate, maxChars?: number, json = false): string {
  if (!text.includes('{{')) return text;
  const out = text.replace(TEMPLATE, (whole, inner: string, at: number) => {
    if (SECRET.test(inner)) return whole;
    const transform = jsonataSource(inner);
    const shown = textOf(evaluate(transform === null ? { lang: 'cel', src: inner.trim() } : { lang: 'jsonata', src: transform }));
    return json && inJsonString(text, at) ? JSON.stringify(shown).slice(1, -1) : shown;
  });
  if (maxChars !== undefined && out.length > maxChars) throw new Error(`A templated value is ${out.length} characters; at most ${maxChars} are allowed (ACC_WORKFLOW_TEMPLATE_CHARS).`);
  return out;
}

function render(v: unknown, evaluate: Evaluate, maxChars: number | undefined, skip: readonly string[], at: string): unknown {
  if (typeof v === 'string') return renderText(v, evaluate, maxChars);
  if (Array.isArray(v)) return v.map((x) => render(x, evaluate, maxChars, skip, '[]'));
  if (v && typeof v === 'object' && !isExpression(v)) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => { const path = at ? `${at}.${k}` : k; return [k, skip.includes(path) ? x : render(x, evaluate, maxChars, skip, path)]; }));
  }
  return v;
}

const JSON_TEXT = /^\s*[{[]/;

// An http body written as JSON text has its template values escaped inside string literals, so a quote or newline in a value cannot break it.
export function renderNode(node: WorkflowNode, evaluate: Evaluate, maxChars?: number): WorkflowNode {
  if (!node.config || typeof node.config !== 'object') return node;
  const config = render(node.config, evaluate, maxChars, NOT_TEMPLATED[node.type] ?? [], '') as Record<string, unknown>;
  const body = (node.config as { body?: unknown }).body;
  if (node.type === 'http.request' && typeof body === 'string' && JSON_TEXT.test(body)) config.body = renderText(body, evaluate, maxChars, true);
  return { ...node, config };
}

function sourcesOf(node: WorkflowNode, find: (text: string) => string[]): string[] {
  const skip = NOT_TEMPLATED[node.type] ?? [];
  const found: string[] = [];
  const walk = (v: unknown, at: string): void => {
    if (typeof v === 'string') found.push(...find(v));
    else if (Array.isArray(v)) v.forEach((x) => walk(x, '[]'));
    else if (v && typeof v === 'object' && !isExpression(v)) for (const [k, x] of Object.entries(v)) { const path = at ? `${at}.${k}` : k; if (!skip.includes(path)) walk(x, path); }
  };
  walk(node.config, '');
  return found;
}

export const templateSources = (node: WorkflowNode): string[] => sourcesOf(node, templatesIn);
export const transformTemplateSources = (node: WorkflowNode): string[] => sourcesOf(node, transformsIn);

export const NO_JSONATA = 'This engine does not run JSONata.';

// The async twin of renderNode: JSONata templates are evaluated first, out of process, then the node renders as usual.
export async function renderNodeAsync(node: WorkflowNode, evaluate: Evaluate, transform: TransformLanguage | undefined, input: { state: unknown; inputs: unknown }, maxChars?: number, signal?: AbortSignal): Promise<WorkflowNode> {
  const sources = [...new Set(transformTemplateSources(node))];
  if (!sources.length) return renderNode(node, evaluate, maxChars);
  if (!transform) throw new Error(NO_JSONATA);
  const values = new Map<string, unknown>();
  for (const src of sources) {
    const compiled = transform.compile(src);
    if (!compiled.ok) throw new Error(`The template does not read: ${compiled.error}`);
    values.set(src, await compiled.compiled.evaluate(input, signal));
  }
  return renderNode(node, (x) => (x.lang === 'jsonata' ? values.get(x.src) : evaluate(x)), maxChars);
}

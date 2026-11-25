const COMPARE: Record<string, string> = { '==': 'is', '!=': 'is not', '>=': 'is at least', '<=': 'is at most', '>': 'is more than', '<': 'is less than' };
const CALLS: Record<string, string> = { contains: 'contains', startsWith: 'starts with', endsWith: 'ends with', matches: 'matches' };
const QUOTED = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')$/;

const value = (raw: string): string => {
  const t = raw.trim();
  const q = QUOTED.exec(t);
  if (q) return (q[1] ?? q[2]).replace(/\\(.)/g, '$1');
  return t.replace(/^(state|inputs)\./, '').replace(/\.size\(\)$/, ' count');
};

function clause(raw: string): string {
  const t = raw.trim().replace(/^\((.*)\)$/s, '$1').trim();
  if (t === 'true') return 'always';
  if (t === 'false') return 'never';
  const not = /^!\s*(.+)$/s.exec(t);
  if (not && !t.startsWith('!=')) return `not ${clause(not[1])}`;
  const call = /^(.+?)\.(contains|startsWith|endsWith|matches)\(\s*(.+)\s*\)$/s.exec(t);
  if (call) return `${value(call[1])} ${CALLS[call[2]]} ${value(call[3])}`;
  const has = /^(.+?)\.size\(\)\s*>\s*0$/.exec(t);
  if (has) return `${value(has[1])} is not empty`;
  const cmp = /^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/s.exec(t);
  if (cmp) return `${value(cmp[1])} ${COMPARE[cmp[2]]} ${value(cmp[3])}`;
  return value(t);
}

// Splits on && and || outside quotes and brackets.
function split(src: string): { parts: string[]; ops: string[] } {
  const parts: string[] = [];
  const ops: string[] = [];
  let depth = 0;
  let quote = '';
  let at = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && (src.startsWith('&&', i) || src.startsWith('||', i))) { parts.push(src.slice(at, i)); ops.push(src.slice(i, i + 2) === '&&' ? 'and' : 'or'); i++; at = i + 1; }
  }
  return { parts: [...parts, src.slice(at)], ops };
}

// "state.kind.contains("bug")" reads "kind contains bug".
export function humanise(src: string): string {
  const { parts, ops } = split(src.trim());
  return parts.map(clause).reduce((text, part, i) => (i === 0 ? part : `${text} ${ops[i - 1]} ${part}`), '');
}

export interface EdgeText { text: string; tip: string }

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

// A router edge shows its case name; any other condition is put in words. The expression itself stays in the tooltip.
export function edgeLabel(edge: { fromPort: string; when?: { src: string } }, fromType: string, max: number): EdgeText | null {
  const router = fromType === 'flow.router' || fromType === 'flow.ai_router';
  if (router) {
    const text = edge.fromPort === 'default' ? 'otherwise' : edge.fromPort;
    const why = edge.when ? humanise(edge.when.src) : '';
    return { text: clip(text, max), tip: edge.when ? `${text}: ${why}\n${edge.when.src}` : fromType === 'flow.ai_router' ? `${text}: chosen by the model` : text };
  }
  if (!edge.when) return null;
  const words = humanise(edge.when.src);
  return { text: clip(words, max), tip: `${words}\n${edge.when.src}` };
}

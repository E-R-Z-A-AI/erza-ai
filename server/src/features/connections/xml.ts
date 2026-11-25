interface Node { name: string; attrs: Record<string, string>; kids: Node[]; text: string }

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? m));
const local = (n: string) => n.slice(n.indexOf(':') + 1);
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function value(n: Node): unknown {
  if (!n.kids.length) {
    const t = n.text.trim();
    return t || !Object.keys(n.attrs).length ? t : n.attrs;
  }
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const k of n.kids) {
    const v = value(k);
    const had = out[k.name];
    out[k.name] = had === undefined ? v : Array.isArray(had) ? [...had, v] : [had, v];
  }
  return out;
}

// Only the five predefined entities are expanded and DOCTYPE content is ignored, so nothing external is fetched or expanded. Prefixes are dropped (dc:creator is creator); a repeated element becomes a list, a single one stays a value.
export function parseXml(xml: string): unknown {
  const root: Node = { name: '', attrs: {}, kids: [], text: '' };
  const stack = [root];
  for (const m of xml.matchAll(TOKEN)) {
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { const at = stack.findLastIndex((n) => n.name === local(m[2]!)); if (at > 0) stack.length = at; }
    else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of (m[4] ?? '').matchAll(ATTR)) attrs[local(a[1]!)] = decode(a[2] ?? a[3] ?? '');
      const node: Node = { name: local(m[3]), attrs, kids: [], text: '' };
      top.kids.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6] !== undefined) top.text += decode(m[6]);
  }
  if (!root.kids.length) throw new Error('Not an XML document.');
  return value(root);
}

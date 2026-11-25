const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export const decode = (s: string): string => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
  if (e[0] === '#') { const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''; }
  return ENTITY[e] ?? m;
});

export const textOf = (xml: string, tag: string): string => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, 'g'))].map((m) => decode(m[1])).join('');

export const attr = (tag: string, name: string): string | null => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

// Each <tag ...>body</tag> or <tag .../> in order, found with indexOf so a hostile file costs one pass; no XML parser, so no entity expansion.
export function elements(xml: string, tag: string): { attrs: string; body: string }[] {
  const found: { attrs: string; body: string }[] = [];
  const open = `<${tag}`;
  const close = `</${tag}>`;
  for (let at = xml.indexOf(open); at !== -1; at = xml.indexOf(open, at)) {
    const after = xml[at + open.length];
    if (after !== '>' && after !== ' ' && after !== '/' && after !== '\n' && after !== '\t' && after !== '\r') { at += open.length; continue; }
    const end = xml.indexOf('>', at);
    if (end === -1) break;
    const attrs = xml.slice(at + open.length, xml[end - 1] === '/' ? end - 1 : end);
    if (xml[end - 1] === '/') { found.push({ attrs, body: '' }); at = end + 1; continue; }
    const stop = xml.indexOf(close, end + 1);
    found.push({ attrs, body: xml.slice(end + 1, stop === -1 ? xml.length : stop) });
    if (stop === -1) break;
    at = stop + close.length;
  }
  return found;
}

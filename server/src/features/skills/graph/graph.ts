export type LinkKind = 'references' | 'declared' | 'referenced-by' | 'family';

export const LINK_WEIGHTS: Record<LinkKind, number> = { references: 1, declared: 1, 'referenced-by': 0.6, family: 0.4 };
export const LINK_REASONS: Record<LinkKind, string> = { references: 'referenced by it', declared: 'declared related by it', 'referenced-by': 'references it', family: 'same family and source' };

const DECLARED_KEYS = ['requires', 'depends-on', 'dependencies', 'related', 'related-skills', 'uses', 'see-also'];

// Each pattern captures a skill-name-shaped token: /name, `name`, "the name skill", skill: "name", links to a skill folder.
const MENTIONS = [
  /(?:^|[\s(`'"])\/([a-z0-9][\w:-]*)/gim,
  /`([a-z0-9][\w:-]*)`/gim,
  /skill:\s*["']([\w:-]+)["']/gim,
  /\.\.\/([\w-]+)\//gm,
];
// "the name skill" and name/SKILL.md, read from the anchor back to the name: trying every word as the name was slow.
const ANCHORED: [anchor: RegExp, name: RegExp][] = [
  [/\s+skill\b/gi, /(?<![\w-])[a-z0-9][\w:-]*$/gi],
  [/\/SKILL\.md/g, /[\w-]+$/g],
];
// Far longer than any skill name.
const NAME_REACH = 256;

export interface GraphEntry { id: string; name: string; collection: string; body: string; metadata: Record<string, string> }
export interface SkillLink { id: string; name: string; kind: LinkKind; weight: number }

export function mentionedNames(body: string): Set<string> {
  const out = new Set<string>();
  const add = (raw: string) => {
    const token = raw.toLowerCase().replace(/[:-]+$/, '');
    out.add(token);
    if (token.includes(':')) out.add(token.slice(token.lastIndexOf(':') + 1));
  };
  for (const re of MENTIONS) for (const m of body.matchAll(re)) add(m[1]);
  for (const [anchor, name] of ANCHORED) {
    let end = 0;
    for (const m of body.matchAll(anchor)) {
      name.lastIndex = Math.max(end, m.index - NAME_REACH);
      const found = name.exec(body.slice(0, m.index));
      if (found) { add(found[0]); end = m.index + m[0].length; }
    }
  }
  return out;
}

const familyOf = (name: string) => { const m = /^([a-z0-9]{2,})[-:]/i.exec(name); return m ? m[1].toLowerCase() : null; };

// Skills linked by what their own files say; nothing is guessed by a model. Rebuilt from the files whenever they change.
export class SkillGraph {
  private readonly out = new Map<string, Map<string, SkillLink>>();
  private readonly cited = new Map<string, { id: string; name: string }[]>();
  private readonly names = new Map<string, string>();
  // Family links are read from the member lists on demand: stored pairwise, a family of n costs n² links.
  private readonly family = new Map<string, GraphEntry[]>();

  constructor(entries: GraphEntry[]) {
    const byName = new Map<string, GraphEntry[]>();
    for (const e of entries) byName.set(e.name.toLowerCase(), [...(byName.get(e.name.toLowerCase()) ?? []), e]);
    const link = (from: GraphEntry, to: GraphEntry, kind: LinkKind) => {
      if (from.name.toLowerCase() === to.name.toLowerCase()) return;
      const links = this.out.get(from.id) ?? new Map<string, SkillLink>();
      const had = links.get(to.id);
      if (!had || had.weight < LINK_WEIGHTS[kind]) links.set(to.id, { id: to.id, name: to.name, kind, weight: LINK_WEIGHTS[kind] });
      this.out.set(from.id, links);
    };
    for (const e of entries) {
      for (const name of mentionedNames(e.body)) for (const to of byName.get(name) ?? []) { link(e, to, 'references'); link(to, e, 'referenced-by'); }
      const declared = DECLARED_KEYS.flatMap((k) => (e.metadata[k] ?? '').split(/[,\s]+/)).map((n) => n.toLowerCase()).filter(Boolean);
      for (const name of declared) for (const to of byName.get(name) ?? []) { link(e, to, 'declared'); link(to, e, 'referenced-by'); }
    }
    const prefixes = new Set(entries.map((e) => familyOf(e.name)));
    const families = new Map<string, GraphEntry[]>();
    for (const e of entries) {
      const f = familyOf(e.name) ?? (prefixes.has(e.name.toLowerCase()) ? e.name.toLowerCase() : null);
      if (f) families.set(`${e.collection}\n${f}`, [...(families.get(`${e.collection}\n${f}`) ?? []), e]);
    }
    for (const members of families.values()) for (const e of members) this.family.set(e.id, members);
    for (const e of entries) this.names.set(e.id, e.name);
    for (const [from, links] of this.out) for (const l of links.values()) {
      if (l.kind === 'references' || l.kind === 'declared') this.cited.set(l.id, [...(this.cited.get(l.id) ?? []), { id: from, name: this.names.get(from)! }]);
    }
  }

  get edges(): number {
    let n = 0;
    for (const id of this.names.keys()) n += this.links(id).length;
    return n;
  }

  // How many skills name this one; a family's entry point is named by all its members.
  citedBy(id: string): { id: string; name: string }[] { return this.cited.get(id) ?? []; }

  links(id: string): SkillLink[] {
    const links = new Map(this.out.get(id));
    const self = this.names.get(id)?.toLowerCase();
    for (const m of this.family.get(id) ?? []) {
      if (m.name.toLowerCase() !== self && !links.has(m.id)) links.set(m.id, { id: m.id, name: m.name, kind: 'family', weight: LINK_WEIGHTS.family });
    }
    return [...links.values()].sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
  }
}

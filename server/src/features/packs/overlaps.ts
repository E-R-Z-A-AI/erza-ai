import type { OverlapGroup, OverlapsResponse, SkillSummary } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { mergeBlocker } from '../skills/index.ts';
import { foldedTerms } from '../../shared/text.ts';

const terms = (text: string) => new Set(foldedTerms(text).filter((t) => t.length > 2));
const brief = ({ id, name, scope, collection, path }: SkillSummary): OverlapGroup['skills'][number] => ({ id, name, scope, collection, path });
const group = (reason: OverlapGroup['reason'], members: SkillSummary[], config: Config): OverlapGroup => ({ reason, skills: members.map(brief), mergeable: mergeBlocker(members, config.skillMergeSimilarity) === null });

function jaccard(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared ? shared / (a.size + b.size - shared) : 0;
}

// Copies with identical text are already one skill in the library, so a same-name group here is a real difference.
// Only groups whose members are editable and share a purpose offer a merge; the rest are listed as plain facts.
// Suggestions only. Words most skills use are dropped first, so "use when the user" makes nothing look alike;
// only skills sharing a word of their name are compared, which keeps a large catalog from being compared pairwise.
export function findOverlaps(skills: SkillSummary[], config: Config): OverlapsResponse {
  const groups: OverlapGroup[] = [];
  const byName = new Map<string, SkillSummary[]>();
  for (const s of skills) byName.set(s.name.toLowerCase(), [...(byName.get(s.name.toLowerCase()) ?? []), s]);
  for (const same of byName.values()) if (same.length > 1) groups.push(group('same-name', same, config));

  const raw = skills.map((s) => ({ name: terms(s.name), all: terms(`${s.name} ${s.description}`) }));
  const df = new Map<string, number>();
  for (const r of raw) for (const t of r.all) df.set(t, (df.get(t) ?? 0) + 1);
  const common = Math.max(2, config.overlapCommonShare * skills.length);
  const keep = (set: Set<string>) => new Set([...set].filter((t) => (df.get(t) ?? 0) <= common));
  const sig = raw.map((r) => ({ name: keep(r.name), all: keep(r.all) }));

  const parent = skills.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const byTerm = new Map<string, number[]>();
  sig.forEach((s, i) => { for (const t of s.name) byTerm.set(t, [...(byTerm.get(t) ?? []), i]); });
  const compared = new Set<string>();
  for (const members of byTerm.values()) {
    for (let x = 0; x < members.length; x++) {
      for (let y = x + 1; y < members.length; y++) {
        const [a, b] = [members[x], members[y]];
        const key = `${a}:${b}`;
        if (compared.has(key) || skills[a].name.toLowerCase() === skills[b].name.toLowerCase()) continue;
        compared.add(key);
        if (jaccard(sig[a].all, sig[b].all) >= config.overlapSimilarity) parent[find(a)] = find(b);
      }
    }
  }
  const clusters = new Map<number, SkillSummary[]>();
  skills.forEach((s, i) => { const root = find(i); clusters.set(root, [...(clusters.get(root) ?? []), s]); });
  for (const members of clusters.values()) {
    if (new Set(members.map((m) => m.name.toLowerCase())).size < 2) continue;
    const similar = group('similar', members, config);
    if (similar.mergeable) groups.push(similar);
  }

  groups.sort((a, b) => b.skills.length - a.skills.length || a.skills[0].name.localeCompare(b.skills[0].name));
  return { groups: groups.slice(0, config.overlapGroupLimit), truncated: groups.length > config.overlapGroupLimit };
}

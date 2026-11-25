import { createHash } from 'node:crypto';
import type { SkillSummary } from '../../../../contracts/api.ts';
import { parseSkillHead } from './frontmatter.ts';

const RANK = { user: 0, project: 1, plugin: 2 } as const;
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

// Frontmatter layout, line endings and wrapping do not make a different skill.
export function contentKey(text: string): string {
  const head = parseSkillHead(text);
  return createHash('sha256').update(`${squash(head.fields.name ?? '')}\n${squash(head.fields.description ?? '')}\n${squash(head.body)}`).digest('hex');
}

// One skill per distinct text; the copies go to alsoIn. A repository's copy folds into a copy of yours or a plugin's,
// or into another copy in the same repository, never into another repository's, which could only be used there.
export function foldCopies(skills: SkillSummary[], keyOf: (s: SkillSummary) => string): { kept: SkillSummary[]; alias: Map<string, string> } {
  const byName = new Map<string, SkillSummary[]>();
  for (const s of skills) byName.set(s.name.toLowerCase(), [...(byName.get(s.name.toLowerCase()) ?? []), s]);
  const byKey = new Map<string, SkillSummary[]>();
  for (const [name, same] of byName) {
    if (same.length < 2) continue;
    for (const s of same) {
      const key = `${name}
${keyOf(s)}`;
      byKey.set(key, [...(byKey.get(key) ?? []), s]);
    }
  }
  const alias = new Map<string, string>();
  const dropped = new Set<SkillSummary>();
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    const ranked = [...group].sort((a, b) => RANK[a.scope] - RANK[b.scope]);
    const shared = ranked.find((s) => s.scope !== 'project');
    const perRepo = new Map<string | null, SkillSummary>();
    for (const s of ranked) {
      const into = shared ?? (s.scope === 'project' ? perRepo.get(s.projectId) : undefined);
      if (!into || into === s) { if (s.scope === 'project' && !shared) perRepo.set(s.projectId, s); continue; }
      into.alsoIn = [...(into.alsoIn ?? []), { scope: s.scope, collection: s.collection, path: s.path }];
      alias.set(s.id, into.id);
      dropped.add(s);
    }
  }
  return { kept: skills.filter((s) => !dropped.has(s)), alias };
}

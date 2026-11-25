import type { DashboardActivity, DashboardKnowledge, KnowledgeIndexState, MemoryEntry, MemoryProposal } from '../../../../contracts/api.ts';
import { wentWrong } from '../evidence/index.ts';
import { bucketOf, inRange, type Buckets } from './buckets.ts';
import type { SessionDigest } from './digest.ts';

export function knowledgeOf(project: { id: string; name: string }, k: KnowledgeIndexState): DashboardKnowledge {
  return {
    projectId: project.id, projectName: project.name, files: k.files, passages: k.passages, indexedAt: k.indexedAt,
    semantic: k.semantic ? { service: k.semantic.service, coveragePct: k.passages ? Math.min(100, Math.round((k.semantic.vectors / k.passages) * 100)) : 0 } : null,
    media: { ocr: k.media.ocr, transcribed: k.media.transcribed, skipped: k.media.skippedTotal },
  };
}

// Entries told to the scope's sessions: a project's own and those for every project. before: already held when the range began.
export function memorySection(entries: Pick<MemoryEntry, 'projectId' | 'createdAt'>[], proposals: MemoryProposal[], b: Buckets, projectId: string | null): DashboardActivity['memory'] {
  const mine = entries.filter((e) => !projectId || e.projectId === projectId || e.projectId === null);
  const added = Array<number>(b.starts.length).fill(0);
  let before = 0;
  for (const e of mine) {
    const t = Date.parse(e.createdAt);
    if (t < b.starts[0]) before++;
    else { const i = bucketOf(b, t); if (i >= 0) added[i]++; }
  }
  return { total: mine.length, before, added, waiting: proposals.filter((p) => !projectId || p.projectId === projectId).length };
}

// A skill counts as used when a session that had it opened its SKILL.md; sessions created in the range.
export function skillsSection(digests: SessionDigest[], b: Buckets, enabled: number, top: number): DashboardActivity['skills'] {
  const counts = new Map<string, { sessions: number; wentWrong: number }>();
  for (const d of digests) {
    if (!inRange(b, d.createdAt)) continue;
    const wrong = wentWrong(d.status, d.commands);
    for (const s of new Set(d.skills)) {
      const c = counts.get(s) ?? { sessions: 0, wentWrong: 0 };
      c.sessions++;
      if (wrong) c.wentWrong++;
      counts.set(s, c);
    }
  }
  return { enabled, opened: [...counts].map(([name, c]) => ({ name, ...c })).sort((a, z) => z.sessions - a.sessions || a.name.localeCompare(z.name)).slice(0, top) };
}